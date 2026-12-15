import test from "node:test";
import assert from "node:assert/strict";
import {readDeep,pack,unpack,type DeepRow} from "../lib/atlas/depth";
import {parseTranscriptRecords} from "../lib/live/transcript";

test("Deep prose spans parser batches, retains original turn positions and excludes inherited messages",()=>{
  const long="test words ".repeat(200)+" buried evidence";
  const rows:DeepRow[]=[];
  const records=Array.from({length:242},(_,i)=>JSON.stringify({type:"user",inherited:i===1,message:{content:i===241?long:"seed"}}));
  const stat=readDeep(records,{},chunk=>rows.push(...chunk));
  assert.equal(stat.turn,242);
  assert.equal(rows.length,241);
  assert.equal(rows.at(-1)?.turn,242);
  assert.equal(rows.at(-1)?.text,long);
  const block=pack(rows,"test/0");
  assert.equal(block.includes("buried evidence"),false);
  assert.deepEqual(unpack(block,"test/0"),rows);
  assert.throws(()=>unpack(block,"test/1"));
});
test("Model and fork markers reflect explicit fields without exposing parent IDs",()=>{
  const data=parseTranscriptRecords(["alpha","beta"].map(model=>JSON.stringify({type:"assistant",parentUuid:"parent-secret",message:{model,content:"example"}})));
  assert.deepEqual(data.turns.map(t=>t.recordedModel),["alpha","beta"]);
  assert.ok(data.turns[0].parentKey);
  assert.equal(data.turns[0].parentKey,data.turns[1].parentKey);
  assert.notEqual(data.turns[0].parentKey,"parent-secret");
});
