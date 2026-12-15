import test from "node:test";
import assert from "node:assert/strict";
import {historyMap} from "../lib/collection/history-map";
import {related} from "../lib/collection/related";
import type {CollectedSession} from "../lib/collection/aggregate";

const now=Date.UTC(2026,11,12,10);
const row=(sessionId:string,sourceId:string,startedAt:number,parentSessionId?:string)=>({sessionId,sourceId,startedAt,parentSessionId,model:sessionId,project:"one"} as CollectedSession);
test("annual calendar bounds UTC and retains the full tail in monthly totals",()=>{
  const rows=Array.from({length:15},(_,i)=>row(String(i),"source"+i,now-i*86400000));
  const h=historyMap([...rows,row("old","x",now-365*86400000),row("future","x",now+86400000)],now);
  assert.equal(h.days.length,365);
  assert.equal(h.days.at(-1)?.count,1);
  assert.equal(h.projects[0].count,15);
  for(const group of [h.models,h.sources])assert.equal(group.flatMap(r=>r.counts).reduce((a,b)=>a+b),15);
});
test("parent evidence stays within one harness and ambiguous parent IDs fail closed",()=>{
  const parent=row("p","a",now-100),child=row("c","a",now,"p"),other=row("p","b",now-200);
  const all=[parent,child,other];
  assert.deepEqual(related(all,child).map(x=>x.kind),["Recorded parent","Same project earlier"]);
  assert.equal(related(all,parent)[0].kind,"Recorded child");
  assert.equal(related([...all,{...parent}],child).some(x=>x.kind==="Recorded parent"),false);
  assert.deepEqual(related([child,row("q","x",now-8*86400000)],child),[]);
});
