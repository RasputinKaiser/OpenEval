// Read-only navigation loop. Print aggregates only, never links, queries or text.
import {loadavg,availableParallelism,freemem} from "node:os";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
const port=Number(process.argv[2]??3000), rounds=Number(process.argv[3]??40);
assert(Number.isInteger(port)&&port>0&&port<=65535);
assert(Number.isInteger(rounds)&&rounds>=1&&rounds<=500);
const samples=new Map(),memory=[];
const contention=process.argv.includes("--contention");
const host=()=>({load1:+loadavg()[0].toFixed(1),cores:availableParallelism(),freeMiB:Math.round(freemem()/1048576)});
const started=host();
let concurrent=0;
let reader,indexMiB;
const gate=process.argv.includes("--gate");
if(gate&&contention)throw Error("Keep concurrent samples separate from the sequential baseline");
if(gate)assert.ok(rounds>=32,"Use at least 32 rounds for a regression check");
async function read(name,route,body){
  const start=performance.now();
  const r=await fetch("http://127.0.0.1:"+port+"/api/"+route,{
    signal:AbortSignal.timeout(90000),
    ...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})
  });
  assert.equal(r.status,200,name+" returned "+r.status);
  const headers=performance.now();
  const data=await r.json();
  if(contention)for(const [phase,time] of [["headers",headers-start],["body",performance.now()-headers]]){
    const key=name+"-"+phase,list=samples.get(key)??[];
    list.push(Math.round(time));samples.set(key,list);
  }
  const list=samples.get(name)??[];
  list.push(Math.round(performance.now()-start));samples.set(name,list);
  return data;
}
async function rss(){
  const m=await read("diagnostics","diagnostics?engine=1");
  if(m.readers?.atlas)reader=m.readers.atlas;
  if(Number.isFinite(m.mining))indexMiB=Math.round(m.mining/1048576);
  assert.ok(m.rss>0);memory.push(Math.round(m.rss/1048576));
}
await rss();
const scope=await read("snapshot","collection/analysis?view=landscape");
assert.ok(scope.weekly.length&&scope.population>0&&!scope.partial);
assert.equal(scope.inventory.totalParsedSessions,scope.population);
assert.equal(scope.annual.history.days.length,365);
assert.ok(scope.annual.heatmapSessions<=scope.population);
const pin="generation="+scope.generation;
const phrases=["terrain generation","memory pressure","tool call latency","project history","incremental refresh","session replay"];
let transcripts=0,skipped=0,checks=0;
for(let i=0;i<rounds;i++){
  if(i===2||i===4){
    // Independent tabs plus a refresh must not change the first tab's evidence.
    await read("other-tab","collection/analysis?view=landscape&fresh=1");
  }
  const w=scope.weekly.at(-1-i%scope.weekly.length),end=new Date(w.startMs);
  end.setDate(end.getDate()+7);
  const to=end.getTime(),from=w.startMs,iso=t=>new Date(t).toISOString().slice(0,10);
  const params=pin+"&vizFrom="+from+"&vizTo="+to+"&limit=40";
  await read("collection","collection?quick=1&rollup=1&legacy=0&limit=80");
  const a=await read("analysis","collection/analysis?"+params);
  const b=await read("evidence","collection/evidence/sessions?"+params);
  const t=await read("telemetry","telemetry?"+pin+"&days=custom&from="+iso(from)+"&to="+iso(to-1)+"&windowStart="+from+"&windowEnd="+to);
  for(const n of [a.generation,b.generation,t.generatedAtMs])assert.equal(n,scope.generation,"Snapshot drift");
  for(const n of [a.totalMatched,b.totalMatched,t.current.sessions])assert.equal(n,w.sessions,"Population drift");
  assert.equal(a.usageTotals.tokens,t.current.tokens,"Token drift");
  checks++;
  const session=b.sessions.find(s=>!s.archived);
  if(session){
    const q=new URLSearchParams({sourceId:session.sourceId,sessionId:session.sessionId});
    const transcript=await read("transcript","collection/transcript?"+q);
    assert.ok(Array.isArray(transcript.turns));transcripts++;
  }else skipped++;
  const search=()=>read("semantic","atlas",{view:"passages",corpus:i%3?"archive":"combined",deep:true,semantic:true,feature:phrases[i%phrases.length]});
  const history=()=>read("projects","atlas",{view:i%2?"history":"museum",overviewOnly:true});
  const [r,project]=contention?await Promise.all([search(),history(),read("parallel-collection","collection?quick=1&rollup=1&legacy=0&limit=80")]):[await search(),await history()];
  if(contention)concurrent++;
  assert.ok(r.passages&&r.passages.stats.spans>0&&!r.passages.stats.failed,"Semantic coverage unavailable");
  assert.ok(i%2?project.tree?.timeline:project.tree?.museum,"No project history");
  assert.equal(project.tree.depth?.failed,0,"Project history read failure");
  if((i+1)%5===0||i===rounds-1)await rss();
  await pause(180);
}
console.log({started,ended:host(),concurrent,rounds,checks,transcripts,skipped,population:scope.population,rssMiB:memory});
const summary={at:new Date().toISOString(),version:2,indexMiB,rounds,checks,transcripts,population:scope.population,
  peakMiB:Math.max(...memory),endingMiB:memory.at(-1)};
for(const [operation,list] of samples){
  const first=list[0];list.sort((a,b)=>a-b);
  summary[operation+"First"]=first;
  summary[operation+"P95"]=list[Math.ceil(.95*list.length)-1];
  console.log(operation,{first,median:list[Math.floor(list.length/2)],p95:list[Math.ceil(.95*list.length)-1],max:list.at(-1)});
}

if(reader)console.log("Last reader sample",reader);
if(gate){
  assert.ok(reader,"Missing reader measurements");
  const {record}=await import("./investigation-budget.mjs");
  const errors=record(summary);
  assert.deepEqual(errors,[],"Investigation budget exceeded: "+errors.join(", "));
  console.log("Investigation gate passed");
}
