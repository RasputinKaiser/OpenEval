import type {inspectGaps} from "@/lib/mining/anomalies";
import {evidenceHref} from "@/lib/mining/report";
import {fmtNumFull as n} from "@/lib/format";
export default function Gaps({report}:{report:ReturnType<typeof inspectGaps>}) {
  return <div className="grid lg:grid-cols-2 gap-6">
    {!!report.reversed.length && <section className="lg:col-span-2">
      <h2 className="font-semibold">Result before call · {n(report.reversed.reduce((total,r)=>total+r.n,0))} reverse links</h2>
      <p className="my-2 text-xs leading-5 text-fg-muted">One result and one later call shared a unique ID within the indexed session. Source order is preserved. These links provide tool names without implying a duration, retry or execution order.</p>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6">{report.reversed.map(r=><div key={r.source+r.name} className="border-t border-bd-subtle py-2 [overflow-wrap:anywhere]">
        <a className="text-accent-soft underline" href={"/mining?"+new URLSearchParams({source:r.source,mode:"reverse",reverseName:r.name})}>{r.source} · {r.name} →</a>
        <p className="tabular-nums">{n(r.n)} links in {n(r.sessions)} sessions · {n(r.nearby)} within two turns</p></div>)}</div>
    </section>}
    {!!report.hints.length && <section className="lg:col-span-2">
      <h2 className="font-semibold">Operation hints for unpaired results</h2>
      <p className="my-2 text-xs leading-5 text-fg-muted">Some harnesses preserve structured result fields without an identifiable call. These field-based hints never supply a call link, duration or measured tool identity.</p>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6">{report.hints.map(r=><div key={r.source+String(r.hint)} className="border-t border-bd-subtle flex gap-2 justify-between py-2"><span>{r.source} · {r.hint || "Unknown"}</span><span className="tabular-nums">{n(r.n)} in {n(r.sessions)} sessions</span></div>)}</div>
    </section>}
    <section><h2 className="font-semibold">Clock reversals</h2>
      <p className="text-xs leading-5 text-fg-muted my-2">Largest backward timestamp step per session, up to 20 sessions. Imported history and interleaved events can cause this. Compare both turns before interpreting elapsed time.</p>
      {!report.backwards.length && <p>No backward steps found.</p>}
      {report.backwards.map(row=><div key={row.source+row.session} className="flex flex-wrap gap-2 items-center justify-between border-t border-bd-subtle py-3">
        <div>{row.source} · {row.priorKind} → {row.kind}<div className="text-xs text-warn tabular-nums">−{n(row.gap)} ms</div></div>
        <div className="flex gap-4 text-accent-soft underline"><a href={evidenceHref(row,row.turn-1)}>Before #{n(row.turn-1)}</a><a href={evidenceHref(row,row.turn)}>After #{n(row.turn)}</a></div>
      </div>)}
    </section>
    <section><h2 className="font-semibold">Results without a preceding match</h2>
      <p className="text-xs leading-5 text-fg-muted my-2">Up to 20 examples from sessions with the most unpaired results. IDs can be absent, reused or outside the parser’s pending-call window. No duration is inferred.</p>
      {!report.missing.length && <p>No unmatched results found.</p>}
      {report.missing.map(row=><div key={JSON.stringify([row.source,row.session,row.turn])} className="flex flex-wrap gap-2 items-center justify-between border-t border-bd-subtle py-3">
        <div className="[overflow-wrap:anywhere]">{row.source} · {row.tool}{row.later ? " · later "+row.name : row.hint && " · possible "+row.hint}<div className="text-xs text-fg-muted">{n(row.frequency)} unpaired in session</div></div>
        <a className="text-accent-soft underline" href={evidenceHref(row,row.turn)}>Inspect #{n(row.turn)}</a>{row.later && <a className="text-accent-soft underline" href={evidenceHref(row,row.later)}>Later call #{n(row.later)}</a>}
      </div>)}
    </section>
  </div>;
}
