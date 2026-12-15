"use client";
import {useState} from "react";
import type {TelemetryReport} from "@/lib/collection/session-telemetry";
import {identityColor} from "@/lib/identity-color";
type Tree=NonNullable<TelemetryReport["lineage"]>;
export default function BranchTree({tree,focus}:{tree:Tree;focus:(source:string,session:string)=>void}){
  const [fold,set]=useState<Set<string>>(new Set()),[scale,zoom]=useState(1);
  const [needle,search]=useState("");
  const stack:number[]=[];
  const rows:{node:Tree["nodes"][number];parent:number}[]=[];
  let skip=Infinity;
  for(const n of tree.nodes){
    if(n.depth>skip)continue;
    skip=fold.has(n.session)?n.depth:Infinity;
    const parent=n.depth?stack[n.depth-1]:-1;
    stack[n.depth]=rows.length;rows.push({node:n,parent});
  }
  const dx=258,dy=92,w=(1+Math.max(0,...rows.map(x=>x.node.depth)))*dx,h=rows.length*dy;
  return <div>
    <div className="flex flex-wrap items-center gap-3 py-3 text-sm">
      <button aria-label="Zoom out" onClick={()=>zoom(Math.max(.6,scale-.2))}>−</button>
      <span>{Math.round(scale*100)}%</span>
      <button aria-label="Zoom in" onClick={()=>zoom(Math.min(1.6,scale+.2))}>+</button>
      <button onClick={()=>{zoom(1);set(new Set());}}>Expand all</button>
      <span>{rows.length} visible</span>
      <input type="search" value={needle} placeholder="Jump to a title" aria-label="Jump to a title" className="min-w-0 bg-bg border border-bd rounded px-2 py-1" onChange={e=>search(e.target.value)}/>
      <button disabled={!needle} onClick={()=>{const i=rows.findIndex(({node:n})=>n.title.toLowerCase().includes(needle.toLowerCase()));if(i>=0)document.getElementById("tree-"+i)?.scrollIntoView({block:"center",inline:"center"});}}>Find</button>
    </div>
    <div className="max-h-[55vh] overflow-auto rounded-xl border border-bd bg-bg">
      <div style={{width:w*scale,height:h*scale}}>
        <div className="relative origin-top-left" style={{width:w,height:h,transform:"scale("+scale+")"}}>
          <svg className="absolute inset-0" width={w} height={h} aria-hidden="true">
            {rows.map(({node:n,parent},i)=>parent<0?null:<path key={n.session} d={`M${n.depth*dx-32} ${parent*dy+46} C${n.depth*dx} ${parent*dy+46} ${n.depth*dx-20} ${i*dy+46} ${n.depth*dx+8} ${i*dy+46}`} stroke={identityColor(n.source)} fill="none" strokeWidth="2"/>)}
          </svg>
          {rows.map(({node:n},i)=><div id={"tree-"+i} key={n.session} className={"absolute rounded-xl border px-3 py-2 text-xs "+(n.selected?"border-accent bg-bg-elev":"border-bd bg-bg-subtle")} style={{top:i*dy+6,left:n.depth*dx+8,width:218,height:80}}>
            <div className="flex justify-between text-fg-muted"><span>{n.relation} · {n.at?new Date(n.at).toISOString().slice(0,10):"Undated"}</span>
              {n.branches>0&&<button aria-expanded={!fold.has(n.session)} onClick={()=>{const s=new Set(fold);if(s.has(n.session))s.delete(n.session);else s.add(n.session);set(s);}}>{fold.has(n.session)?"+":"−"} {n.branches}</button>}</div>
            <a className="block truncate my-1 font-semibold" href={"/collection/session?"+new URLSearchParams({sourceId:n.source,sessionId:n.session,...(n.source==="ncode"?{legacy:"1"}:{})})}>{n.title||"Untitled chat"}</a>
            <button className="text-accent-soft" onClick={()=>focus(n.source,n.session)}>{n.selected?"Selected":n.archived?"Inspect summary":"Follow branch →"}</button>
          </div>)}
        </div>
      </div>
    </div>
  </div>;
}
