import test from "node:test";
import assert from "node:assert/strict";
import {chronicle} from "../lib/atlas/biography";
import {segments} from "../lib/atlas/semantic";
import type {Trace} from "../lib/atlas/genealogy";
const item=(track:number,text:string):Trace=>({track,turn:1,at:Date.UTC(2026,track,1),text,source:"codex",model:"m",project:"one",role:"user",tags:"",href:"/demo/"+track});
test("Chapters use dated user evidence and returns require separate chats",()=>{
  const a=item(1,"Please implement orchard shading for pear trees"),b=item(4,"Verify orchard shading for autumn leaves");
  const r=chronicle([b,a,a,{...item(3,"Do not include assistant content"),role:"assistant"}],id=>id===1?"one":"two");
  assert.equal(r.count,2);
  assert.equal(r.chapters.length,2);
  assert.equal(r.returns.length,1);
  assert.equal(r.returns[0].a.href,a.href);
  assert.deepEqual(r.returns[0].projects,["one","two"]);
  assert.equal(chronicle([a,{...b,track:1}],()=>"" ).returns.length,0);
  assert.equal(chronicle([],()=>"").count,0);
});
test("Semantic windows overlap and retain terms beyond the initial preview",()=>{
  const text=" ".repeat(633)+"archaeology "+" ".repeat(7000)+"revisit";
  const windows=segments(text);
  assert.ok(windows.some(x=>x.terms.includes("archaeology")));
  assert.ok(windows.at(-1)?.terms.includes("revisit"));
  assert.ok(windows.at(-1)!.offset>7000);
});
test("Worker cues remain inspectable without counting as personal prompts",()=>{
  const result=chronicle([item(1,"# Sol worker S01: inspect village geometry and verify generation"),item(2,"What if we rebuild the village after a flood?")],()=>"Kin & Timber");
  assert.equal(result.workers[0].count,1);
  assert.equal(result.count,1);
  assert.equal(result.chapters[0].mix[0].n,1);
});
