import test from "node:test";
import assert from "node:assert/strict";
import {lineage,journey} from "../lib/collection/journey";
import type {CollectedSession} from "../lib/collection/aggregate";
import {TelemetryPages} from "../lib/collection/telemetry-pages";
import {openMining} from "../lib/mining/store";
import {indexHermes,seekHermes} from "../lib/mining/hermes";
import { _setCollectionSourceDefsForTest } from "../lib/collection/sources";
import Database from "better-sqlite3";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

function row(sessionId:string,month:number,extra:Partial<CollectedSession>={}){
  return {sourceId:"x",sessionId,project:"one",model:"m",startedAt:Date.UTC(2026,month-1,1),...extra} as CollectedSession;
}
test("UTC journeys preserve gaps and source mix without counting undated rows",()=>{
  const j=journey([row("b",3),row("a",1,{sourceId:"y"}),row("c",1,{startedAt:0})],"project");
  assert.deepEqual(j.months,["2026-01","2026-02","2026-03"]);
  assert.equal(j.undated,1);
  assert.deepEqual(j.groups[0].sources,{x:1,y:1});
  assert.equal(j.groups[0].first.session,"a");
  assert.equal(j.groups[0].last.session,"b");
});
test("trees keep harness identity, fork, archive and ambiguity boundaries",()=>{
  const a=row("a",1),b=row("b",2,{forkedFrom:"a"}),c=row("c",3,{archiveOf:"b"});
  const all=[a,b,c,row("a",4,{sourceId:"y"})];
  assert.deepEqual(lineage(all,"x","c")?.nodes.map(x=>x.relation),["Root","Fork","Archive"]);
  assert.equal(lineage([...all,a],"x","a"),null);
  assert.equal(lineage([b,c],"x","b")?.missing,true);
  assert.equal(lineage([{...a,parentSessionId:"b"},b],"x","a")?.cycle,true);
});
test("telemetry pins only complete recent generations and expires older readers",()=>{
  const pages=new TelemetryPages();
  const snapshot=(at:number,partial=false)=>({generatedAtMs:at,value:{aggregate:{partial}}} as Parameters<typeof pages.remember>[0]);
  pages.remember(snapshot(1));pages.remember(snapshot(2));pages.remember(snapshot(3,true));
  assert.equal(pages.find(1,4)?.generatedAtMs,1);
  assert.equal(pages.find(3,4),undefined);
  pages.remember(snapshot(4));
  assert.equal(pages.find(1,5),undefined);
  assert.equal(pages.find(4,300005),undefined);
});
test("OpenCode revision navigation and unchanged ledger read avoidance",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"oe-ledger-"));
  const file=path.join(dir,"opencode.db"),ledger=new Database(file),db=openMining(":memory:",true);
  t.after(()=>{_setCollectionSourceDefsForTest(null);ledger.close();db.close();fs.rmSync(dir,{recursive:true,force:true});});
  _setCollectionSourceDefsForTest([{id:"opencode",label:"OpenCode",format:"opencode-sqlite",roots:[dir],parseable:true}]);
  ledger.exec(`CREATE TABLE session(id,directory,time_created);INSERT INTO session VALUES('s','project',1234567890123);
  CREATE TABLE message(id,session_id,time_created,data);INSERT INTO message VALUES('m','s',1234567890123,'{"role":"user"}');
  CREATE TABLE part(id,session_id,message_id,time_created,data);INSERT INTO part VALUES('p','s','m',1234567890123,'{"type":"text","text":"hello"}');`);
  assert.equal(indexHermes(db).indexed,1);
  const rev=db.prepare("SELECT revision FROM tracks").pluck().get() as string;
  assert.equal(seekHermes(file,"s",rev,2,true)?.turns[1].role,"user");
  assert.equal(indexHermes(db).skippedReads,1);
  ledger.prepare("UPDATE part SET data=?").run(JSON.stringify({type:"text",text:"changed"}));
  assert.equal(seekHermes(file,"s",rev,2,true),null);
  assert.equal(indexHermes(db).indexed,1);
});
