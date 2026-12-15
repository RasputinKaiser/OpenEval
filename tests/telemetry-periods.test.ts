import test from "node:test";
import assert from "node:assert/strict";
import type { CollectedSession } from "../lib/collection/aggregate";
import { sessionTelemetry, telemetryQuery } from "../lib/collection/session-telemetry";

const now = Date.parse("2026-04-20T12:00:00Z");
function sample(id: number, date: string, model = "alpha") {
  return {
    sourceId:"demo",sourceLabel:"Demo",project:model,model,sessionId:String(id),
    startedAt:Date.parse(date), lastEventAt:now, toolCalls:2,toolErrors:1,toolSummaries:[],toolDurations:[],
    inputTokens:1,outputTokens:2,costUsd:1,metricSources:{cost:"inferred",tokens:"measured"},
  } as unknown as CollectedSession;
}
function report(sessions: CollectedSession[], options:Record<string,string>) {
  const snapshot = {value:{sessions,aggregate:{}},generatedAtMs:now} as Parameters<typeof sessionTelemetry>[0];
  return sessionTelemetry(snapshot,telemetryQuery.parse(options),now).report;
}
const dates = {days:"custom",from:"2026-04-03",to:"2026-04-06"};
test("custom selection includes the entire last UTC day, compares equal periods and clips calendar weeks",()=>{
  const sessions = ["2026-03-29","2026-03-30","2026-04-02","2026-04-03","2026-04-06T23:59:59.999Z","2026-04-07"].map((d,i)=>sample(i,d));
  const result = report(sessions,{...dates,interval:"week"});
  assert.equal(result.current.sessions,2);
  assert.equal(result.previous?.sessions,2);
  assert.deepEqual(result.previousRange,{from:"2026-03-30",to:"2026-04-02"});
  assert.deepEqual(result.series.map(b=>[b.day,b.through,b.sessions]),[["2026-04-03","2026-04-05",1],["2026-04-06","2026-04-06",1]]);
  assert.equal(report(sessions,{...dates,from:dates.to}).current.sessions,1);
  assert.equal(report(sessions,{...dates,interval:"day"}).series.length,4);
  for (const bad of [{days:"custom"},{...dates,to:"2026-04-02"},{...dates,to:"2026-04-31"}]) assert.equal(telemetryQuery.safeParse(bad).success,false);
});

test("all history preserves older observations and bounds extreme date spans without dropping counts",()=>{
  const rows = [sample(1,"2020-01-05"),sample(2,"2026-04-19")];
  const months = report(rows,{days:"all"});
  assert.equal(months.interval,"month");
  assert.equal(months.series[0].day,"2020-01-05");
  assert.equal(months.series[0].tokens,3);
  const long = report([...rows,sample(3,"9999-12-31")],{days:"all",interval:"day"});
  assert.ok(long.series.length<367);
  assert.equal(long.series.reduce((n,b)=>n+b.sessions,0),3);
  assert.equal(long.series.at(-1)?.through,"9999-12-31");
});

test("comparison survives a different group search and preserves missing baselines across partitions",()=>{
  const rows = Array.from({length:520},(_,i)=>sample(i,i<20?"2026-04-02":"2026-04-03",i===519?"beta":"alpha"));
  const options={...dates,compareBy:"model",left:"alpha",right:"beta"};
  const result = report(rows,{...options,findGroup:"BET"});
  assert.deepEqual(result.models.map(m=>m.id),["beta"]);
  assert.equal(result.current.sessions,500);
  assert.equal(result.comparison[0]?.previous?.sessions,20);
  assert.equal(result.comparison[1]?.previous,null);
  assert.equal(result.comparison[1]?.estimated,1);
  assert.equal(report(rows,options).insight?.share,99.8);
  assert.equal(report(rows,{...options,right:"absent"}).comparison[1],null);
});

test("project details use the full cohort and model overlap counts each shared session once",()=>{
  const sessions=Array.from({length:600},(_,i)=>sample(i,"2026-04-05"));
  sessions[599].inputTokens=900;
  sessions[599].modelUsage=[{model:"alpha"},{model:"beta"}] as CollectedSession["modelUsage"];
  const query={...dates,compareBy:"model",left:"alpha",right:"beta"};
  const result=report(sessions,query);
  assert.equal(result.shared,1);
  const detail=report(sessions,{...query,project:result.projects[0].id,findGroup:"absent"}).projectDetail;
  assert.equal(detail?.largest?.sessionId,"599");
  assert.equal(detail?.observed,600);
  assert.equal(detail?.leading?.sessions,600);
  assert.equal(detail?.modelCount,2);
  assert.equal(report(sessions,{...query,from:"2026-04-06"}).current.sessions,0);
});

test("legacy history is opt-in across the full population, periods, search, comparisons and export selection",()=>{
  const rows = Array.from({length:700},(_,i)=>{
    const legacy=i>=550;
    const s=sample(i,i===699 ? "2026-04-02" : i===698 ? "invalid" : "2026-04-04", legacy ? "old" : "alpha");
    return legacy ? {...s,sourceId:"ncode",sourceLabel:"nCode",archived:true} : s;
  });
  const snapshot = {value:{sessions:rows,aggregate:{}},generatedAtMs:now} as Parameters<typeof sessionTelemetry>[0];
  function run(options:Record<string,string>) {
    return sessionTelemetry(snapshot,telemetryQuery.parse({...dates,compareBy:"source",left:"ncode",...options}),now);
  }
  const defaultView=run({});
  const included=run({legacy:"1"});
  const direct=run({source:"ncode"});
  assert.equal(defaultView.report.legacyIncluded,false);
  assert.equal(defaultView.report.legacySessions,150);
  assert.equal(defaultView.report.population,550);
  assert.equal(defaultView.report.current.sessions,550);
  assert.equal(defaultView.report.undated,0);
  assert.equal(defaultView.report.previous,null);
  assert.equal(defaultView.report.comparison[0],null);
  assert.equal(defaultView.report.current.archived,0);
  assert.deepEqual(defaultView.report.sources.map(s=>s.id),["demo"]);
  assert.equal(defaultView.report.series.reduce((n,b)=>n+b.sessions,0),550);
  assert.ok(defaultView.matches.every(s=>s.sourceId==="demo"));
  assert.equal(included.report.population,700);
  assert.equal(included.report.undated,1);
  assert.equal(included.report.previous?.sessions,1);
  assert.equal(included.report.comparison[0]?.sessions,148);
  assert.equal(included.matches.length,698);
  assert.equal(direct.report.current.sessions,148);
  assert.equal(direct.report.legacyIncluded,true);
  assert.ok(direct.matches.every(s=>s.sourceId==="ncode"));
  assert.equal(run({q:"nCode"}).matches.length,0);
  assert.equal(run({legacy:"1",q:"nCode"}).matches.length,148);
  assert.equal(run({legacy:"0"}).matches.length,550);
  assert.equal(run({}).matches.length,550);
  assert.equal(report(rows,{days:"all"}).current.sessions,550);
  assert.equal(report(rows,{days:"all",legacy:"1"}).current.sessions,700);
  assert.equal(report(rows,{days:"all",source:"ncode"}).current.sessions,150);
  assert.equal(telemetryQuery.safeParse({legacy:"false"}).success,false);
});

test("legacy-only snapshots stay empty by default and active harness archives remain discoverable",()=>{
  const retired={...sample(1,"2026-04-12"),sourceId:"ncode"};
  const alternateCase={...retired,sourceId:"nCode"};
  assert.equal(report([alternateCase],{days:"all"}).current.sessions,0);
  assert.equal(report([alternateCase],{days:"all",source:"ncode"}).current.sessions,1);
  const activeArchive={...sample(2,"2026-04-12"),sourceId:"opencode",archived:true};
  const view=report([retired],{days:"all"});
  assert.equal(view.population,0);
  assert.equal(view.legacySessions,1);
  assert.equal(view.current.sessions,0);
  assert.equal(view.current.cost,null);
  assert.equal(view.rows.length,0);
  assert.equal(report([retired],{days:"all",legacy:"1"}).rows.length,1);
  assert.equal(report([retired,activeArchive],{scope:"archived"}).rows[0].sourceId,"opencode");
});
