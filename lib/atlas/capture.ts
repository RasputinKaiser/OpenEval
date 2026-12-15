import { homeProject } from "../home-project";
import {createHmac,createCipheriv,createDecipheriv,randomBytes} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import type {LiveTranscriptTurn} from "../live/types";
import type {Observation} from "../mining/signals";
import {redactDisplay} from "../redaction";
import {miningFile} from "../mining/store";

let key:Buffer|undefined;
function secret(create=false){
  if(key)return key;
  const file=path.join(path.dirname(miningFile),".atlas-key");
  if(create&&!fs.existsSync(file)){
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
    try{fs.writeFileSync(file,randomBytes(32),{flag:"wx",mode:0o600});}
    catch(e){if((e as NodeJS.ErrnoException).code!=="EEXIST")throw e;}
  }
  const stat=fs.lstatSync(file);
  if(!stat.isFile() || stat.size!==32 || (stat.mode&0o077))throw Error("Invalid local Atlas key");
  return key=fs.readFileSync(file);
}
export function cacheToken(text:string){
  return createHmac("sha256",secret()).update(text).digest("hex");
}
export function encrypt(text:string,id:string){
  const nonce=randomBytes(12),cipher=createCipheriv("aes-256-gcm",secret(true),nonce);
  cipher.setAAD(Buffer.from(id));
  const body=Buffer.concat([cipher.update(text),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),body]);
}
export function decryptExcerpt(row:{track:number;turn:number;body:Buffer}){
  return decrypt(row.body,row.track+"/"+row.turn);
}
export function decrypt(body:Buffer,id:string){
  const decipher=createDecipheriv("aes-256-gcm",secret(),body.subarray(0,12));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(body.subarray(12,28));
  return Buffer.concat([decipher.update(body.subarray(28)),decipher.final()]).toString();
}
export function automation(text:string){
  return /^\s*(?:<(?:task-notification|system-reminder|environment_context|command-name|command-message|local-command-|subagent_notification|turn_aborted)|# AGENTS\.md|\[(?:ASYNC|SYSTEM|Workflow|Continuing|Usage|Earlier|CONTEXT)\b|You are grading whether|You['’]ve reached the maximum number of|Another Claude session sent|Stop hook |This session is being continued from|Goal check-in:|Base directory for this skill:)/i.test(text);
}
export function cues(text:string){
  const tests:Record<string,RegExp>={
    decision:/\b(decided|settled on|let['’]s (use|go with)|we(?:'ll| will) use|chose|stick with|chosen approach)\b/i,
    reversal:/\b(revert(?:ed)?|roll(?:ed)? back|undo|back out|instead of|changed my mind|abandon|scrap that)\b/i,
    correction:/\b(actually|that['’]s (?:not|wrong)|i meant|still broken|still (?:doesn.t|isn.t)|you missed|incorrect|try again)\b/i,
    delegation:/\b(sub[- ]?agents?|delegate|parallelize|in parallel|fan out|spawn agents?)\b/i,
    autonomy:/\b(proceed|go ahead|keep going|your (?:call|discretion)|without (?:asking|supervision)|do (?:them|it) all)\b/i,
    interruption:/\b(stop (?:that|now|working)|cancel (?:that|this)|hold on|pause (?:that|this)|wait a second|interrupted by user)\b/i,
    problem:/\b(crash(?:ed|es)?|regression|broken|failed|timeout|bug|still failing|doesn.t work|not working)\b/i,
    verification:/\b(verify|verified|tests? passed|tests? pass|benchmark|reproduce|confirm(?:ed)?|run the tests)\b/i
  };
  return Object.keys(tests).filter(k=>tests[k].test(text));
}
export function capture(db:Database.Database,track:number|bigint,project:string,model?:string|null){
  const insert=db.prepare("INSERT INTO atlas_turns(track,turn,role,tags,body,vector) VALUES(?,?,?,?,?,?)");
  const clean=(s:string)=>redactDisplay(s,{secrets:true});
  db.prepare("INSERT INTO atlas_tracks VALUES(?,?,?,?)").run(track,clean(homeProject(project||"")),clean(model||""),1);
  let assistants=0;
  return (t:LiveTranscriptTurn,s:Observation)=>{
    if(t.tool||t.inherited||t.reasoning||!t.preview||!["user","assistant"].includes(s.kind))return;
    const text=clean(t.preview.slice(0,2000)).trim().slice(0,700);
    if(!text)return;
    const tags=cues(text);
    if(s.kind==="user" && automation(text))tags.push("automation");
    if(s.kind==="assistant" && (!tags.length || assistants++>=40))return;
    insert.run(track,s.turn,s.kind,tags.join(" "),encrypt(text,track+"/"+s.turn),tags.includes("automation")?Buffer.alloc(0):null);
  };
}
