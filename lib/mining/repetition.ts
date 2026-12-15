import type Database from "better-sqlite3";
import {createHash} from "node:crypto";
import type {LiveTranscriptTurn} from "../live/types";
import type {Observation} from "./signals";

export class Repetition {
  private prompt:number|null=null;
  private calls=new Map<string,number>();
  private results=new Map<number,string>();
  private pairs:{prior:number;turn:number}[]=[];
  private rows:{prior:number;turn:number;same:number|null}[]=[];
  private flush(){
    for(const pair of this.pairs){
      const a=this.results.get(pair.prior),b=this.results.get(pair.turn);
      this.rows.push({...pair,same:a && b ? Number(a===b) : null});
    }
    this.calls.clear();this.results.clear();this.pairs=[];
  }
  observe(event:LiveTranscriptTurn,s:Observation){
    if(s.prompt===null || s.prompt===undefined) return;
    if(s.prompt!==this.prompt){
      if(this.prompt!==null && s.prompt<this.prompt) return;
      this.flush();this.prompt=s.prompt;
    }
    if(!event.tool || !event.preview.trim()) return;
    const hash=createHash("sha256").update(event.preview).digest("hex");
    if(s.kind==="call" && s.tool && s.tool!=="Tool" && s.tool!=="Other tool"){
      const key=s.tool+" "+hash;
      const prior=this.calls.get(key);
      if(prior) this.pairs.push({prior,turn:s.turn});
      if(this.calls.size>=4096 && !prior) this.calls.delete(this.calls.keys().next().value!);
      this.calls.set(key,s.turn);
    } else if(s.kind==="result" && s.callTurn && this.results.size<8192) this.results.set(s.callTurn,hash);
  }
  save(db:Database.Database,track:number|bigint){
    this.flush();
    const insert=db.prepare("INSERT INTO repeated_calls VALUES(?,?,?,?)");
    for(const row of this.rows) insert.run(track,row.turn,row.prior,row.same);
    db.prepare("INSERT INTO repeat_coverage VALUES(?)").run(track);
  }
}

export function repetition(db:Database.Database,sources:string[]){
  const allowed=JSON.stringify(sources);
  const scope=" FROM tracks t LEFT JOIN repeat_coverage c ON t.id=c.track WHERE t.source IN (SELECT value FROM json_each(?))";
  const coverage=db.prepare("SELECT count(*) total,count(c.track) covered"+scope).get(allowed) as {total:number;covered:number};
  const join=` FROM repeated_calls r CROSS JOIN tracks t ON t.id=r.track CROSS JOIN signals s ON s.track=r.track AND s.turn=r.turn
    WHERE t.source IN (SELECT value FROM json_each(?))`;
  const groups=db.prepare("SELECT s.tool,count(*) calls,count(r.same) compared,total(r.same) identical,total(s.bytes) bytes"+join+" GROUP BY s.tool ORDER BY calls DESC").all(allowed) as {tool:string;calls:number;compared:number;identical:number;bytes:number}[];
  const rows=db.prepare("SELECT t.source,t.session,t.revision,r.turn,r.prior,s.tool,s.bytes,r.same"+join+" ORDER BY s.bytes DESC,t.id,r.turn LIMIT 40").all(allowed) as {source:string;session:string;revision:string;turn:number;prior:number;tool:string;bytes:number;same:number|null}[];
  return {coverage,groups,rows};
}
