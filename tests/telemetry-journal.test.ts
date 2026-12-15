import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import {resourceBudget} from "../lib/resource-budget";

test("foreground work remains available as background budgets tighten",()=>{
  const free=4*1024**3, total=16*1024**3;
  const normal=resourceBudget(free,total,1,8,false,false);
  for (const budget of [resourceBudget(free,total,1,8,false,true),resourceBudget(10,total,1,8,false),resourceBudget(free,total,16,8,false),resourceBudget(free,total,1,8,true)]) {
    assert.ok(budget.autoMs>normal.autoMs);
    assert.ok(budget.seekBatch>0 && budget.seekBatch<=normal.seekBatch);
  }
});

test("journal patches updates, detects same-stat replacement, and retains pruned sessions",async(t)=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"oe-journal-"));
  const old=process.env.OPENEVAL_DATA_ROOT;
  process.env.OPENEVAL_DATA_ROOT=temp;
  try {
    const { _setCollectionSourceDefsForTest }=await import("../lib/collection/sources");
    const {journalSnapshot,journalStats}=await import("../lib/collection/telemetry-journal");
    const dir=path.join(temp,"sessions");
    fs.mkdirSync(dir);
    _setCollectionSourceDefsForTest([{id:"test",label:"test",roots:[dir],format:"codex-sessions",parseable:true}]);
    function write(id:string,text:string) {
      const file=path.join(dir,"rollout-"+id+".jsonl");
      fs.writeFileSync(file,[{type:"session_meta",payload:{id,cwd:"/work"}},{type:"event_msg",payload:{type:"user_message",message:text}}]
        .map(row=>JSON.stringify({...row,timestamp:"2026-01-01T01:00:00Z"})).join("\n")+"\n");
      fs.utimesSync(file,1700000000,1700000000);
      return file;
    }
    const file=write("one","first");
    assert.equal(journalSnapshot()?.sessions.length,1);
    write("one","other");
    assert.equal(journalSnapshot()?.sessions[0]?.lastPromptPreview,"other");
    assert.equal(journalStats.changed,1);
    write("two","new");
    assert.equal(journalSnapshot()?.sessions.length,2);
    assert.equal(journalStats.rebuilt,0);
    // Simulate a writer between the inventory walk and the journal check.
    const original=fs.statSync;
    let rotated=false;
    const stat=t.mock.method(fs,"statSync",(name:fs.PathLike,opts?:fs.StatOptions)=>{
      if (!rotated && name===file && opts?.bigint) {
        rotated=true;
        write("one","changed while discovering");
      }
      return original(name,opts);
    });
    const racing=journalSnapshot();
    stat.mock.restore();
    assert.equal(journalStats.restamped,1);
    assert.equal(racing?.sessions.find(s=>s.sessionId==="one")?.lastPromptPreview,"changed while discovering");
    fs.unlinkSync(file);
    const pruned=journalSnapshot();
    assert.equal(pruned?.sessions.find(s=>s.sessionId==="one")?.archived,true);
    _setCollectionSourceDefsForTest(null);
  } finally {
    if (old===undefined) delete process.env.OPENEVAL_DATA_ROOT; else process.env.OPENEVAL_DATA_ROOT=old;
    fs.rmSync(temp,{recursive:true,force:true});
  }
});
