import Database from "better-sqlite3";
import {parseLiveSession} from "./parse-claude";
import type {LiveSession} from "./types";

type Header={id:string;directory:string;title:string;parent_id:string|null;time_created:number;time_updated:number};
function read<T>(file:string,fn:(db:Database.Database)=>T){
  const db=new Database(file,{readonly:true,fileMustExist:true,timeout:500});
  try{
    db.pragma("trusted_schema=OFF");
    db.pragma("query_only=ON");
    return db.transaction(()=>fn(db))();
  }finally{db.close();}
}
function* records(db:Database.Database,s:Header,summary:boolean){
  yield JSON.stringify({sessionId:s.id,type:"session",cwd:s.directory,timestamp:s.time_created});
  const parts=db.prepare("SELECT data,time_created FROM part WHERE message_id=? AND session_id=? ORDER BY time_created,id");
  const messages=db.prepare("SELECT id,data,time_created FROM message WHERE session_id=? ORDER BY time_created,id");
  for(const row of messages.iterate(s.id) as Iterable<{id:string;data:string;time_created:number}>){
    const m=JSON.parse(row.data);
    if(m.role!=="user" && m.role!=="assistant")continue;
    const u=m.tokens;
    const usage=u?{input_tokens:u.input,output_tokens:typeof u.output==="number"?u.output+(u.reasoning??0):undefined,cache_read_input_tokens:u.cache?.read,cache_creation_input_tokens:u.cache?.write}:undefined;
    // Account for each message once. Step-finish parts duplicate these counters.
    if(summary && m.role==="assistant")yield JSON.stringify({type:"assistant",timestamp:row.time_created,message:{model:m.modelID,usage,content:[]}});
    for(const p of parts.iterate(row.id,s.id) as Iterable<{data:string;time_created:number}>){
      const b=JSON.parse(p.data);
      if(b.ignored || b.synthetic)continue;
      const emit=(type:string,block:unknown,timestamp=p.time_created)=>JSON.stringify({type,timestamp,message:{model:m.modelID,content:[block]}});
      if(b.type==="text" && typeof b.text==="string")yield emit(m.role,{type:"text",text:b.text});
      if(b.type==="reasoning" && !summary)yield emit("assistant",{type:"thinking",thinking:b.text});
      if(b.type==="tool" && b.callID && b.tool){
        const state=b.state??{};
        yield emit("assistant",{type:"tool_use",name:b.tool,id:b.callID,input:state.input},state.time?.start);
        if(["completed","error"].includes(state.status))yield emit("user",{type:"tool_result",tool_use_id:b.callID,content:state.output??state.error??"",is_error:state.status==="error"},state.time?.end);
      }
    }
  }
}
export function openCodeRecords(file:string,id:string){
  return read(file,db=>{
    const s=db.prepare("SELECT * FROM session WHERE id=?").get(id) as Header|undefined;
    if(!s)return [];
    const out:string[]=[];
    let bytes=0;
    for(const line of records(db,s,false)){
      bytes+=Buffer.byteLength(line);
      if(bytes>32*1024*1024 || out.length>=100000)throw Error("OpenCode session exceeds the transcript window limit.");
      out.push(line);
    }
    return out;
  });
}
export function openCodeSessions(file:string,id?:string){
  return read(file,db=>{
    const headers=(id?db.prepare("SELECT * FROM session WHERE id=?").all(id):db.prepare("SELECT * FROM session ORDER BY time_updated DESC LIMIT 100001").all()) as Header[];
    const rows:LiveSession[]=[];
    for(const h of headers){
      const s=parseLiveSession(file,records(db,h,true),0,h.directory,h.time_updated,undefined,undefined,false);
      if(!s)continue;
      s.displayTitle=h.title||s.displayTitle;
      s.parentSessionId=h.parent_id;
      s.isSubagent=!!h.parent_id;
      rows.push(s);
    }
    return rows;
  });
}
