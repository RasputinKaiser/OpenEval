import Link from "next/link";
import type { HarnessReport } from "@/lib/mining/harness";
import { fmtInt } from "@/lib/format";

type Counts = NonNullable<HarnessReport[number]["counts"]>;
type Row = [string,(c:Counts)=>string];
const date = (ms:number|null)=>ms==null || !Number.isFinite(new Date(ms).valueOf()) ? "—" : new Date(ms).toISOString().slice(0,10);
function rate(n:number,total:number) {
  if (!total) return "—";
  const value=n/total*100;
  const pct = n>0 && value<0.05 ? "<0.1" : n<total && value>99.95 ? ">99.9" : value.toFixed(1);
  return fmtInt(n)+" / "+fmtInt(total)+" · "+pct+"%";
}
const blocks: [string,Row[]][] = [
  ["Indexed sessions",[
    ["Event dates · UTC",c=>date(c.first)+" – "+date(c.last)],
    ["Sessions / events",c=>fmtInt(c.tracks)+" / "+fmtInt(c.events)],
    ["Empty sessions",c=>fmtInt(c.empty)],
    ["Inherited turns excluded",c=>fmtInt(c.inherited)],
  ]],
  ["Tool pairing",[
    ["Calls with a result",c=>rate(c.paired,c.call)],
    ["Results with a call",c=>rate(c.paired,c.result)],
    ["Without forward pairing · calls / results",c=>fmtInt(c.unmatchedCalls)+" / "+fmtInt(c.unmatchedResults)],
    ["Pairs with duration",c=>rate(c.timed,c.paired)],
  ]],
  ["Result status and error flags",[
    ["Recorded status",c=>rate(c.recorded,c.result)],
    ["Inferred status",c=>rate(c.inferred,c.result)],
    ["Unknown status",c=>rate(c.unknown,c.result)],
    ["Flags among recorded",c=>rate(c.recordedFlags,c.recorded)],
    ["Flags among inferred",c=>rate(c.inferredFlags,c.inferred)],
    ["Flags among unknown",c=>rate(c.unknownFlags,c.unknown)],
  ]],
  ["Timestamp coverage and order",[
    ["Dated events",c=>rate(c.dated,c.events)],
    ["Dated semantic turns",c=>rate(c.semanticDated,c.semantic)],
    ["Adjacent turns with both times",c=>rate(c.comparable,c.adjacent)],
    ["Backward steps",c=>rate(c.backwards,c.comparable)],
    ["Forward gaps ≥ 1 hour",c=>rate(c.longGaps,c.comparable)],
  ]],
  ["Role mix · share of semantic turns",[
    ["User",c=>rate(c.user,c.semantic)],
    ["Assistant",c=>rate(c.assistant,c.semantic)],
    ["Reasoning",c=>rate(c.reasoning,c.semantic)],
    ["Tool calls",c=>rate(c.call,c.semantic)],
    ["Tool results",c=>rate(c.result,c.semantic)],
    ["Compactions",c=>rate(c.compaction,c.semantic)],
    ["Metadata / other excluded",c=>fmtInt(c.meta)+" / "+fmtInt(c.other)],
  ]],
];

export default function Harness({report}:{report:HarnessReport}) {
  const visible=report.filter(r=>r.counts);
  const absent=report.filter(r=>!r.counts).map(r=>r.source);
  const inferredOnly=visible.filter(r=>r.counts!.inferred>0 && r.counts!.inferred===r.counts!.result).map(r=>r.source);
  return <section className="card min-w-0 p-4 my-4" aria-label="Harness coverage">
    <h2 className="font-medium">Harness coverage</h2>
    <p className="text-sm leading-6 text-fg-muted mt-1">All indexed sessions before detail filters. Compare evidence coverage across sources. Dates, workloads and logging conventions vary.</p>
    {!!absent.length && <p className="text-sm text-fg-muted mt-2 [overflow-wrap:anywhere]">No indexed sessions for {absent.join(", ")}.</p>}
    {!!inferredOnly.length && <p className="text-sm mt-2 [overflow-wrap:anywhere]">Every result status for <strong>{inferredOnly.join(", ")}</strong> was inferred. Error flags here depend on parser heuristics.</p>}
    {!!visible.length && <details className="mt-3">
      <summary className="cursor-pointer text-accent-soft text-sm py-2">Compare {fmtInt(visible.length)} indexed sources</summary>
      <p className="text-xs text-fg-muted leading-5 mb-3">Cells show counts and denominators where available. A dash means there is no denominator. Pairing counts require the call to come first. Inspect gaps shows reverse links separately. Timing compares consecutive turn numbers within one session, including metadata. A time gap alone cannot establish idle time. Role counts reflect emitted events and can vary with how messages are split.</p>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Harness comparison table">
        <table className="w-full text-xs text-right tabular-nums whitespace-nowrap">
          <thead><tr><th className="text-left py-2" scope="col">Measure</th>{visible.map(r=><th key={r.source} scope="col" className="px-3">
            <Link prefetch={false} className="text-accent-soft hover:underline" href={"/mining?"+new URLSearchParams({source:r.source})}>{r.source} →</Link>
          </th>)}</tr></thead>
          {blocks.map(([title,rows])=><tbody key={title}>
            <tr><th className="pt-4 pb-2 text-left font-semibold" scope="rowgroup" colSpan={visible.length+1}>{title}</th></tr>
            {rows.map(([name,render])=><tr key={name} className="border-t border-bd">
              <th scope="row" className="text-left text-fg-muted font-normal py-2 pr-3">{name}</th>
              {visible.map(r=><td className="px-3" key={r.source}>{render(r.counts!)}</td>)}
            </tr>)}
          </tbody>)}
        </table>
      </div>
    </details>}
  </section>;
}
