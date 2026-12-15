import test from "node:test";
import assert from "node:assert/strict";
import {discover,type MemoryTurn} from "../lib/atlas/discovery";

const day=86400000,now=Date.UTC(2026,11,12);
function turn(track:number,age:number,text:string):MemoryTurn{
  return {track,at:now-age*day,text,source:track===1?"codex":"hemlock",turn:track,project:"orchard",model:"example",href:"/turn/"+track};
}
const first=turn(1,130,"What if we prototype orchard-map.ts with apricot branches and seasonal sunlight?");
const next=turn(2,10,"Revisit orchard-map.ts and investigate pruning on winter trees.");
test("Rediscovery uses the newest prompt to age the chat even when that message is short",()=>{
  const d=discover([first,next],{},now);
  assert.equal(d.count,1);
  assert.equal(d.finds[0].age,130);
  assert.equal(d.finds[0].href,first.href);
  assert.equal(discover([first,next,{...turn(1,2,"go ahead"),turn:5}],{},now).count,0);
  assert.equal(discover([first,next],{focus:"experiments",days:0},now).finds[0].href,next.href);
});
test("Connections retain both turns across harnesses and filter on the later month",()=>{
  const d=discover([next,first],{view:"connections",focus:"switch",month:"2026-12"},now);
  assert.deepEqual([d.total,d.long,d.switches,d.count],[1,1,1,1]);
  assert.deepEqual([d.pairs[0].before.href,d.pairs[0].after.href,d.pairs[0].gap],[first.href,next.href,120]);
  assert.ok(d.pairs[0].why.includes("orchard-map.ts"));
  assert.equal(discover([first,next],{view:"connections",month:"2026-09"},now).count,0);
});
test("A shared project, duplicates and harness templates do not establish continuity",()=>{
  const other=turn(3,70,"Design a notebook for tracking monthly grocery bills and recipes");
  assert.equal(discover([first,other,{...first,track:4,at:now}],{},now).total,0);
  assert.equal(discover([{...first,text:"[IMPORTANT: background activity] "+first.text}],{},now).count,0);
});

import {anniversary,prepareDiscovery,restoreDiscovery,type Snapshot} from "../lib/atlas/discovery";

test("Anniversaries clamp leap days and use the date of the prompt, even if the chat continued",()=>{
  assert.equal(anniversary(Date.UTC(2024,2,31),1),Date.UTC(2024,1,29));
  assert.equal(anniversary(Date.UTC(2024,1,29),12),Date.UTC(2023,1,28));
  const event={...first,at:anniversary(now,3)};
  const d=discover([event,turn(1,2,"yes")],{view:"today"},now);
  assert.equal(d.finds[0].href,first.href);
  assert.equal(discover([event],{view:"today",period:1},now).count,0);
});
test("Shelf identities survive revision changes and a dismissal excludes the selected turn",()=>{
  const item={...first,href:"/collection/session?sessionId=A&revision=v1"};
  const id=discover([item],{},now).finds[0].id;
  const newer={...item,href:item.href.replace("v1","v2")};
  assert.equal(discover([newer],{view:"shelf",ids:[id]},now).count,1);
  assert.equal(discover([newer],{view:"discover",ids:[id]},now).count,0);
  assert.equal(discover([{...newer,text:newer.text+" changed"}],{view:"shelf",ids:[id]},now).count,0);
});
test("A three-chat map preserves dated evidence through a snapshot round trip",()=>{
  const middle=turn(3,65,"Implement orchard-map.ts to display fruit harvest seasons using SVG.");
  let saved:Snapshot|undefined;
  const run=prepareDiscovery([next,middle,first],now,x=>{saved=x;});
  const d=run({view:"map",topic:"orchard-map.ts"});
  assert.equal(d.count,1);
  assert.deepEqual(d.histories[0].turns.map(t=>t.href),[first.href,middle.href,next.href]);
  assert.equal(d.histories[0].span,120);
  assert.deepEqual(restoreDiscovery(JSON.parse(JSON.stringify(saved)),now)({view:"map"}),run({view:"map"}));
  assert.equal(run({view:"evolution"}).histories[0].turns[1].cue,"Implementation request");
  assert.equal(discover([first,next],{view:"map"},now).count,0);
});

test("Project maps separate historical aliases, worktree paths and prompt references",()=>{
  const rows=[{...first,project:"/work/AgentEvals.nosync/.ncode/worktrees/test"},
    {...next,project:"misc",text:"Compare this indexing strategy against OpenEval"},
    {...turn(3,5,"look at the river"),project:"Kin&Timber3D"},
    {...turn(4,8,"build the extension"),project:"/Downloads/kin-timber-godot"}];
  const run=prepareDiscovery(rows,now);
  const map=run({view:"map",family:"openeval"});
  assert.equal(map.count,2);
  assert.equal(map.trail?.entries[1].via,"Prompt mention only");
  assert.equal(run({view:"map",family:"openeval",focus:"labels"}).count,1);
  assert.equal(run({view:"map",family:"kin-timber"}).count,2);
});
