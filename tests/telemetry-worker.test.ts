import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

test("telemetry worker shares a snapshot, streams the selection and honors cancellation", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openeval-telemetry-"));
  const before = { OPENEVAL_TELEMETRY_IDLE_MS: process.env.OPENEVAL_TELEMETRY_IDLE_MS, HOME: process.env.HOME, OPENEVAL_DATA_ROOT: process.env.OPENEVAL_DATA_ROOT };
  process.env.OPENEVAL_TELEMETRY_IDLE_MS = "1000";
  process.env.HOME = process.env.OPENEVAL_DATA_ROOT = root;
  try {
    const traces = path.join(root, ".codex/sessions/2026/01/01");
    fs.mkdirSync(traces, { recursive: true });
    fs.writeFileSync(path.join(traces,"rollout-test.jsonl"), [
      {type:"session_meta",payload:{id:"test",cwd:"/work"}},
      {type:"event_msg",payload:{type:"user_message",message:"private prompt"}},
    ].map(row=>JSON.stringify({...row,timestamp:"2026-01-01T01:00:00Z"})).join("\n")+"\n");
    const { requestTelemetry, telemetryStatus } = await import("../lib/collection/telemetry-worker");
    const { telemetryQuery } = await import("../lib/collection/session-telemetry");
    const opts = { query: telemetryQuery.parse({days:"all",source:"codex"}), refresh:false,download:false };
    const signal = new AbortController().signal;
    await assert.rejects(requestTelemetry(opts, AbortSignal.abort()), {name:"AbortError"});
    const a = await requestTelemetry(opts,signal);
    const b = await requestTelemetry({...opts,download:true},signal);
    assert.ok("report" in a && "report" in b && b.stream);
    assert.equal(a.report.generatedAtMs,b.report.generatedAtMs);
    assert.equal(a.report.current.sessions,1);
    const wait = () => new Promise(resolve => setTimeout(resolve, 1350));
    await wait();
    const duringExport = await requestTelemetry(opts,signal);
    assert.ok("report" in duringExport);
    assert.equal(duringExport.report.generatedAtMs,a.report.generatedAtMs);
    const body = await new Response(b.stream).text();
    assert.equal(JSON.parse(body).sessionId,"test");
    assert.doesNotMatch(body,/private prompt/);
    await wait();
    const resumed = await requestTelemetry(opts,signal);
    assert.ok("report" in resumed);
    assert.ok(resumed.report.generatedAtMs > a.report.generatedAtMs);
    assert.equal(resumed.report.current.sessions,1);
    fs.writeFileSync(path.join(traces,"rollout-another.jsonl"),fs.readFileSync(path.join(traces,"rollout-test.jsonl"),"utf8").replace('"test"','"another"'));
    for (let i=0;i<50 && !telemetryStatus(true).dirty;i++) await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(telemetryStatus().dirty,true);
    const updated=await requestTelemetry(opts,signal);
    assert.ok("report" in updated);
    assert.equal(updated.report.current.sessions,2);
  } finally {
    for (const [key,value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    fs.rmSync(root,{recursive:true,force:true});
  }
});
