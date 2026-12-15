import fs from "node:fs";
import path from "node:path";
import type {FieldMapping} from "../adapters/generic";
import {parseLiveSession} from "./parse-claude";

// An internal descriptor marker keeps flat messages out of generic finalText mapping.
export const hemlockFields:FieldMapping & {hemlockVersion:number}={sessionId:"threadId",hemlockVersion:2};
export function isHemlock(fields?:FieldMapping){
  return fields && "hemlockVersion" in fields && fields.hemlockVersion===2;
}
export function conversationFile(file:string){
  return /(?:^|[\\/])Hemlock[\\/]threads[\\/]conversations[\\/][^\\/]+\.jsonl$/.test(file);
}
export function threadId(session:string){
  return session.replace(/\.jsonl\.\d+-(?:trim-)?archive$/,"");
}
export function hemlockMessage(r:Record<string,unknown>,expected?:string){
  if(!r || typeof r.threadId!=="string" || !r.threadId || (expected && r.threadId!==threadId(expected))
    || (r.role!=="user" && r.role!=="assistant") || typeof r.content!=="string") return null;
  const model=r.role==="assistant" && typeof r.model==="string" && !/^default(_model)?$/i.test(r.model.trim())?r.model.trim():"";
  return {type:r.role,sessionId:r.threadId,timestamp:r.createdAt,
    inherited:typeof r.forkedFromThreadId==="string" && !!r.forkedFromThreadId,
    message:{role:r.role,model:model||undefined,content:[{type:"text",text:r.content}]}};
}
export function threadInfo(file:string){
  if(!conversationFile(file))return;
  try{
    const registry=path.join(path.dirname(file),"..","registry.json");
    const stat=fs.lstatSync(registry);
    if(!stat.isFile() || stat.size>4*1024*1024)return;
    const data=JSON.parse(fs.readFileSync(registry,"utf8"));
    if(data.schema!=="hemlock.agent.thread.registry.v1" || !Array.isArray(data.threads))return;
    const matches=data.threads.filter((r:{id?:string})=>r?.id===threadId(path.basename(file,".jsonl")));
    if(matches.length!==1)return;
    const r=matches[0];
    return {project:typeof r.workspaceRoot==="string"?r.workspaceRoot:"",title:typeof r.title==="string"?r.title.slice(0,240):"",
      fork:typeof r.forkedFrom==="string"?r.forkedFrom:""};
  }catch{return;}
}
export function summarizeHemlock(file:string,lines:Iterable<string>,bytes:number,mtime:number,info:ReturnType<typeof threadInfo>){
  const id=path.basename(file,".jsonl");
  let count=0,parent=info?.fork,unknown=false;
  const models=new Set<string>();
  function* normalized(){
    for(const line of lines){
      if(!line.trim())continue;
      let raw;
      try{raw=JSON.parse(line);}catch{yield line;continue;}
      const msg=hemlockMessage(raw,id);
      if(!msg){yield "null";continue;}
      if(msg.inherited){parent??=raw.forkedFromThreadId;continue;}
      if(msg.type==="assistant"){
        if(msg.message.model)models.add(msg.message.model);else unknown=true;
      }
      count++;
      yield JSON.stringify(msg);
    }
  }
  const session=parseLiveSession(file,normalized(),bytes,info?.project||"",mtime,undefined,undefined,false);
  if(!session || !count)return null;
  session.sessionId=id;
  session.messageCount=count;
  session.displayTitle=info?.title||session.displayTitle;
  if(threadId(id)!==id){
    session.archiveOf=threadId(id);
    session.displayTitle="Archive · "+(session.displayTitle||session.lastPromptPreview||threadId(id));
  }else if(parent && parent!==id)session.forkedFrom=parent;
  if(unknown || models.size!==1){session.model=null;session.metricSources.model="missing";}
  return session;
}
