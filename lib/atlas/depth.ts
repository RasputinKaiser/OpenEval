import {gzipSync,gunzipSync} from "node:zlib";
import {parseTranscriptRecords} from "../live/transcript";
import {redactDisplay} from "../redaction";
import {automation,encrypt,decrypt} from "./capture";
import type {LiveTranscriptTurn} from "../live/types";
export type DeepRow={turn:number;role:string;at:number;text:string;automatic:boolean};
export function expandText(t:LiveTranscriptTurn,raw:string){
  if(!t.preview.endsWith("..."))return t.preview;
  const prefix=t.preview.slice(0,-3);
  if(prefix.length<12)return t.preview;
  const stack:unknown[]=[JSON.parse(raw)];
  let best=t.preview;
  while(stack.length){
    const value=stack.pop();
    if(typeof value==="string"&&value.startsWith(prefix)&&value.length>best.length)best=value;
    else if(value&&typeof value==="object")for(const [k,v] of Object.entries(value)){
      if(!/reasoning|thinking|signature|encrypted|image|base64|metadata/i.test(k))stack.push(v);
    }
  }
  return best;
}
export function readDeep(lines:Iterable<string>,options:Parameters<typeof parseTranscriptRecords>[1],save:(rows:DeepRow[])=>void,prior?:{state:ReturnType<typeof parseTranscriptRecords>["state"];index:number;turn:number},finish?:(cursor:NonNullable<typeof prior>)=>void){
  let state:ReturnType<typeof parseTranscriptRecords>["state"]|undefined=prior?.state;
  let index=prior?.index??0,turn=prior?.turn??0,bytes=0,size=0,unresolved=0,count=0;
  let batch:string[]=[],rows:DeepRow[]=[];
  function consume(){
    if(!batch.length)return;
    const result=parseTranscriptRecords(batch,{...options,startRecordIndex:index,state,maxTurns:100000});
    if(result.resume||result.recordIndex!==index+batch.length)throw Error("partial");
    for(const t of result.turns){
      turn++;
      if(t.inherited||t.reasoning||t.tool||!["user","assistant"].includes(t.role??"")||!t.preview)continue;
      const text=expandText(t,batch[t.record!.index-index-1]);
      if(text===t.preview&&text.endsWith("..."))unresolved++;
      rows.push({turn,role:t.role!,at:t.at??0,text,automatic:t.role==="user"&&automation(text)});
      count++;size+=text.length;
      if(size>=256000){save(rows);rows=[];size=0;}
    }
    state=result.state;index=result.recordIndex;batch=[];bytes=0;
  }
  for(const line of lines){
    if(!line.trim())continue;
    batch.push(line);bytes+=line.length;
    if(batch.length>=240||bytes>=4000000)consume();
  }
  consume();if(rows.length)save(rows);
  if(state)finish?.({state,index,turn});
  return {count,unresolved,turn};
}
export function pack(rows:DeepRow[],aad:string){
  return encrypt(gzipSync(JSON.stringify(rows),{level:1}).toString("base64"),aad);
}
export function unpack(data:Buffer,aad:string){
  return JSON.parse(gunzipSync(Buffer.from(decrypt(data,aad),"base64")).toString()) as DeepRow[];
}
export function excerptAt(text:string,pos:number){
  const start=Math.max(0,pos-150);
  return (start?"…":"")+redactDisplay(text.slice(start,pos+360),{secrets:true})+(text.length>pos+360?"…":"");
}
