import test,{after} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeNativeEvent,nativeIdentity,kimiSessionMetadata } from "../lib/live/native-events";
import { parseSessionTranscript,readTranscriptWindow } from "../lib/live/transcript";
import { collectSourceSessions } from "../lib/live/scan";
import {eventFields} from "../lib/live/event-formats";
import {historyPreview} from "../lib/collection/history-preview";
import {TelemetryPages} from "../lib/collection/telemetry-pages";
import {telemetryQuery} from "../lib/collection/session-telemetry";
import {bestTurns} from "../lib/atlas/semantic";
import {workspaceLink} from "../components/workspace-store";
const root=fs.mkdtempSync(path.join(os.tmpdir(),"oe-readers-"));
after(()=>fs.rmSync(root,{recursive:true,force:true}));
test("Kimi native records preserve user text, tool identity, and isolate request snapshots", () => {
  const record = (type: string, payload: object) => normalizeNativeEvent({ timestamp: 1780000000, message: { type, payload } }, "kimi-wire");
  assert.equal(record("TurnBegin", { user_input: "hello" }).type, "user");
  assert.equal(record("TextPart", { text: "answer" }).message.content[0].text, "answer");
  assert.equal(record("ToolCall", { id: "c", function: { name: "ReadFile", arguments: "{}" } }).message.content[0].id, "c");
  assert.equal(record("ToolResult", { tool_call_id: "c", return_value: { output: "ok", is_error: false } }).message.content[0].tool_use_id, "c");
  assert.equal(record("StatusUpdate", { token_usage: { input_other: 10 } }).type, "system");
  assert.deepEqual(nativeIdentity("/sessions/project/parent/agents/helper/wire.jsonl", "kimi-wire"), { sessionId: "parent/agent-helper", parentSessionId: "parent", isSubagent: true, agentLabel: "helper" });
});

test("DeepSeek v3 projects settled content and disjoint usage once, with required-event rejection", () => {
  const event = normalizeNativeEvent({ type: "assistant/message", seq: 1, time: 1780000000000, data: { message: { id: "m", content: [{ type: "text", text: "result" }, { type: "tool-call", id: "c" }], source: { kind: "model", model: "deepseek-v4" } }, usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 50 } } }, "deepseek-jsonl");
  assert.equal(event.message.content.length, 1); assert.equal(event.message.model, "deepseek-v4"); assert.equal(event.message.usage.input_tokens, 10);
  assert.throws(() => normalizeNativeEvent({ type: "session", version: 99 }, "deepseek-jsonl"), /Unsupported/);
  assert.throws(() => normalizeNativeEvent({ type: "future/required", seq: 2, data: {} }, "deepseek-jsonl"), /Unsupported required/);
});

test("Grok exports keep fenced role headings as text and do not manufacture tool calls", () => {
  const file = path.join(root, "grok.md");
  fs.writeFileSync(file, "## User\n\nhello\n```md\n## Assistant\n```\n\n## Assistant\n\nanswer\n\n## Tools\n\n- read: done\n");
  const parsed = parseSessionTranscript(file, "grok-markdown");
  assert.equal(parsed.turns.filter(t => t.role === "assistant").length, 1);
  assert.match(parsed.turns.find(t => t.role === "user")!.preview, /## Assistant/);
  assert.equal(parsed.turns.filter(t => t.tool).length, 0);
});
test("Kimi state metadata is version checked and kept separate from model attribution", () => {
  const dir = path.join(root, "kimi-state", "agents", "main");
  fs.mkdirSync(dir, { recursive: true });
  const state = path.join(root, "kimi-state", "state.json");
  fs.writeFileSync(state, JSON.stringify({ version: 1, custom_title: "Recorded title", model: "untrusted-alias" }));
  assert.deepEqual(kimiSessionMetadata(path.join(dir, "wire.jsonl")), { title: "Recorded title" });
  fs.writeFileSync(state, JSON.stringify({ version: 99, custom_title: "unsupported" }));
  assert.match(kimiSessionMetadata(path.join(dir, "wire.jsonl")).warning!, /Unsupported/);
});
test("history preview keeps the request under redaction and suppresses transport and local identifiers",()=>{
  const p=historyPreview({project:"/Users/fixtureperson/Code/Moss",text:"## Files mentioned by the user:\nimage.png\n## My request:\nPlease restore the forest brush in /Users/fixtureperson/Code/Moss. Reach me at test@example.com",model:"fallback"});
  assert.match(p.excerpt,/restore the forest brush/);
  assert.doesNotMatch(p.excerpt,/fixtureperson|example.com|image.png/);
  assert.equal(p.project,"Moss");assert.equal(p.model,"");
});
test("pinned analysis survives two rotations, expires and never pins partial scans",()=>{
  const p=new TelemetryPages(),now=Date.now();
  const page=(n:number,partial=false)=>({generatedAtMs:n,value:{aggregate:{partial}}} as Parameters<typeof p.pin>[0]);
  assert.ok(p.pin(page(now),now));assert.ok(!p.pin(page(now+1,true),now));
  for(let i=1;i<5;i++)p.remember(page(now+i));
  assert.equal(p.find(now,now+600001)?.generatedAtMs,now);
  assert.equal(p.find(now,now+1800001),undefined);
});
test("rank pruning preserves equal-score order",()=>{
 const matches=new Map(Array.from({length:13000},(_,i)=>[String(i),{score:((i*47)%97)/100}]));
 assert.deepEqual([...bestTurns(matches)], [...matches].sort((a,b)=>b[1].score-a[1].score).slice(0,160));
});
test("workspace positions omit expired generation identifiers and cannot navigate externally",()=>{
 for(const valid of ["/collection?vizSource=codex#analysis","/passages#q=trees","/investigate#view=History"])assert.ok(workspaceLink.safeParse(valid).success);
 for(const bad of ["//outside.example/","/collection?snapshot=1","/collection/../api","/passages?generation=4"])assert.ok(!workspaceLink.safeParse(bad).success);
});
test("week handoff accepts only matching UTC date envelopes",()=>{
 const q={days:"custom",from:"2026-03-02",to:"2026-03-09",windowStart:Date.parse("2026-03-02T05:00Z"),windowEnd:Date.parse("2026-03-09T04:00Z")};
 assert.ok(telemetryQuery.safeParse(q).success);
 assert.ok(!telemetryQuery.safeParse({...q,windowEnd:q.windowStart}).success);
});
test("native sources discover summaries and reopen actual dialogue",()=>{
 for(const [format,name,body] of [
  ["kimi-wire","wire.jsonl",JSON.stringify({timestamp:1780000000,message:{type:"TurnBegin",payload:{user_input:"Find the red bicycle"}}})],
  ["deepseek-jsonl","session.v3.jsonl",JSON.stringify({type:"session",version:3,id:"s",createdAt:1780000000000})+"\n"+JSON.stringify({type:"user/message",seq:1,time:1780000001000,data:{content:"Find the red bicycle"}})],
  ["grok-markdown","sample.md","## User\nFind the red bicycle\n\n## Assistant\nSure"]
 ] as const){
  const dir=path.join(root,format);
  fs.mkdirSync(dir);const file=path.join(dir,name);
  fs.writeFileSync(file,body);
  const fields=eventFields(format);
  const sessions=collectSourceSessions({id:format,label:format,format,fields,roots:[dir]});
  assert.equal(sessions.length,1,format);
  assert.ok(readTranscriptWindow(file,format,{fields}).turns.some(t=>t.preview.includes("red bicycle")),format);
 }
});
test("opening another investigation never evicts the first tab on background refresh",()=>{
  const p=new TelemetryPages(),now=Date.now();
  const page=(n:number)=>({generatedAtMs:now+n,value:{aggregate:{partial:false}}} as Parameters<typeof p.pin>[0]);
  for(let i=0;i<3;i++)p.pin(page(i),now);
  for(let i=4;i<8;i++)p.remember(page(i));
  assert.equal(p.find(now)?.generatedAtMs,now);
  p.pin(page(9),now);
  assert.equal(p.find(now+1),undefined);
  assert.equal(p.find(now)?.generatedAtMs,now);
});
