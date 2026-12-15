import test from "node:test";
import assert from "node:assert/strict";
import {readerBudget} from "../lib/reader-budget";
import {projectJournal} from "../lib/atlas/project-journal";
import {pack} from "../lib/atlas/depth";
import {rankIndex} from "../lib/atlas/rank";
import {monthWindows} from "../lib/collection/month-windows";

test("Project history replaces just the changed chunk and drops retired ones",()=>{
  const prompt=(text:string)=>({at:100,turn:2,text,role:"user",automatic:false});
  const a=pack([prompt("a"),{...prompt("skip"),automatic:true},{...prompt("reply"),role:"assistant"}],"a");
  const b=pack([prompt("b")],"b"),old=pack([prompt("old")],"old");
  const initial=projectJournal();
  assert.deepEqual(initial.read("a",a).prompts,[[2,100,"a"]]);
  initial.read("b",b);initial.read("old",old);
  const next=projectJournal(initial.entries());
  next.read("a",a);
  assert.deepEqual(next.read("b",pack([prompt("new")],"b")).prompts,[[2,100,"new"]]);
  assert.deepEqual(next.summary(),{reused:1,rebuilt:1,retained:2});
  const third=projectJournal(next.entries(),0);
  third.read("old",old);
  assert.deepEqual(third.summary(),{reused:0,rebuilt:1,retained:0});
});

test("Memory pressure preserves active vectors, evicts whole inactive blocks and has hysteresis",()=>{
  const mb=1024**2,idx=rankIndex();
  assert.ok(idx.retain("a",[Buffer.alloc(120)]));
  assert.ok(idx.retain("b",[Buffer.alloc(100)]));
  idx.resize(100);assert.equal(idx.usage(),100);
  idx.resize(0);assert.equal(idx.usage(),0);assert.equal(idx.size(),0);
  assert.equal(readerBudget(600*mb,false,"archive").constrained,false);
  assert.equal(readerBudget(600*mb,true,"archive").constrained,true);
  assert.equal(readerBudget(510*mb,true,"archive").constrained,false);
  for(const active of ["combined","live","archive","tail",undefined] as const){
    const b=readerBudget(700*mb,false,active);
    assert.ok(b.archive+b.live+b.tail<=32*mb);
    if(active==="combined")assert.ok(b.live>b.tail&&b.tail>0);
    else if(active)assert.equal(b[active],32*mb);
  }
});

test("Annual selection preserves every UTC day across leap years, DST and clipped months",()=>{
  for(let start=0;start<400;start++){
    const days=Array.from({length:365},(_,i)=>({date:new Date(Date.UTC(2023,1,start+i)).toISOString().slice(0,10),count:(i+start)%8}));
    const months=monthWindows(days);
    assert.deepEqual(months.flatMap(m=>m.counts),days.map(d=>d.count));
    assert.equal(months.at(-1)!.toMs-months[0].fromMs,365*86400000);
    assert.equal(months.reduce((n,m)=>n+m.active,0),days.filter(d=>d.count>0).length);
    for(let i=1;i<months.length;i++)assert.equal(months[i-1].toMs,months[i].fromMs);
  }
});

test("Performance gate rejects missing samples and regressions against comparable workloads",async()=>{
  const file="../scripts/investigation-budget.mjs";
  const {regressions}=await import(file);
  const row={version:2,indexMiB:490,rounds:48,population:6000,transcripts:27,peakMiB:500,endingMiB:400,collectionP95:12,telemetryP95:10,transcriptP95:30,semanticP95:400,projectsP95:300,semanticFirst:1300,projectsFirst:1400};
  const prior=[row,row,row];
  assert.deepEqual(regressions(row,prior),[]);
  assert.equal(regressions({...row,indexMiB:800},prior).length,1);
  assert.equal(regressions({...row,semanticP95:1050},prior).length,1);
  assert.equal(regressions({...row,transcripts:0,endingMiB:NaN},prior).length,2);
  assert.deepEqual(regressions({...row,semanticP95:1050,population:10000},prior),[]);
});
