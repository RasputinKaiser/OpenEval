import {normalizeNativeEvent,nativeIdentity,kimiSessionMetadata,grokMarkdownRecords} from "./native-events";
import type {FieldMapping} from "../adapters/generic";
import {parseLiveSession} from "./parse-claude";

export type EventFormat="pi"|"copilot"|"kimi-wire"|"deepseek-jsonl"|"grok-markdown";
export function eventFields(eventFormat:EventFormat):FieldMapping & {eventFormat:EventFormat;version:number}{
  return {sessionId:eventFormat==="pi"?"id":"data.sessionId",eventFormat,version:1};
}
export function eventFormat(f?:FieldMapping){
  return f && "eventFormat" in f && (f.eventFormat==="pi"||f.eventFormat==="copilot"||f.eventFormat==="kimi-wire"||f.eventFormat==="deepseek-jsonl"||f.eventFormat==="grok-markdown")?f.eventFormat:undefined;
}
export function eventFile(file:string):EventFormat|undefined{
  if(file.endsWith("/wire.jsonl"))return "kimi-wire";
  if(file.endsWith("/session.v3.jsonl"))return "deepseek-jsonl";
  if(file.endsWith(".md")&&file.includes("/.grok/exports/"))return "grok-markdown";
  if(/[/\\]\.(?:pi|omp)[/\\]agent[/\\]sessions[/\\]/.test(file))return "pi";
  if(/[/\\]\.copilot[/\\]session-state[/\\].+[/\\]events\.jsonl$/.test(file))return "copilot";
}
// Do not forward opaque payloads, authentication state, or binary attachments.
export function eventRecord(o:any,format:EventFormat){
  if(format==="kimi-wire"||format==="deepseek-jsonl")return normalizeNativeEvent(o,format);
  if(format==="grok-markdown")return o;
  const timestamp=o?.timestamp;
  const data=o?.data??{};
  const base={timestamp};
  if(format==="copilot"){
    if(o.type==="session.start")return {...base,type:"session",sessionId:data.sessionId,cwd:data.context?.cwd};
    if(o.type==="user.message"||o.type==="assistant.message"){
      const content:any[]=[];
      if(typeof data.content==="string")content.push({type:"text",text:data.content});
      return {...base,type:o.type.split(".")[0],message:{content,model:data.model}};
    }
    if(o.type==="tool.execution_start")return {...base,type:"assistant",message:{content:[{type:"tool_use",id:data.toolCallId,name:data.toolName,input:data.arguments}]}};
    if(o.type==="tool.execution_complete")return {...base,type:"user",message:{content:[{type:"tool_result",tool_use_id:data.toolCallId,content:data.result?.content??data.error?.message??"",is_error:data.success===false}]}};
    return {...base,type:"metadata",subtype:o.type};
  }
  if(o.type==="session")return {...base,type:"session",sessionId:o.id,cwd:o.cwd};
  if(o.type==="title"||o.type==="session_info")return {...base,type:"custom-title",customTitle:o.title??o.name};
  if(o.type==="compaction")return {...base,type:"compaction",summary:o.summary};
  const m=o.message;
  if(o.type!=="message" || !m)return {...base,type:"metadata",subtype:o.type};
  const blocks=Array.isArray(m.content)?m.content:typeof m.content==="string"?[{type:"text",text:m.content}]:[];
  const content=blocks.map((b:any)=>{
    if(b?.type==="toolCall")return {type:"tool_use",id:b.id,name:b.name,input:b.arguments};
    if(b?.type==="thinking")return {type:"thinking",thinking:b.thinking};
    if(b?.type==="text")return {type:"text",text:b.text};
    return {type:"text",text:"[attachment omitted]"};
  });
  if(m.role==="toolResult")return {...base,type:"user",message:{content:[{type:"tool_result",tool_use_id:m.toolCallId,content,is_error:m.isError}]}};
  if(m.role!=="user" && m.role!=="assistant")return {...base,type:"metadata",subtype:m.role};
  if(!content.length && typeof m.errorMessage==="string")content.push({type:"text",text:m.errorMessage});
  const u=m.usage;
  return {...base,type:m.role,message:{model:m.model,content,usage:u?{input_tokens:u.input,output_tokens:u.output,cache_read_input_tokens:u.cacheRead,cache_creation_input_tokens:u.cacheWrite}:undefined}};
}

export function eventSummary(file:string,lines:Iterable<string>,bytes:number,mtime:number,format:EventFormat){
  const identity=format==="kimi-wire"?nativeIdentity(file,format):undefined;
  if(format==="grok-markdown")lines=grokMarkdownRecords(file);
  let id=identity?.sessionId??"",mixed=false;
  let valid=format!=="kimi-wire"&&format!=="grok-markdown";
  function* normalized(){
    if(identity)yield JSON.stringify({type:"session",...identity});
    for(const line of lines){
      if(!line.trim())continue;
      try{
        const r=eventRecord(JSON.parse(line),format);
        if(r.type==="user"||r.type==="assistant")valid=true;
        if("sessionId" in r && typeof r.sessionId==="string"){
          if(id && id!==r.sessionId)mixed=true;
          id=r.sessionId;
        }
        yield JSON.stringify(r);
      }catch{if(format==="deepseek-jsonl")mixed=true;yield "null";}
    }
  }
  const s=parseLiveSession(file,normalized(),bytes,"",mtime,undefined,undefined,false);
  if(!valid||!id||mixed||!s||s.sessionId!==id)return null;
  if(identity){
    const meta=kimiSessionMetadata(file);
    if(meta.title)s.displayTitle=meta.title;
    if(meta.warning)s.parseWarnings.push(meta.warning);
    if(identity.parentSessionId){s.parentSessionId=identity.parentSessionId;s.isSubagent=true;}
  }
  return s;
}
