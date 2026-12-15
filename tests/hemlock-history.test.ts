import test from "node:test";
import assert from "node:assert/strict";
import {hemlockFields,summarizeHemlock} from "../lib/live/hemlock";
import {parseTranscriptRecords} from "../lib/live/transcript";
import {related} from "../lib/collection/related";
import type {CollectedSession} from "../lib/collection/aggregate";

const message=(role:string,extra={})=>JSON.stringify({role,threadId:"thread",content:"Hello",model:"default_model",createdAt:"2026-08-12T02:01:00Z",...extra});
const read=(id:string,lines:string[])=>summarizeHemlock(id+".jsonl",lines,1024,Date.now(),undefined);
test("Hemlock keeps distinct readable archives and does not infer provider usage",()=>{
  const lines=[message("user",{model:"configured"}),message("assistant")];
  const id="thread.jsonl.123-trim-archive";
  const archived=read(id,lines)!;
  assert.equal(archived.archiveOf,"thread");
  assert.equal(archived.sessionId,id);
  assert.equal(archived.model,null);
  assert.equal(archived.metricSources.tokens,"missing");
  const turns=parseTranscriptRecords(lines,{fields:hemlockFields,sessionId:id}).turns;
  assert.deepEqual(turns.map(t=>t.role),["user","assistant"]);
  assert.equal(turns[0].at,Date.parse("2026-08-12T02:01:00Z"));
  const rows=[read("thread",lines),archived].map(s=>({...s,sourceId:"hemlock"} as CollectedSession));
  assert.equal(related(rows,rows[0])[0].kind,"Earlier archive");
  assert.equal(related(rows,rows[1])[0].kind,"Current thread");
});
test("Hemlock preserves fork context without counting inherited prompts again",()=>{
  const lines=[message("user",{forkedFromThreadId:"old"}),message("assistant",{model:"explicit"})];
  assert.equal(parseTranscriptRecords(lines,{fields:hemlockFields}).turns[0].inherited,true);
  const s=read("thread",lines)!;
  assert.equal(s.messageCount,1);
  assert.equal(s.forkedFrom,"old");
  assert.equal(s.model,"explicit");
  assert.equal(read("another",lines),null);
});
