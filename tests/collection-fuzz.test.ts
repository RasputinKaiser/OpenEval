import {test} from "node:test";
import assert from "node:assert/strict";
import {historyPreview} from "../lib/collection/history-preview";
import {bestTurns} from "../lib/atlas/semantic";
import {TelemetryPages} from "../lib/collection/telemetry-pages";
import {telemetryQuery} from "../lib/collection/session-telemetry";
import {normalizeNativeEvent} from "../lib/live/native-events";
import {parseTranscriptRecords} from "../lib/live/transcript";

function random(seed:number){
  let n=seed;
  return (limit:number)=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return Math.floor(n/4294967296*limit)};
}
test("history preview fuzz preserves Unicode boundaries, strips local identifiers, bounds excerpts",()=>{
  const rng=random(2271);
  const words=["🌲","🧑🏽‍💻","草原","קוד","München","ترجمة","x","é","/Users/fixtureuser/Documents","a@b.example"];
  for(let i=0;i<450;i++){
    const unit=words[rng(words.length)];
    const p=historyPreview({text:unit.repeat(rng(320)+1)+" 🌳".repeat(190),model:"fixtureuser",project:"/Users/fixtureuser/Archive"});
    assert.doesNotMatch(p.excerpt,/fixtureuser|a@b\.example/);
    assert.ok(p.full.length<=1201&&p.excerpt.length<=291);
    for(const text of [p.full,p.excerpt])assert.ok(!/[\uD800-\uDFFF]/u.test(text),"broken UTF-16 at row "+i);
  }
});
test("malformed event fuzz preserves later dialogue and does not leak a runtime type error",()=>{
  const rng=random(4872);
  const values=[null,{},1,"bad",["text"],[null],false,{type:"text",text:"x"}];
  for(let i=0;i<500;i++){
    const v=values[rng(values.length)];
    const row={type:i%2?"assistant/message":"tool/result",seq:i,time:i,data:{message:{content:v}}};
    try{normalizeNativeEvent(row,"deepseek-jsonl")}catch(e){assert.ok(e instanceof Error&&!(e instanceof TypeError),"unhandled event shape at row "+i)}
    const r=parseTranscriptRecords(["{",JSON.stringify(v),JSON.stringify({type:"user",message:{content:"valid ending"}})]);
    assert.ok(r.turns.some(t=>t.preview.includes("valid ending")));
  }
});
test("ranked search fuzz agrees with a complete stable sort for repeated scores",()=>{
 const rng=random(876);
 for(let i=0;i<200;i++){
   const m=new Map(Array.from({length:rng(1700)},(_,n)=>[String(n),{score:rng(25)/25}]));
   const k=rng(210);
   assert.deepEqual([...bestTurns(m,k)], [...m].sort((a,b)=>b[1].score-a[1].score).slice(0,k));
 }
});
test("local time envelopes reject malformed or reversed inputs",()=>{
 const rng=random(4231);
 for(let i=0;i<500;i++){
   const from=Date.UTC(2000+rng(36),rng(12),rng(28)+1,rng(24)),to=from+(rng(138)-10)*86400000;
   const day=(n:number)=>new Date(n).toISOString().slice(0,10);
   const q={days:"custom",from:day(from),to:day(to-1),windowStart:from,windowEnd:to};
   assert.equal(telemetryQuery.safeParse(q).success,to>from&&to-from<=120*86400000);
   assert.ok(!telemetryQuery.safeParse({...q,windowStart:"NaN"}).success);
 }
});
test("rotating snapshot fuzz never returns an unrelated or partial generation",()=>{
 const rng=random(8139),pages=new TelemetryPages(),base=Date.now();
 for(let i=0;i<3000;i++){
   const now=base+i*1000;
   const page={generatedAtMs:now,value:{aggregate:{partial:rng(10)===0}}} as Parameters<typeof pages.pin>[0];
   if(rng(4)===0)pages.pin(page,now);else pages.remember(page);
   const id=now-rng(8)*1000;
   const result=pages.find(id,now);
   if(result){assert.equal(result.generatedAtMs,id);assert.ok(!result.value.aggregate.partial);}
 }
});
