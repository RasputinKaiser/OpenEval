"use client";
import {modelColor} from "@/lib/identity-color";
import {useState} from "react";
import type {fingerprints} from "@/lib/mining/fingerprints";
type Group=ReturnType<typeof fingerprints>["groups"][number];
const metrics:[string,(g:Group)=>number|null][]=[
  ["Prompts per session",g=>g.prompts/g.sessions],
  ["Preview bytes per prompt",g=>g.prompts?g.promptBytes/g.prompts:null],
  ["Tool calls per prompt",g=>g.prompts?g.calls/g.prompts:null],
  ["Flags per 100 results",g=>g.results?100*g.failures/g.results:null],
  ["Matching retries per 100 calls",g=>g.calls?100*g.repeats/g.calls:null],
  ["Compactions per 100 prompts",g=>g.prompts?100*g.compactions/g.prompts:null],
  ["Mean timed call (ms)",g=>g.timed?g.ms/g.timed:null],
];
export default function ModelComparison({groups}:{groups:Group[]}){
  const [a,first]=useState(0);
  const [b,second]=useState(()=>groups.findIndex(g=>g.source===groups[0].source && g.model!==groups[0].model));
  const left=groups[a]??groups[0],right=groups[b]??groups[1];
  if(!right)return null;
  return <section className="card p-4 space-y-4">
    <h2 className="text-base font-semibold">Compare two session groups</h2>
    <div className="grid sm:grid-cols-2 gap-3">{[left,right].map((g,i)=>
      <label key={i} className="grid gap-1 min-w-0"><span>{i?"B":"A"} · {g.sessions.toLocaleString()} sessions · {g.prompts.toLocaleString()} prompts</span>
        <select className="w-full min-w-0 p-2 bg-bg border border-bd rounded" value={groups.indexOf(g)} onChange={e=>(i?second:first)(Number(e.target.value))}>
          {groups.map((r,k)=><option key={k} value={k}>{r.source} · {r.model} · {r.provenance}</option>)}
        </select></label>)}</div>
    {left.source!==right.source && <p className="text-warn">Different harnesses may record different subsets of the same work.</p>}
    <details open>
      <summary className="font-semibold py-2">How your prompts changed</summary>
      <p className="text-sm text-fg-muted max-w-prose">Each month uses prompt timestamps in UTC. Short means 1–80 preview bytes. Later prompts follow another indexed prompt in the same session and date range. Previews can be clipped.</p>
      <div className="overflow-auto max-h-96">
        <table className="w-full text-right tabular-nums whitespace-nowrap">
          <thead className="sticky top-0 bg-bg"><tr>{["Month","Group","Prompts","Bytes / prompt","Short","Later","Evidence"].map(label=><th className="p-2" key={label}>{label}</th>)}</tr></thead>
          <tbody>{Array.from(new Set([...Object.keys(left.months),...Object.keys(right.months)])).sort().reverse().map(month=>
            [left,right].map((group,i)=>{
              const m=group.months[month];
              if(!m)return null;
              const {source,session,revision}=m.sample;
              const ledger=/^(hermes|opencode):/.test(revision);
              const params=new URLSearchParams({sourceId:source,sessionId:session,...(ledger?{hermesRevision:revision,turn:String(m.turn)}:{revision,seek:String(m.turn)})});
              return <tr key={month+i} className="border-t border-bd-subtle"><td className="p-2">{month}</td>
                <th scope="row"><span className="inline-block size-2 rounded-sm mr-2" style={{background:modelColor(group.model)}}/>{i?"B":"A"}</th>
                <td className="p-2">{m.prompts}</td><td>{Math.round(m.bytes/m.prompts)}</td><td>{Math.round(100*m.short/m.prompts)}%</td><td>{m.followups}</td>
                <td><a className="underline text-accent-soft" href={"/collection/session?"+params}>Turn {m.turn}</a></td></tr>;
            }))}</tbody>
        </table>
      </div>
      {!left.prompts && !right.prompts && <p>No indexed prompts for these groups.</p>}
    </details>
    {metrics.map(([label,measure])=>{
      const values=[measure(left),measure(right)],max=Math.max(...values.map(v=>v??0));
      return <div key={label} className="grid sm:grid-cols-[15rem_1fr] items-center gap-2">
        <span>{label}</span><div>{values.map((v,i)=><div key={i} className="flex items-center gap-2 tabular-nums">
          <span>{i?"B":"A"}</span><div className="flex-1"><div style={{width:(max && v?100*v/max:0)+"%",background:modelColor((i?right:left).model)}} className="h-2 rounded-sm"/></div>
          <span className="w-24 text-right">{v==null?"—":v.toLocaleString("en-US",{maximumFractionDigits:2})}</span>
        </div>)}</div>
      </div>;
    })}
    <p className="text-xs text-fg-muted">Each row uses its own scale. Prompt previews may be truncated. Matching retries use the recorded tool and argument preview following an error. Missing denominators show a dash.</p>
  </section>;
}
