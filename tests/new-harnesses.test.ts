import test from "node:test";
import assert from "node:assert/strict";
import {eventSummary,eventFields} from "../lib/live/event-formats";
import {parseTranscriptRecords} from "../lib/live/transcript";
import {identityColor,CLAUDE_ORANGE,OPENAI_BLUE,HEMLOCK_GREEN} from "../lib/identity-color";
import {openCodeRecords,openCodeSessions} from "../lib/live/opencode";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("Pi separates the session ID and event IDs and pairs tool receipts",()=>{
  const lines=[
    {type:"session",id:"s",cwd:"project"},
    {type:"message",id:"a",message:{role:"user",content:"run"}},
    {type:"message",id:"b",message:{role:"assistant",model:"future",usage:{input:7,output:3},content:[{type:"toolCall",name:"read",id:"c",arguments:{}}]}},
    {type:"message",id:"z",message:{role:"toolResult",toolCallId:"c",isError:true,content:[{type:"text",text:"failed"}]}}
  ].map(x=>JSON.stringify(x));
  const r=eventSummary("f",lines,500,Date.now(),"pi")!;
  assert.deepEqual([r.sessionId,r.inputTokens,r.outputTokens,r.toolCalls,r.toolErrors],["s",7,3,1,1]);
  assert.equal(eventSummary("f",lines.slice(1),500,Date.now(),"pi"),null);
  assert.deepEqual(parseTranscriptRecords(lines,{fields:eventFields("pi")}).turns.slice(-2).map(x=>x.tool?.callId),["c","c"]);
});
test("Copilot session messages are distinct from stream deltas",()=>{
  const lines=[{type:"session.start",data:{sessionId:"c"}},{type:"user.message",data:{content:"hello"}},{type:"assistant.message_delta",data:{deltaContent:"hi"}},{type:"assistant.message",data:{content:"hi"}}].map(r=>JSON.stringify(r));
  assert.equal(eventSummary("f",lines,500,Date.now(),"copilot")?.sessionId,"c");
  assert.deepEqual(parseTranscriptRecords(lines,{fields:eventFields("copilot")}).turns.filter(x=>x.role==="assistant"||x.role==="user").map(x=>x.role),["user","assistant"]);
});
test("OpenCode binds the selected session and ignores duplicated step totals",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"openeval-oc-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"opencode.db"),db=new Database(file);
  db.exec(`CREATE TABLE session(id,directory,title,parent_id,time_created,time_updated);
    CREATE TABLE message(id,session_id,time_created,data);
    CREATE TABLE part(id,session_id,message_id,time_created,data);
    INSERT INTO session VALUES('one','work','title',null,1000,2000);
    INSERT INTO message VALUES('m','one',1100,'{"role":"assistant","modelID":"model","tokens":{"input":3,"output":5}}');
    INSERT INTO part VALUES('a','one','m',1200,'{"type":"text","text":"ok"}'),('b','two','m',1300,'{"type":"text","text":"unrelated"}'),('c','one','m',1400,'{"type":"step-finish","tokens":{"input":3,"output":5}}');`);
  db.close();
  assert.equal(openCodeSessions(file)[0].inputTokens,3);
  assert.equal(openCodeRecords(file,"one").join("").includes("unrelated"),false);
  assert.deepEqual(openCodeRecords(file,"two"),[]);

  const { HARNESS_DESC_DIR } = await import("../lib/config");
  const { readLiveSessionDetail } = await import("../lib/live/scan");
  const id = `tmp-opencode-detail-${Date.now()}`;
  const descriptor = path.join(HARNESS_DESC_DIR, `${id}.harness.json`);
  fs.mkdirSync(HARNESS_DESC_DIR, { recursive: true });
  t.after(() => fs.rmSync(descriptor, { force: true }));
  fs.writeFileSync(descriptor, JSON.stringify({
    id, label: "Temporary OpenCode", binNames: [id], output: "text", argTemplate: ["chat"],
    liveTrace: { format: "opencode-sqlite", roots: [dir] },
  }));
  assert.equal(readLiveSessionDetail(file, id), null);
  assert.equal(readLiveSessionDetail(file, id, "two"), null);
  const detail = readLiveSessionDetail(file, id, "one");
  assert.equal(detail?.sessionId, "one");
  assert.equal(detail?.inputTokens, 3);
});
test("Identity colors follow named families across qualified model IDs",()=>{
  for(const name of ["codex","ChatGPT","openai/gpt-6.3-astra"])assert.equal(identityColor(name),OPENAI_BLUE);
  for(const name of ["claude-code","anthropic/claude-opus-5.5","Sonnet"])assert.equal(identityColor(name),CLAUDE_ORANGE);
  assert.equal(identityColor("Hemlock"),HEMLOCK_GREEN);
  assert.equal(identityColor("Hermes"),"#ffbf00");
});
