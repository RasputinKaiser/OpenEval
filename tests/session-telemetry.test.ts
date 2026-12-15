import test from "node:test";
import assert from "node:assert/strict";
import type { CollectedSession } from "../lib/collection/aggregate";
import { exportTelemetry, sessionTelemetry, telemetryQuery } from "../lib/collection/session-telemetry";

const now = Date.UTC(2026,11,12,12);
const day = 86400000;
function session(id: number, overrides: Partial<CollectedSession> = {}): CollectedSession {
  return {
    sessionId: String(id), project: "/home/example-user/test", displayTitle: "private title " + id,
    path: "/private/session.jsonl", lastPromptPreview:"private prompt",
    sourceId: "source", sourceLabel: "Source", model:"model-A", startedAt:now-day, lastEventAt:now,
    inputTokens: 30, outputTokens:10, cacheReadTokens:20, cacheCreateTokens:2,
    toolCalls:1,toolErrors:0, costUsd:0, durationMs:120,
    metricSources:{cost:"measured",tokens:"measured",duration:"measured",model:"measured",turns:"measured"},
    toolSummaries:[{name:"read",calls:1,errors:0}],toolDurations:[], ...overrides,
  } as CollectedSession;
}
function report(sessions: CollectedSession[], fields: Record<string,string>={}, time=now) {
  return sessionTelemetry({value:{sessions,aggregate:{}},generatedAtMs:now} as Parameters<typeof sessionTelemetry>[0],telemetryQuery.parse(fields),time).report;
}

test("telemetry totals cover the full filtered population before paging, with time boundaries and independent evidence",()=>{
  const sessions=Array.from({length:101},(_,i)=>session(i,{toolErrors:i}));
  sessions.push(session(201,{startedAt:now-7*day,costUsd:1}),session(202,{startedAt:now-14*day,costUsd:7}));
  const a=report(sessions,{days:"7",order:"errors"});
  assert.equal(a.current.sessions,101);
  assert.equal(a.current.tokens,4040);
  assert.equal(a.current.cacheRead,2020);
  assert.equal(a.current.cost,0);
  assert.equal(a.current.priced,101);
  assert.equal(a.previous?.cost,1);
  assert.equal(a.rows.length,40);
  assert.equal(a.rows[0].sessionId,"100");
  const b=report(sessions,{page:"3",days:"7",order:"errors"});
  assert.equal(b.rows.length,21);
  assert.equal(b.rows[0].sessionId,"20");
  assert.deepEqual(b.current,a.current);
  assert.equal(report(sessions,{basis:"active",days:"7"}).current.sessions,103);
  assert.equal(report(sessions,{days:"7"},now+9*day).current.sessions,0);
  assert.equal(report([session(0)],{days:"7"}).previous,null);
});

test("model and tool filters count a session once, partial cost stays explicit and missing evidence stays null",()=>{
  const s = session(0);
  const absent = session(1,{archived:true,costUsd:120,metricSources:{...s.metricSources,cost:"missing",tokens:"malformed"}});
  const variant = session(0,{sourceId:"second",isSubagent:true,
    modelUsage:[{model:"m1"},{model:"m1"},{model:"m2"}] as CollectedSession["modelUsage"],
    metricSources:{...s.metricSources,cost:"inferred"},costUsd:2,
    toolDurations:[{name:"shell",maxMs:0,p95Ms:0,p50Ms:0,count:1,errors:0}]});
  const rows=[s,absent,variant];
  assert.equal(report(rows,{model:"m1"}).current.sessions,1);
  assert.equal(report(rows,{scope:"archived"}).current.cost,null);
  assert.equal(report(rows,{scope:"archived"}).current.tokens,null);
  assert.equal(report(rows,{tool:"shell",scope:"child"}).rows[0].slow?.ms,0);
  const all=report(rows);
  assert.equal(all.current.sessions,3);
  assert.equal(all.current.estimated,1);
  assert.equal(all.current.cost,2);
  assert.equal(all.current.priced,2);
  assert.equal(report(rows,{project:all.projects[0].id}).current.sessions,3);
  assert.equal(report(rows,{day:"2026-12-11"}).current.sessions,3);
  assert.doesNotMatch(JSON.stringify(exportTelemetry(s)),/private|example-user/);
  assert.doesNotMatch(JSON.stringify(all),/example-user|private prompt|session.jsonl/);
  for(const page of ["0","-1","2.2","Infinity","NaN"]) assert.equal(telemetryQuery.safeParse({page}).success,false);
});

test("fresh snapshots and metric changes never reuse a stale filter order",()=>{
  const rows=[session(1,{costUsd:10}),session(2,{costUsd:5,toolErrors:7})];
  const cost=report(rows,{order:"cost"});
  const errors=report(rows,{order:"errors",metric:"errors"});
  assert.equal(cost.rows[0].sessionId,"1");
  assert.equal(errors.rows[0].sessionId,"2");
  assert.equal(report(rows,{order:"cost"}).rows[0].sessionId,"1");
  assert.equal(report(rows.slice(0,1),{order:"cost"}).current.sessions,1);
});

test("invalid dates and malformed counters cannot break the chart or invent usage", () => {
  assert.equal(telemetryQuery.safeParse({ day: "2026-02-30" }).success, false);
  const bad = session(1, { lastEventAt: 9e17, startedAt: 0, durationMs: Infinity, inputTokens: -8,
    toolErrors: -42, toolCalls: NaN, costUsd: Infinity });
  const result = report([bad], { days: "all" });
  assert.equal(result.undated, 1);
  assert.equal(result.current.tokens, null);
  assert.equal(result.current.calls, null);
  assert.equal(result.current.errors, null);
  assert.equal(result.current.cost, null);
  assert.equal(result.rows[0].lastEventAt, null);
  assert.equal(result.rows[0].duration, null);
  assert.equal(report([bad]).current.sessions, 0);
  const mixed = report([bad, session(2)], { days: "all" });
  assert.equal(mixed.current.calls, 1);
  assert.equal(mixed.current.errors, 0);
  assert.equal(mixed.rows[0].sessionId, "2");
});

test("session search covers secondary models and timings, and day focus preserves the timeline", () => {
  const a = session(0, { modelUsage: [{ model: "first" }, { model: "second" }] as CollectedSession["modelUsage"],
    toolDurations: [{ name: "cleanup", maxMs: 100, p95Ms: 100, p50Ms: 100, count: 1, errors: 0 }] });
  const sessions = [a, session(1, { startedAt: now })];
  assert.equal(report(sessions, { q: "SECOND" }).current.sessions, 1);
  assert.equal(report(sessions, { q: "cleanup" }).current.sessions, 1);
  const day = report(sessions, { day: "2026-12-12" });
  assert.equal(day.current.sessions, 1);
  assert.equal(day.previous, null);
  assert.deepEqual(day.series, report(sessions).series);
});

test("incremental totals drop removed maxima and use changed model, day, cost and latest row data", () => {
  const many = Array.from({length:700}, (_,i)=>session(i,{costUsd:1, toolDurations:[{name:"read",count:1,errors:0,maxMs:i,p50Ms:i,p95Ms:i}]}));
  assert.equal(report(many).tools[0].longest,699);
  const updated = many.slice(0,699).map(s=>({...s}));
  updated[0]=session(0,{costUsd:5,startedAt:now-40*day,model:"changed"});
  updated[1].displayTitle="new title";
  updated[1].lastEventAt=now+1;
  const result=report(updated);
  assert.equal(result.current.sessions,698);
  assert.equal(result.current.cost,698);
  assert.equal(result.previous?.cost,5);
  assert.equal(result.tools[0].longest,698);
  assert.equal(result.rows[0].title,"new title");
  assert.equal(report(updated,{days:"all"}).models.find(m=>m.id==="changed")?.sessions,1);
});
