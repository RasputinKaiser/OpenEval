"use client";
import BranchTree from "./BranchTree";
import {useState} from "react";
import type {TelemetryReport} from "@/lib/collection/session-telemetry";
import {identityColor,modelColor} from "@/lib/identity-color";

const open=(r:{source:string;session:string})=>"/collection/session?"+new URLSearchParams({sourceId:r.source,sessionId:r.session});
const date=(at:number)=>at>0?new Date(at).toISOString().slice(0,10):"Undated";
export default function Journey({data,change}:{data:TelemetryReport;change:(filters:Record<string,string>)=>void}){
  const [expanded,setExpanded]=useState(false);
  const j=data.journey!;
  const tree=data.lineage;
  const selected=j.groups.slice(0,expanded?80:12);
  const cols="minmax(150px,1fr) repeat("+Math.max(1,j.months.length)+", minmax(38px, 1fr))";
  return <section className="space-y-5">
    {tree===null && <p role="alert">This session is missing or has conflicting IDs. Choose another session.</p>}
    {tree && <div className="card p-4 space-y-3">
      <div className="flex justify-between"><h2 className="font-semibold">Conversation tree</h2>
        <button className="text-accent-soft" onClick={()=>change({focusSource:"",focusSession:""})}>Close tree</button></div>
      <p className="text-sm text-fg-muted">Recorded relationships in this harness, including sessions outside your current filters. {tree.nodes.length===1 && "No other linked sessions found."}</p>
      {(tree.cycle||tree.missing||tree.truncated) && <p className="text-warn">{tree.cycle && "Circular link skipped. "}{tree.missing && "Some links are missing or ambiguous. "}{tree.truncated && "Showing the first 512 nodes."}</p>}
      <BranchTree tree={tree} focus={(focusSource,focusSession)=>change({focusSource,focusSession})}/>
      <details><summary>Text outline</summary><div className="max-h-[55vh] overflow-auto">
        {tree.nodes.map(n=><a key={n.session} href={open(n)} style={{marginLeft:Math.min(10,n.depth)*16,borderLeftColor:identityColor(n.source)}}
          className={"block border-l-2 px-3 py-2 hover:bg-bg-elev "+(n.selected?"bg-bg-elev":"")}>
          <span className="block text-xs text-fg-muted">{n.depth>0?"↳ ":""}{n.relation} · {date(n.at)} {n.archived?"· Summary":""} {n.selected?"· Selected":""} {n.branches?"· "+n.branches+" links":""}</span>
          <span className="line-clamp-2 [overflow-wrap:anywhere]">{n.title}</span>
        </a>)}
      </div></details>
    </div>}
    <div className="card p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-x-4">
        <h2 className="text-lg font-semibold mr-auto">Session starts by month</h2>
        {(["project","model","source"] as const).map(by=><button key={by} className="min-h-11 capitalize aria-pressed:text-accent-soft aria-pressed:underline underline-offset-4" aria-pressed={j.by===by} onClick={()=>change({history:by})}>{by==="source"?"Harness":by}</button>)}
      </div>
      <p className="text-sm text-fg-muted">Select a count to open that month. Each row scales to its busiest month. Dates use UTC. {j.undated>0 && j.undated+" undated sessions excluded."}</p>
      <div className="overflow-auto max-h-[65vh]">
        <div className="grid gap-1 sticky top-0 z-10 bg-bg py-2" style={{gridTemplateColumns:cols}}>
          <span className="text-xs">Top {selected.length} of {j.total}</span>
          {j.months.map(m=><span key={m} className="text-center text-xs text-fg-muted">{m.slice(5)}<br/>{m.slice(0,4)}</span>)}
        </div>
        {selected.map(g=>{
          const peak=Math.max(...Object.values(g.months));
          const color=j.by==="model"?modelColor(g.name):j.by==="source"?identityColor(g.id):"var(--color-accent)";
          return <div key={g.id} className="grid gap-1 items-center border-t border-bd-subtle py-2" style={{gridTemplateColumns:cols}}>
            <div className="sticky left-0 bg-bg pr-2">
              <div className="text-sm font-medium truncate" title={g.name}>{j.by==="project"?g.name.split(/[\\/]/).filter(Boolean).at(-1)||g.name:g.name}</div>
              <div className="text-xs text-fg-muted tabular-nums">{g.count} · <a className="underline" title={date(g.first.at)} href={open(g.first)}>First</a> / <a className="underline" title={date(g.last.at)} href={open(g.last)}>Latest</a></div>
              <div className="flex h-1 mt-1">{Object.entries(g.sources).map(([source,n])=><span key={source} title={source+" · "+n} style={{background:identityColor(source),flex:n}}/>)}</div>
            </div>
            {j.months.map(m=>g.months[m]?<button key={m} className="rounded-sm text-xs min-h-11 tabular-nums hover:ring-1 ring-fg"
              aria-label={g.name+" · "+m+" · "+g.months[m]+" starts"}
              style={{background:"color-mix(in srgb,"+color+" "+(10+36*Math.sqrt(g.months[m]/peak))+"%,var(--color-bg))"}}
              onClick={()=>change({[j.by==="model"?"labelModel":j.by]:g.id||"__unknown__",month:m,day:"",history:""})}>{g.months[m]}</button>:<span key={m} className="text-center text-fg-dim">·</span>)}
          </div>;
        })}
      </div>
      {j.groups.length>12 && <button className="text-accent-soft py-2" onClick={()=>setExpanded(!expanded)}>{expanded?"Show top 12":"Show "+j.groups.length+" rows"}</button>}
      <p className="text-xs text-fg-muted">First and latest open the matching sessions. Filter the library to narrow the top 80. Model rows use the session label. The strip below each name shows the harness mix.</p>
    </div>
  </section>;
}
