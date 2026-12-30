import test from "node:test";
import assert from "node:assert/strict";
import {prepareGraph,projectName,type Trace} from "../lib/atlas/genealogy";
import {seal,unseal} from "../lib/atlas/portable";
import {identity} from "../lib/atlas/discovery";

function turn(track:number,project:string,text:string):Trace{
  return {track,turn:1,text,source:track===1?"codex":"hemlock",project,at:Date.UTC(2026,track,1),
    href:"/turn/"+track,model:"test",tags:"",role:"user"};
}
test("Graph merges matching origins, separates conflicting repositories and orders feature evidence",()=>{
  const a=turn(1,"alpha","Please add a lunar navigation widget in satellite.ts");
  const b=turn(2,"renamed","Verify lunar navigation widget in satellite.ts");
  const other=turn(3,"/other/alpha","Same name but separate project");
  const graph=prepareGraph([b,other,a],name=>({key:name===other.project?"other":"shared",via:"Git origin"}));
  const tree=graph({group:"shared",feature:"lunar widget",ids:[identity(a)]});
  assert.equal(tree.projects.length,2);
  assert.equal(tree.count,2);
  assert.equal(tree.first?.href,a.href);
  assert.equal(tree.suggestions[0]?.next.href,b.href);
  assert.equal(tree.files[0].name,"satellite.ts");
  assert.equal(graph({group:"missing"}).count,0);
  assert.equal(graph({branch:"hemlock",month:"2026-03"}).count,1);
  assert.equal(projectName("/test/AgentEvals.nosync/.codex/worktrees/alpha"),"OpenEval");
  assert.equal(projectName("/test/Spektis"),"OpenEval");
  assert.equal(projectName("openeval-judge-AbCd12"),"Evaluation sandboxes");
});
test("Encrypted shelf transfers annotations, rejects tampering and rejects incorrect passwords",async()=>{
  const data={["c".repeat(64)]:{hidden:false,note:"private seedling",tags:"plants",collection:"Garden",due:"2027-01-01"}};
  const file=await seal(data,"synthetic-passphrase");
  assert.equal((await file.text()).includes("seedling"),false);
  assert.deepEqual(await unseal(file,"synthetic-passphrase"),data);
  await assert.rejects(unseal(file,"incorrect-passphrase"));
  const bytes=new Uint8Array(await file.arrayBuffer());bytes[bytes.length-1]^=1;
  await assert.rejects(unseal(new Blob([bytes]),"synthetic-passphrase"));
  await assert.rejects(seal(data,"short"));
});

test("Project and month ribbons conserve passage counts for each harness, including grouped tails",()=>{
  const rows=Array.from({length:18},(_,i)=>turn(i+1,"orchard-"+i,"Verify the test sequence"));
  const d=prepareGraph(rows,()=>undefined)({});
  assert.equal(d.origins.length,8);
  assert.equal(d.origins.reduce((sum,o)=>sum+o.n,0),d.count);
  for(const lane of d.lanes){
    const incoming=d.origins.reduce((sum,o)=>sum+(o.by.find(([s])=>s===lane.source)?.[1]??0),0);
    assert.equal(incoming,lane.months.reduce((sum,[,v])=>sum+v,0));
  }
});
