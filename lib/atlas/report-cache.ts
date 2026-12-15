import {serialize} from "node:v8";

// Preserve immutable reply identity and bound the serialized payload by
// bytes as well as count. Skip unusually large results without evicting peers.
export function reportCache<T>(budget=8*1024*1024,limit=12){
  const entries=new Map<string,{size:number,report:T}>();
  let bytes=0;
  return {
    get(key:string):T|undefined{
      const value=entries.get(key);
      if(!value)return;
      entries.delete(key);
      entries.set(key,value);
      return value.report;
    },
    set(key:string,report:T){
      let size:number;
      try{size=serialize(report).length;}catch{return;}
      if(size>budget||limit<1)return;
      const old=entries.get(key);
      if(old){bytes-=old.size;entries.delete(key);}
      while(bytes+size>budget||entries.size>=limit){
        const first=entries.keys().next().value!;
        bytes-=entries.get(first)!.size;
        entries.delete(first);
      }
      entries.set(key,{size,report});
      bytes+=size;
    },
    usage:()=>({bytes,count:entries.size})
  };
}
