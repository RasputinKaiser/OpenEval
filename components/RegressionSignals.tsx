import type {ComparisonRow} from "@/lib/comparison";
import {regressionSignals} from "@/lib/regression-signals";

export default function RegressionSignals({rows,inspect}:{rows:ComparisonRow[];inspect:(value:string)=>void}) {
  const s=regressionSignals(rows);
  if (!s.matched) return null;
  return <details className="mb-4 border-y border-bd-subtle text-sm">
    <summary className="py-3 cursor-pointer">Resource regressions · {s.matched} matched samples · {s.mixed.length} cases with mixed outcomes</summary>
    <p className="text-xs text-fg-muted">B compared with A across this selection. Each measure counts pairs with evidence on both sides. Costs require the same measurement basis.</p>
    <dl className="grid gap-4 py-4 md:grid-cols-3">{([["Longer duration",s.slower,s.timed],["Higher cost",s.higher,s.priced],["More turns",s.moreTurns,s.counted]] as const).map(([label,n,total])=>
      <div key={label}><dt className="text-xs text-fg-muted">{label}</dt><dd className="tabular-nums">{total ? n+" of "+total : "Unavailable"}</dd>
        {!!total && <progress aria-label={label} className="h-1.5 w-full accent-current" value={n} max={total}/>}</div>)}</dl>
    {!!s.mixed.length && <p className="pb-3">Passed and failed within a run {s.mixed.map(id=><button className="text-accent-soft px-2 min-h-11 break-all" key={id} onClick={()=>inspect(id)}>{id}</button>)}</p>}
  </details>;
}
