import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import path from "node:path";
import fs from "node:fs";
import type Database from "better-sqlite3";
import {decryptExcerpt} from "./capture";
import {storageCapacity} from "../storage-capacity";

export function cosine(a:Buffer,b:Buffer){
  if(!a.length||a.length!==b.length)return 0;
  let x=0,y=0,dot=0;
  for(let i=0;i<a.length;i++){
    const u=a.readInt8(i),v=b.readInt8(i);
    x+=u*u;y+=v*v;dot+=u*v;
  }
  return x&&y?dot/Math.sqrt(x*y):0;
}
export function available(){
  return process.platform==="darwin" && fs.existsSync("/usr/bin/swift") && fs.existsSync(path.resolve("scripts/atlas-vector.swift"));
}
export function createEncoder(words=false){
  if(!available())throw Error("Native embeddings unavailable");
  const script=path.resolve(words?"scripts/atlas-words.swift":"scripts/atlas-vector.swift");
  const binary=path.resolve(process.env.OPENEVAL_BUILD_DIR||".next",words?"atlas-words":"atlas-native");
  const built=fs.statSync(binary,{throwIfNoEntry:false});
  const compiled=built?.isFile() && built.mtimeMs>=fs.statSync(script).mtimeMs;
  const proc=spawn(compiled?binary:"/usr/bin/swift",compiled?[]:[script],{stdio:["pipe","pipe","ignore"]});
  const lines=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
  proc.stdin.on("error",()=>proc.kill());
  proc.on("error",()=>proc.kill());
  // One serial request at a time. Keep the model resident for the reader lifetime.
  const memo=new Map<string,Buffer>();
  async function batch(texts:string[]){
    const input=texts.map(t=>words?t:JSON.stringify(t.slice(0,700)));
    const missing=[...new Set(input.filter(t=>!memo.has(t)))];
    if(missing.length){
      const timeout=setTimeout(()=>proc.kill(),15000);
      try{
        proc.stdin.write(missing.join("\n")+"\n");
        for(const text of missing){
          const line=await lines.next();
          if(line.done)throw Error("Native model unavailable");
          const bytes=line.value==="-"?Buffer.alloc(0):Buffer.from(line.value,"base64");
          if(bytes.length&&bytes.length!==(words?300:512))throw Error("Unexpected embedding dimensions");
          memo.set(text,bytes);
        }
      }finally{clearTimeout(timeout);}
    }
    const output=input.map(t=>memo.get(t)!);
    while(memo.size>512)memo.delete(memo.keys().next().value!);
    return output;
  }
  return {close:()=>{proc.stdin.end();proc.kill();},batch,encode:async (text:string)=>(await batch([text]))[0]};
}
export async function withEncoder<T>(run:(encode:(text:string)=>Promise<Buffer>)=>Promise<T>){
  const encoder=createEncoder();
  try{return await run(encoder.encode);}
  finally{encoder.close();}
}
export async function updateVectors(db:Database.Database,limit=50000){
  const pending=db.prepare("SELECT track,turn,body FROM atlas_turns WHERE vector IS NULL ORDER BY track,turn LIMIT ?");
  const save=db.prepare("UPDATE atlas_turns SET vector=? WHERE track=? AND turn=? AND body=? AND vector IS NULL");
  if(!pending.get(1)||!available())return 0;
  return withEncoder(async encode=>{
    const seen=new Map<string,Buffer>();
    let count=0;
    while(count<limit && !storageCapacity()?.low){
      const rows=pending.all(Math.min(128,limit-count)) as {track:number;turn:number;body:Buffer}[];
      if(!rows.length)break;
      const batch:Array<(typeof rows)[number] & {vector:Buffer}>=[];
      for(const row of rows){
        const text=decryptExcerpt(row);
        const vector=seen.get(text)??await encode(text);
        if(seen.size>=4096)seen.clear();
        seen.set(text,vector);
        batch.push({...row,vector});
      }
      db.transaction((items:typeof batch)=>{
        for(const r of items)save.run(r.vector,r.track,r.turn,r.body);
      })(batch);
      count+=rows.length;
    }
    return count;
  });
}
