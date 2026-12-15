import {passageIndex} from "./passage-index";
import {maintainTurns} from "./turn-index";
import {maintainFilters} from "./prefilter";
import Database from "better-sqlite3";
import {miningFile,openMining} from "../mining/store";
import {readDeep,pack} from "../atlas/depth";
import {projection,ledgerSessions} from "../mining/hermes";
import {allCollectionSources,defToSpec} from "../collection/sources";
import {collectSourceFiles} from "../live";
import {readFileLineRecords} from "../live/util";
import {cacheGet} from "../live-cache";
import {sparseRevision} from "../collection/sparse-transcript";
import {storageCapacity} from "../storage-capacity";
import {chmodSync} from "node:fs";
import {embedDepth} from "./semantic";
import {indexTrack} from "../mining/scan";
import {readLiveSessionDetail} from "../live/scan";
// A second indexer may commit the same revision while we resolve the
// source. Check again under the SQLite writer lock before emitting chunks.
export function commitDepthOnce(out:Database.Database,rev:string,build:()=>void){
  return out.transaction(()=>{
    const existing=out.prepare("SELECT n,short FROM coverage WHERE rev=?").get(rev) as {n:number;short:number}|undefined;
    if(!existing)build();
    return existing;
  }).immediate();
}
export function refreshDepth(background=false){
let largeAvailable=true,budget=64*1024*1024,remaining=24,probeBudget=64*1024*1024;

const db=openMining(undefined,background),out=new Database(miningFile+".depth");
try{
chmodSync(miningFile+".depth",0o600);
out.pragma("journal_mode=WAL");
out.exec("CREATE TABLE IF NOT EXISTS chunks(rev TEXT,seq INTEGER,body BLOB,PRIMARY KEY(rev,seq)) WITHOUT ROWID; CREATE TABLE IF NOT EXISTS coverage(rev TEXT PRIMARY KEY,n INTEGER,short INTEGER)");
const insert=out.prepare("INSERT INTO chunks VALUES(?,?,?)"),mark=out.prepare("INSERT INTO coverage VALUES(?,?,?)");
const old=out.prepare("SELECT n,short FROM coverage WHERE rev=?");
const tracks=db.prepare("SELECT session,revision FROM tracks WHERE source=?");
const stats={coordinates:0,turnMaps:0,filters:0,deferred:0,oversized:0,embeddings:0,processed:0,reused:0,missing:0,failed:0,rows:0,short:0};
function* records(file:string){for(const x of readFileLineRecords(file))yield x.line;}
for(const source of allCollectionSources().filter(x=>x.parseable&&x.id!=="ncode")){
  const spec=defToSpec(source),files=collectSourceFiles(spec).files;
  const ledger=source.format.endsWith("-sqlite");
  let ledgerIncomplete=false;
  const paths=new Map<string,typeof files[number]|null>();
  for(const f of files){
    const add=(id:string)=>paths.set(id,paths.has(id)?null:f);
    if(ledger){
      let d:Database.Database|undefined;
      try{
        d=new Database(f.file,{readonly:true,fileMustExist:true});
        for(const {id} of ledgerSessions(d,source.format))add(id);
      }catch(e){
        ledgerIncomplete=true;
        if(stats.failed++<2)console.warn("Depth ledger",source.id,(e as NodeJS.ErrnoException).code??(e as Error).name);
      }finally{d?.close();}
    }else{
      if(!f.file.endsWith(".jsonl"))continue;
      let session=cacheGet(f.file,f.mtime,f.size).session;
      if(!session&&background&&remaining>0&&f.size<=probeBudget&&Date.now()-f.mtime>10000){
        probeBudget-=f.size;
        try{session=readLiveSessionDetail(f.file,source.id)??null;}catch{}
      }
      let id=session?.sessionId;
      if(!id&&spec.format==="codex-sessions")try{id=JSON.parse(records(f.file).next().value??"").payload?.id;}catch{}
      if(id)add(id);
    }
  }
  if(ledgerIncomplete)continue;
  if(background&&!ledger){
    const prev=db.prepare("SELECT revision FROM tracks WHERE source=? AND session=?").pluck();
    for(const [id,f] of paths){
      if(!f)continue;
      try{
        const src={source,sourceId:source.id,sessionId:id,file:f.file,project:f.project,spec,session:cacheGet(f.file,f.mtime,f.size).session??null,mtimeMs:f.mtime,size:f.size,revision:""};
        if(prev.get(source.id,id)===sparseRevision(src))continue;
        // Admit at most one large, quiet log per pass. An actively growing
        // log must be retried later, never marked as a completed revision.
        if(f.size>768*1024*1024){stats.oversized++;continue;}
        if(f.size>64*1024*1024){
          if(!largeAvailable||Date.now()-f.mtime<180000){stats.deferred++;continue;}
          largeAvailable=false;
        } else {
          if(f.size>budget||remaining<=0||Date.now()-f.mtime<10000){stats.deferred++;continue;}
          budget-=f.size;remaining--;
        }
        indexTrack(db,src,true);
      }catch{stats.failed++;}
    }
  }
  for(const {session,revision} of tracks.all(source.id) as {session:string;revision:string}[]){
    if(storageCapacity()?.low)throw Error("reserve");
    const f=paths.get(session);
    if(!f){stats.missing++;continue;}
    const prior=old.get(revision) as {n:number;short:number}|undefined;
    if(prior){stats.reused++;stats.rows+=prior.n;stats.short+=prior.short;continue;}
    if(background&&stats.processed>=24){stats.deferred++;continue;}
    try{
      const file=f.file;
      const src={source,sourceId:source.id,sessionId:session,file,project:f.project,spec,session:null,mtimeMs:f.mtime,size:f.size,revision};
      const snapshot=ledger?projection(file,session,source.format==="opencode-sqlite"):null;
      if((ledger?snapshot?.revision:sparseRevision(src))!==revision){stats.missing++;continue;}
      const reused=commitDepthOnce(out,revision,()=>{
        let seq=0;
        const result=readDeep(snapshot?.records??records(file),ledger?{}:{sessionId:session,fields:spec.fields},rows=>{
          if(storageCapacity()?.low)throw Error("reserve");
          insert.run(revision,seq,pack(rows,revision+"/"+seq));seq++;
        });
        if(!ledger&&sparseRevision(src)!==revision)throw Error("changed");
        mark.run(revision,result.count,result.unresolved);
        stats.rows+=result.count;stats.short+=result.unresolved;
      });
      if(reused){stats.reused++;stats.rows+=reused.n;stats.short+=reused.short;}
      else stats.processed++;
    }catch(e){
      if(stats.failed++<2)console.warn("Depth indexing",source.id,(e as NodeJS.ErrnoException).code??(e as Error).name);
    }
  }

}
try{stats.coordinates=passageIndex(out,background?160:100000);}catch{stats.failed++;}
try{stats.turnMaps=maintainTurns(out,background?40:100000);}catch{stats.failed++;}
try{stats.filters=maintainFilters(out,background?256:100000);}catch{stats.failed++;}
try{stats.embeddings=embedDepth(out,background?40:Infinity);}catch{stats.failed++;}
return stats;
}finally{out.close();db.close();}
}
