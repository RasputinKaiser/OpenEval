import type {operations} from "@/lib/mining/operations";
import {fmtNumFull as n} from "@/lib/format";
function elapsed(v:number|null) {
  if (v===null) return "—";
  return v>=60000 ? (v/60000).toFixed(1)+" min" : v>=1000 ? (v/1000).toFixed(1)+" s" : n(v)+" ms";
}
export default function Operations({report}:{report:ReturnType<typeof operations>}) {
  return <section className="space-y-4">
    <h2 className="font-semibold text-base">One operation, different harnesses</h2>
    <p className="text-fg-muted max-w-3xl leading-6">Compare recorded tool labels side by side. Groups describe common operations. Workloads, error detection and time coverage differ, so rates alone cannot rank harnesses. Select a tool to inspect its evidence.</p>
    {report.map(([group,items])=><details key={group} open={group!=="Unmapped"} className="border-t border-bd-subtle">
      <summary className="font-medium py-3 cursor-pointer">{group} · {n(items.reduce((a,b)=>a+b.results,0))} results</summary>
      <div className="overflow-auto"><table className="text-right whitespace-nowrap w-full tabular-nums text-xs">
        <caption className="sr-only">{group} by source and original tool label</caption>
        <thead className="text-fg-muted"><tr>{["Harness / tool","Sessions","Results","Recorded errors","Other flags","Flag rate","Timed","P50","P95"].map((name,i)=><th key={name} className={"p-2 font-medium "+(!i?"text-left":"")}>{name}</th>)}</tr></thead>
        <tbody>{items.map(r=><tr key={r.source+"/"+r.tool} className="border-t border-bd-subtle hover:bg-bg-elev">
          <th scope="row" className="text-left font-medium"><a className="inline-flex items-center min-h-11 text-accent-soft underline underline-offset-4" href={"/mining?"+new URLSearchParams({source:r.source,tool:r.tool})}>{r.source} / {r.tool}</a></th>
          {[n(r.tracks),n(r.results),n(r.recorded),n(r.errors-r.recorded),(r.errors*100/r.results).toFixed(1)+"%",n(r.timed),elapsed(r.p50),elapsed(r.p95)].map((v,i)=><td className="p-2" key={i}>{v}</td>)}
        </tr>)}</tbody>
      </table></div>
    </details>)}
    <p className="text-xs text-fg-muted">P50 and P95 use nearest ranks across timed results only. Delays can include approvals or idle time. An absent duration is never counted as zero.</p>
  </section>;
}
