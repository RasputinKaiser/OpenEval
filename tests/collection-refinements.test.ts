import test from "node:test";
import assert from "node:assert/strict";
import {snapshotInventory} from "../lib/collection/snapshot-inventory";
import {restoreDiscovery,identity} from "../lib/atlas/discovery";
import {historyPreview} from "../lib/collection/history-preview";
import {projectGroupKey} from "../lib/atlas/genealogy";
import {workspaceLink} from "../components/workspace-store";
import {transcriptHref,retainedLocation} from "../lib/transcript-location";

test("Pinned inventory keeps unknown prices and unknown file coverage distinct from measured zero",()=>{
  type Session=Parameters<typeof snapshotInventory>[0][number];
  const fixture=(values:Partial<Session>)=>values as Session;
  const rows=([
    {metricSources:{cost:"missing"},costUsd:0,toolErrors:1,toolCalls:3},
    {metricSources:{cost:"measured"},costUsd:0,archived:true,parentSessionId:"p"},
    {metricSources:{cost:"inferred"},costUsd:3.5,inputTokens:1200}
  ] as const).map((row,i)=>fixture({...row,sessionId:String(i),sourceId:"hemlock",sourceLabel:"Hemlock",
    metricSources:{cost:row.metricSources.cost,tokens:"measured",duration:"missing",turns:"measured",model:"missing"}
  }));
  const totals=snapshotInventory(rows,undefined,false);
  assert.equal(totals.files,undefined);
  assert.equal(totals.totalSubagentSessions,1);
  assert.equal(totals.totalPricedSessions,2);
  assert.equal(totals.totalCostUsd,3.5);
  assert.equal(totals.totalToolErrors,1);
  const sources=[{id:"ncode",status:"present",filesFound:5},{id:"hemlock",status:"present",filesFound:2}] as Parameters<typeof snapshotInventory>[1];
  assert.equal(snapshotInventory(rows,sources,false).files?.count,2);
  assert.equal(snapshotInventory(rows,sources,true).files?.count,7);
});

test("A later conversation relates only to its matched turn, respects hidden ideas and never implies completion",()=>{
  const turn=(track:number,n:number)=>({track,turn:n,at:track*1000,source:"hemlock",model:"unknown",project:"OpenEval",text:"Test the timeline with long sessions",href:"/collection/session?sessionId="+track,reason:"Experiment",quality:5,terms:[]});
  const before=turn(1,1),after=turn(2,2);
  const view=restoreDiscovery({matches:[],passages:[before,after,turn(3,1)],last:[[1,1000],[2,2000],[3,3000]],pairs:[
    {before,after,score:1,why:"shared terms",gap:0},
    {before:turn(3,3),after,score:2,why:"other prompt",gap:0}
  ]});
  const find=(ids:string[]=[])=>view({view:"discover",ids}).finds;
  assert.equal(find().find(f=>f.id===identity(before))?.related?.id,identity(after));
  assert.equal(find([identity(after)]).find(f=>f.id===identity(before))?.related,null);
  assert.equal(find().find(f=>f.id===identity(turn(3,1)))?.related,null);
});

test("Seeded transcript links, bookmarks, project identities and preview reflow across 1200 mixed harness cases",()=>{
  let seed=123;
  const random=()=>seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  for(let i=0;i<1200;i++){
    const source=["hemlock","claude","hermes","opencode","future 💡/#&"][random()%5];
    const session="研究 é 🧑🏿‍💻 / ?#& "+random(),turn=random()+1;
    const revision=source+":"+random();
    const url=new URL(transcriptHref({kind:"session",source,session,turn,revision}),"http://local");
    assert.equal(url.searchParams.get("sessionId"),session);
    assert.equal(url.searchParams.get("sourceId"),source);
    assert.equal(url.searchParams.get(["hermes","opencode"].includes(source)?"turn":"seek"),String(turn));
    const href=transcriptHref({kind:"retained",rev:"archive:ta_"+"a".repeat(40),turn,offset:i*12000});
    assert.equal(retainedLocation.parse(Object.fromEntries(new URLSearchParams(href.split("#")[1]))).offset,i*12000);
    const saved="/atlas?project="+encodeURIComponent(session);
    assert.ok(workspaceLink.safeParse(saved).success);
    assert.ok(!workspaceLink.safeParse(saved+"&snapshot="+turn).success);
    assert.equal(projectGroupKey(session,{key:revision}),revision);
    const result=historyPreview({text:"## My request: "+session.repeat(1+random()%80),model:"fallback",project:session});
    assert.ok(result.excerpt.length<=291&&result.full.length<=1201);
    assert.equal(result.model,"");
  }
});
