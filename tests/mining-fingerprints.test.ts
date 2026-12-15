import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { fingerprints } from "../lib/mining/fingerprints";
import { openMining } from "../lib/mining/store";
import { PARSER_VERSION } from "../lib/live-cache";
import { sparseRevision } from "../lib/collection/sparse-transcript";
import { _setCollectionSourceDefsForTest, defToSpec } from "../lib/collection/sources";

test("fingerprints retain provenance, exact revision, UTC boundaries and denominator coverage",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mining-models-"));
  const source={id:"test",format:"jsonl-dir" as const,roots:[dir],label:"Fixture",parseable:true};
  _setCollectionSourceDefsForTest([source]);
  const cacheFile=path.join(dir,"cache.db"),cache=new Database(cacheFile);
  const db=openMining(":memory:",true);
  t.after(()=>{_setCollectionSourceDefsForTest(null);db.close();cache.close();fs.rmSync(dir,{recursive:true,force:true});});
  cache.exec("CREATE TABLE session_cache(file,mtime_ms,size,parser_version,session_json)");
  const day=Date.parse("2026-03-01T00:00:00Z");
  for (let id=1;id<=4;id++) {
    const session=String(id),file=path.join(dir,session+".jsonl");
    fs.writeFileSync(file,"{}");
    const stat=fs.statSync(file);
    const revision=sparseRevision({file,source,sourceId:source.id,sessionId:session,project:"",spec:defToSpec(source),session:null,size:2,mtimeMs:stat.mtimeMs,revision:""});
    cache.prepare("INSERT INTO session_cache VALUES(?,?,?,?,?)").run(file,stat.mtimeMs,2,PARSER_VERSION,JSON.stringify({
      sessionId:session,model:"example",metricSources:{model:id===2?"inferred":"measured"},modelUsage:id===3?[{model:"other"}]:[]}));
    db.prepare("INSERT INTO tracks VALUES(?,?,?,?,?,?,?)").run(id,source.id,session,id===4?"stale":revision,2,day,0);
    db.prepare("INSERT INTO signals(track,turn,kind,at,prompt) VALUES(?,1,'user',?,1)").run(id,day);
    db.prepare("INSERT INTO signals(track,turn,kind,at,family,origin,duration) VALUES(?,2,'result',?,'Timeout','recorded',33)").run(id,day+1);
    db.prepare("INSERT INTO signals(track,turn,kind,at,repeatOf) VALUES(?,3,'call',?,2)").run(id,day+86400000);
    db.prepare("INSERT INTO signals(track,turn,kind) VALUES(?,4,'compaction')").run(id);
  }
  const run=(params:Record<string,string>)=>fingerprints(db,[source.id],params,cacheFile);
  const r=run({});
  assert.equal(r.total,4);
  assert.equal(r.matched,2);
  assert.deepEqual(r.groups.map(g=>g.provenance).sort(),["inferred","measured"]);
  const g=r.groups[0];
  assert.deepEqual([g.failures,g.recorded,g.timed,g.ms,g.prompts,g.repeats,g.compactions,g.evidence.turn],[1,1,1,33,1,1,1,2]);
  const bounded=run({from:"2026-03-01",to:"2026-03-01"}).groups[0];
  assert.deepEqual([bounded.calls,bounded.prompts,bounded.compactions],[0,1,0]);
  assert.equal(run({from:"2026-02-30"}).total,0);
  assert.equal(run({source:"wrong"}).total,0);
});

test("ledger association requires visible identity, single matching usage model and unchanged timestamps",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"models-ledger-"));
  const ledger=new Database(path.join(dir,"state.db"));
  const db=openMining(":memory:",true);
  _setCollectionSourceDefsForTest([{id:"ledger",label:"Fixture",roots:[dir],format:"hermes-sqlite",parseable:true}]);
  t.after(()=>{_setCollectionSourceDefsForTest(null);ledger.close();db.close();fs.rmSync(dir,{recursive:true,force:true});});
  ledger.exec(`CREATE TABLE sessions(id,model,hidden); CREATE TABLE session_model_usage(session_id,model);
    INSERT INTO sessions VALUES('a','x',0),('b','x',1),('c','x',0),('d','x',0);
    INSERT INTO session_model_usage VALUES('a','x'),('b','x'),('c','x'),('c','y'),('d','x');`);
  for (const [i,session] of ["a","b","c","d"].entries()) {
    db.prepare("INSERT INTO tracks VALUES(?,'ledger',?,'hermes:test',0,?,0)").run(i+1,session,i===3?0:Date.now()+1000);
    db.prepare("INSERT INTO signals(track,turn,kind) VALUES(?,1,'user')").run(i+1);
  }
  const result=fingerprints(db,["ledger"],{});
  assert.equal(result.matched,1);
  assert.equal(result.groups[0].evidence.session,"a");
  assert.equal(result.groups[0].provenance,"ledger");
});
