// Score packed Atlas word vectors, preserving the portable integer sums.
#include <node_api.h>
#include <stdint.h>
#include <math.h>
#if defined(__ARM_FEATURE_DOTPROD)
#include <arm_neon.h>
#endif
#if defined(__APPLE__)
#include <fcntl.h>
#include <stdlib.h>
#include <sys/stat.h>
#include <unistd.h>

// Advisory reads leave all WAL and revision checks to SQLite. Use the two
// ends of the index so recent appends and earlier blocks can both benefit.
// One request covers at most 32 x 4 MiB, with no user-space copy.
typedef struct { napi_async_work work; int fd; off_t size; } read_hint;

static void advise_pages(napi_env env, void *data) {
  (void)env;
  read_hint *hint=data;
  const int block=4*1024*1024;
  off_t lo=0, hi=hint->size;
  for(int i=0;i<32 && hi>lo;i++){
    int n=hi-lo<block?(int)(hi-lo):block;
    struct radvisory range={.ra_offset=(i%2)?lo:hi-n,.ra_count=n};
    if(fcntl(hint->fd,F_RDADVISE,&range)<0)break;
    if(i%2)lo+=n;else hi-=n;
  }
}
static void release_hint(napi_env env, napi_status status, void *data) {
  (void)status;
  read_hint *hint=data;
  close(hint->fd);
  if(hint->work)napi_delete_async_work(env,hint->work);
  free(hint);
}
static napi_value prepare_index(napi_env env, napi_callback_info info) {
  size_t count=1;
  int32_t fd;
  napi_value arg, name, out;
  struct stat st;
  napi_get_undefined(env,&out);
  if(napi_get_cb_info(env,info,&count,&arg,NULL,NULL)!=napi_ok || count!=1 ||
     napi_get_value_int32(env,arg,&fd)!=napi_ok || fstat(fd,&st)<0 ||
     !S_ISREG(st.st_mode) || st.st_size<4*1024*1024 ||
     napi_create_string_utf8(env,"atlas:prepare",NAPI_AUTO_LENGTH,&name)!=napi_ok)return out;
  read_hint *hint=calloc(1,sizeof(*hint));
  if(!hint)return out;
  hint->fd=fcntl(fd,F_DUPFD_CLOEXEC,3);
  if(hint->fd<0){free(hint);return out;}
  hint->size=st.st_size;
  if(napi_create_async_work(env,NULL,name,advise_pages,release_hint,hint,&hint->work)!=napi_ok ||
     napi_queue_async_work(env,hint->work)!=napi_ok)
    release_hint(env,napi_cancelled,hint);
  return out;
}
#endif

static napi_value rank_block(napi_env env, napi_callback_info info) {
  size_t count=2, size=0, dimension=0;
  napi_value args[2], result;
  void *input=NULL,*query=NULL,*output=NULL;
  if(napi_get_cb_info(env,info,&count,args,NULL,NULL)!=napi_ok || count!=2 ||
     napi_get_buffer_info(env,args[0],&input,&size)!=napi_ok || size%308 ||
     napi_get_buffer_info(env,args[1],&query,&dimension)!=napi_ok || dimension!=300) {
    napi_throw_type_error(env,NULL,"Expected packed spans and a 300-byte query"); return NULL;
  }
  if(napi_create_buffer(env,size/308*sizeof(double),&output,&result)!=napi_ok) return NULL;
  const int8_t *q=query;
  int yy=0;
  for(int j=0;j<300;j++) yy+=q[j]*q[j];
  const double norm=sqrt(yy);
  for(size_t i=0;i<size/308;i++){
    const int8_t *x=(const int8_t*)input+i*308+8;
    int xx=0,xy=0,j=0;
#if defined(__ARM_FEATURE_DOTPROD)
    int32x4_t dot=vdupq_n_s32(0),length=vdupq_n_s32(0);
    for(;j+16<=300;j+=16){
      const int8x16_t v=vld1q_s8(x+j);
      dot=vdotq_s32(dot,v,vld1q_s8(q+j));
      length=vdotq_s32(length,v,v);
    }
    xy=vaddvq_s32(dot); xx=vaddvq_s32(length);
#endif
    for(;j<300;j++){xy+=x[j]*q[j];xx+=x[j]*x[j];}
    ((double*)output)[i]=xx&&yy?xy/(norm*sqrt(xx)):0;
  }
  return result;
}
NAPI_MODULE_INIT(){
  napi_value rank;
  napi_create_function(env,"rank",NAPI_AUTO_LENGTH,rank_block,NULL,&rank);
  napi_set_named_property(env,exports,"rank",rank);
#if defined(__APPLE__)
  napi_value prepare;
  napi_create_function(env,"prepare",NAPI_AUTO_LENGTH,prepare_index,NULL,&prepare);
  napi_set_named_property(env,exports,"prepare",prepare);
#endif
  return exports;
}
