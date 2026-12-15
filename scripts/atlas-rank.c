// Score packed Atlas word vectors, preserving the portable integer sums.
#include <node_api.h>
#include <stdint.h>
#include <math.h>
#if defined(__ARM_FEATURE_DOTPROD)
#include <arm_neon.h>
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
  return exports;
}
