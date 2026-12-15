import test from "node:test";
import assert from "node:assert/strict";
import {TranscriptMiner} from "../lib/mining/signals";
import {openMining} from "../lib/mining/store";
import {miningReport} from "../lib/mining/report";
import {operations,operationName} from "../lib/mining/operations";
import {inspectGaps} from "../lib/mining/anomalies";
import type {LiveTranscriptTurn} from "../lib/live/types";

const user:LiveTranscriptTurn={role:"user",label:"prompt",preview:"private",severity:"info",type:"user"};
const tool=(phase:"call"|"result",id:string,error=false):LiveTranscriptTurn=>({
  type:"tool",role:"tool",severity:error?"error":"info",label:"tool",
  tool:{phase,callId:id,name:"Bash",statusSource:"recorded",durationMs:20},
  preview:error?"ENOENT private":"sensitive command"
});
test("prompt boundaries, ambiguous pairings and inherited references are respected",()=>{
  const m=new TranscriptMiner();
  assert.equal(m.observe({...user,inherited:true}),null);
  m.observe(user);
  m.observe(tool("call","x"));
  m.observe(tool("call","x"));
  assert.equal(m.observe(tool("result","x",true))!.callTurn,null);
  m.observe(tool("call","a"));
  const flagged=m.observe(tool("result","a",true))!;
  assert.equal(flagged.family,"Missing file");
  assert.equal(flagged.prompt,2);
  m.observe(user);
  const call=m.observe(tool("call","next"))!;
  assert.equal(call.repeatOf,null);
  assert.doesNotMatch(JSON.stringify([flagged,call]),/private|sensitive/);
});
test("same-tool outcome requires a new call after the error and never counts an in-flight response",()=>{
  const db=openMining(":memory:",true);
  try {
    db.exec("INSERT INTO tracks VALUES(1,'claude-code','id','rev',100,1,0)");
    const m=new TranscriptMiner();
    const save=db.prepare("INSERT INTO signals VALUES (1,@turn,@at,@kind,@tool,@callTurn,@duration,@family,@origin,@repeatOf,@prompt,@bytes)");
    const events=[user,tool("call","a"),tool("call","b"),tool("result","a",true),tool("result","b"),tool("call","c"),tool("result","c")];
    events.forEach((e,i)=>save.run(m.observe({...e,at:i===4?1:i+1})));
    const r=miningReport(db,["claude-code"],{mode:"repeat"});
    assert.deepEqual(r.counts,{n:1,followed:1,failedAgain:0,repeats:1});
    assert.equal(r.rows[0].following,7);
    assert.equal(miningReport(db,["codex"],{}).summary.results,0);
    assert.equal(miningReport(db,["claude-code"],{mode:"slow",family:"Missing file"}).n,3);
    assert.equal(operations(db,["claude-code"])[0][1][0].p95,20);
    assert.equal(operationName("custom","Bash"),"Unmapped");
    assert.equal(inspectGaps(db,["claude-code"]).backwards[0].turn,5);
  } finally {db.close();}
});

test("a result shape suggests an operation only for one matching block",async()=>{
  const {operationHint}=await import("../lib/mining/hints");
  const block={type:"tool_result",tool_use_id:"r1"};
  const record={message:{content:[block]},toolUseResult:{stdout:"private",stderr:"",interrupted:false}};
  assert.equal(operationHint(record,"r1"),"Shell");
  assert.equal(operationHint(record,"other"),null);
  assert.equal(operationHint({...record,toolUseResult:"a command"},"r1"),null);
  assert.equal(operationHint({...record,message:{content:[block,block]}},"r1"),null);
});

test("reverse reconciliation requires exactly one matching result and call per track",async()=>{
  const {ReversePairs}=await import("../lib/mining/reconcile");
  const miner=new TranscriptMiner(), reverse=new ReversePairs();
  for(const e of [tool("result","a"),tool("result","b"),tool("call","a"),tool("call","b"),tool("call","b")]) {
    const row=miner.observe(e)!;
    reverse.observe(e,row);
    assert.equal(row.duration,null);
  }
  assert.deepEqual([...reverse.pairs()],[{turn:1,later:3,name:"Bash"}]);
});
