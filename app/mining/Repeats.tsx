import type {repetition} from "@/lib/mining/repetition";
import {evidenceHref} from "@/lib/mining/report";
import {fmtBytes,fmtNumFull as num} from "@/lib/format";

export default function Repeats({report:{coverage,groups,rows}}:{report:ReturnType<typeof repetition>}) {
  return <section className="space-y-4">
    <h2 className="text-xl font-semibold">Repeated calls within a prompt</h2>
    <p className="max-w-prose leading-6">The same tool received an identical nonempty argument preview. Repeated checks can be useful. Matching previews may omit differences in the full text. Sizes count repeated argument previews only.</p>
    <p>{num(coverage.covered)} of {num(coverage.total)} indexed sessions checked. Each prompt retains up to 4,096 distinct inputs and 8,192 paired result previews for comparison.</p>
    <div className="overflow-auto"><table className="w-full text-right tabular-nums"><thead><tr><th className="text-left">Tool</th><th>Repeats</th><th>Matching results / comparable</th><th>Repeated input</th></tr></thead>
    <tbody>{groups.map(g=><tr className="border-t border-bd" key={g.tool}><td className="text-left py-2">{g.tool}</td><td>{num(g.calls)}</td><td>{g.compared?num(g.identical)+" / "+num(g.compared):"—"}</td><td>{fmtBytes(g.bytes)}</td></tr>)}</tbody></table></div>
    <h3 className="font-semibold">Largest repeated previews · up to 40 pairs</h3>
    {!rows.length && <p>No matching pairs in the checked sessions.</p>}
    {rows.map(r=><div key={JSON.stringify([r.source,r.session,r.turn])} className="flex flex-wrap gap-3 py-2 border-t border-bd">
      <strong>{r.tool}</strong>{r.source} · {fmtBytes(r.bytes)} · {r.same===null?"Results unavailable":r.same?"Matching results":"Different results"}
      {[r.prior,r.turn].map(n=><a key={n} className="text-accent-soft underline" href={evidenceHref(r,n)}>Turn {n}</a>)}
    </div>)}
  </section>;
}
