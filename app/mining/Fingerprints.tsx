import ModelComparison from "./ModelComparison";
import type { fingerprints } from "@/lib/mining/fingerprints";
import { evidenceHref } from "@/lib/mining/report";
import { fmtNumFull as num } from "@/lib/format";

const action="min-h-11 rounded-md border border-bd bg-bg px-3";
const percent=(n:number,d:number)=>d ? (100*n/d).toFixed(1)+"%" : "—";
export default function Fingerprints({report:r,legacy=false}:{legacy?:boolean;report:ReturnType<typeof fingerprints>}) {
  return <section className="space-y-4">
    <div>
      <h2 className="text-lg font-semibold">Model behavior by harness</h2>
      <p className="mt-1 text-fg-muted">Compare sessions within a harness. Workload, tool mix, recording rules and session length can all change these rates. A session label cannot identify the model behind every turn.</p>
    </div>
    <form className="flex flex-wrap items-end gap-3">
      {legacy && <input type="hidden" name="legacy" value="1"/>}<input type="hidden" name="view" value="models"/>
      <label className="grid gap-1">Harness<select name="source" defaultValue={r.source} className={action}>
        <option value="">All sources</option>{r.sources.map(s=><option key={s} value={s}>{s}</option>)}
      </select></label>
      <label className="grid gap-1">From (UTC)<input className={action} type="date" name="from" defaultValue={r.from}/></label>
      <label className="grid gap-1">Through (UTC)<input className={action} type="date" name="to" defaultValue={r.to}/></label>
      <button className={action}>Apply filters</button><a className="py-3 text-accent-soft" href="/mining?view=models">Reset</a>
    </form>
    {r.warnings.map(w=><p key={w} role="alert" className="text-warn">{w}</p>)}
    <p><strong>{num(r.matched)} of {num(r.total)} sessions</strong> with events in scope have a usable model label. {num(r.total-r.matched)} excluded for missing, stale, conflicting or mixed evidence. Date filters exclude undated events and can split sessions.</p>
    {r.groups.length>1 && <ModelComparison key={JSON.stringify([r.source,r.from,r.to,legacy])} groups={r.groups}/>}
    {r.groups.length>0 && <div className="overflow-x-auto">
      <table className="w-full text-left tabular-nums text-sm">
        <caption className="sr-only">Session model groups and tool activity with a sample event from each group</caption>
        <thead className="text-xs text-fg-muted"><tr>{["Harness / model","Sessions","Results","Flagged","Repeat calls","Mean duration","Prompts","Compactions","Evidence"].map(h=><th key={h} scope="col" className="px-2 py-3">{h}</th>)}</tr></thead>
        <tbody>{r.groups.map(g=><tr className="border-t border-bd-subtle align-top" key={JSON.stringify([g.source,g.model,g.provenance])}>
          <th scope="row" className="p-2 font-medium min-w-44 max-w-80 [overflow-wrap:anywhere]">{g.model}
            <span className="block text-xs font-normal text-fg-muted">{g.source} · {g.provenance}</span></th>
          <td className="p-2">{num(g.sessions)}</td><td className="p-2">{num(g.results)}</td>
          <td className="p-2">{percent(g.failures,g.results)}<span className="block text-xs text-fg-muted whitespace-nowrap">{num(g.recorded)} recorded / {num(g.failures)} flags</span></td>
          <td className="p-2">{percent(g.repeats,g.calls)}<span className="block text-xs text-fg-muted whitespace-nowrap">{num(g.repeats)} of {num(g.calls)}</span></td>
          <td className="p-2 whitespace-nowrap">{g.timed ? num(Math.round(g.ms/g.timed))+" ms" : "—"}<span className="block text-xs text-fg-muted">{num(g.timed)} timed</span></td>
          <td className="p-2">{num(g.prompts)}</td><td className="p-2">{num(g.compactions)}</td>
          <td className="p-2"><a href={evidenceHref(g.evidence,g.evidence.turn)} className="whitespace-nowrap text-accent-soft underline">{g.evidence.failures ? "Flag" : "Turn"} {num(g.evidence.turn)}</a></td>
        </tr>)}</tbody>
      </table>
    </div>}
    <div className="space-y-2 text-xs leading-5 text-fg-muted">
      <p>Measured and inferred labels come from current parser summaries matched to the indexed file revision and session ID. OpenCode requires a single assistant model in a matching projection. Ledger labels require a unique visible Hermes session and one matching usage model in a ledger unchanged by modification time since indexing.</p>
      <p>Flags include recorded and inferred or unspecified errors. Repeat calls match a failed tool’s argument preview under the same prompt within 50 turns. Durations average timed results only. Prompt and compaction counts reflect recorded events. A dash means no denominator.</p>
      <p>Evidence opens one indexed turn per group, prioritizing flags. A repeat can refer to an earlier failure outside the selected dates.</p>
    </div>
  </section>;
}
