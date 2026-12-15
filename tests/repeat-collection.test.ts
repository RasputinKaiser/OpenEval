import test from "node:test";
import assert from "node:assert/strict";
import {openMining} from "../lib/mining/store";
import {Repetition,repetition} from "../lib/mining/repetition";
import {TranscriptMiner} from "../lib/mining/signals";
import type {LiveTranscriptTurn} from "../lib/live/types";
import {buildRollup} from "../lib/collection/rollup";
import type {CollectedSession} from "../lib/collection/aggregate";

test("repeat previews join paired results within a prompt and never persist text",()=>{
  const db=openMining(":memory:",true);
  db.exec("INSERT INTO tracks VALUES(1,'one','s','rev',1,1,0)");
  const repeats=new Repetition(),miner=new TranscriptMiner();
  for(const phase of ["user","call","result","call","result","user","call"]){
    const turn={role:phase==="user"?"user":"assistant",preview:"private preview",tool:phase==="user"?undefined:{name:"read",phase,callId:"1"}} as LiveTranscriptTurn;
    const s=miner.observe(turn)!;
    repeats.observe(turn,s);
    db.prepare("INSERT INTO signals(track,turn,tool,bytes) VALUES(1,?,?,?)").run(s.turn,s.tool,s.bytes);
  }
  repeats.save(db,1);
  const report=repetition(db,["one"]);
  assert.deepEqual(report.rows.map(r=>[r.prior,r.turn,r.same]),[[2,4,1]]);
  assert.equal(repetition(db,["two"]).rows.length,0);
  assert.equal(db.serialize().includes("private preview"),false);
  db.close();
});

test("weekly stacks agree with totals for all four metrics",()=>{
  const rows=["a","a","b"].map(sourceId=>({sourceId,startedAt:Date.now(),inputTokens:3,outputTokens:2,toolCalls:1,costUsd:2,metricSources:{}} as CollectedSession));
  const week=buildRollup(rows).weekly.at(-1)!;
  assert.equal(Object.getPrototypeOf(week.harnesses!),Object.prototype);
  assert.deepEqual(week.harnesses!.a,{sessions:2,tokens:10,tools:2,cost:4});
  assert.deepEqual(week.harnesses!.b,{sessions:1,tokens:5,tools:1,cost:2});
});
