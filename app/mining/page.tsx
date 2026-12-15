import Lab from "./Lab";
import Fingerprints from "./Fingerprints";
import Repeats from "./Repeats";
import Gaps from "./Gaps";
import Operations from "./Operations";
import Link from "next/link";
import {runMining} from "@/lib/mining/worker";
import {evidenceHref, type miningReport} from "@/lib/mining/report";
import {fmtBytes,fmtNumFull as num} from "@/lib/format";
import Forensics from "./Forensics";
import Harness from "./Harness";

export const dynamic="force-dynamic";
const action="inline-flex min-h-11 items-center px-3 rounded-md border border-bd hover:bg-bg-elev focus-visible:outline-2";
const link="text-accent-soft underline underline-offset-4";
const tabs=[["errors","Tool outcomes"],["lab","Query lab"],["repetition","Repeated calls"],["models","Model fingerprints"],["patterns","Workflow patterns"],["operations","Tool equivalence"],["quality","Harness quality"],["gaps","Inspect gaps"]];
const modes=[["failures","Error flags"],["again","Flagged again"],["clear","Next result unflagged"],["repeat","Matching arguments"],["missing","No follow-up"],["slow","Longest calls"],["large","Largest previews"],["reverse","Result before call"]];
type Report=ReturnType<typeof miningReport>;

export default async function Mining({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const input=await searchParams;
  const params:Record<string,string>={};
  for(const k of ["source","tool","family","page","mode","view","reverseName","legacy","first","second","third","span","minCalls","minErrors","minCompactions","from","to"]) {
    const value=input[k];
    if(typeof value==="string" && value.length<=128) params[k]=value;
  }
  const legacy=params.legacy==="1" || params.source==="ncode";
  const toggle=new URLSearchParams(params);
  if(legacy){toggle.delete("legacy");if(params.source==="ncode") toggle.delete("source");} else toggle.set("legacy","1");
  const result=await runMining(params).catch(()=>undefined);
  return <main className="mx-auto max-w-7xl p-4 md:p-7 space-y-5 text-sm">
    <header className="flex justify-between gap-3 flex-wrap items-center">
      <div><h1 className="text-2xl font-semibold tracking-tight">Transcript mining</h1>
      <p className="mt-1 text-fg-muted">Explore tool outcomes, repeated attempts and recording differences across harnesses.</p></div>
      <a className={action} href={"/mining?"+toggle}>{legacy?"Hide legacy":"Include legacy"}</a>
      <Link className={action} href="/atlas#connections">Connections</Link>
      <Link className={action} href="/search">Search history →</Link>
    </header>
    <nav className="flex gap-2 flex-wrap border-b border-bd-subtle" aria-label="Mining views">{tabs.map(([id,name])=>
      <Link key={id} prefetch={false} className={"inline-flex min-h-11 items-center px-2 border-b-2 "+(result?.kind===id?"text-accent-soft border-accent":"border-transparent text-fg-muted hover:text-fg")}
        aria-current={result?.kind===id?"page":undefined}
        href={"/mining?"+new URLSearchParams({view:id,...(legacy?{legacy:"1"}:{}),...(params.source && id!=="quality" && id!=="operations"?{source:params.source}:{})})}>{name}</Link>)}</nav>
    <details className="text-xs leading-6 text-fg-muted" open={!result}>
      <summary className="cursor-pointer text-fg">Index coverage and refresh</summary>
      <p>Run <code>npm run mine:history</code> locally after refreshing Telemetry. The default JSONL pass reads up to 512 MiB of changed files, up to 64 MiB per file. Use <code>npm run mine:history -- 5000 1400</code> for larger files. Repeat to extend coverage. Run <code>npm run mine:ledgers</code> for visible Hermes and OpenCode sessions. This also refreshes bounded excerpts in the local search cache.</p>
      <p>The local index keeps event measurements, tool names, timestamps and source references. Atlas separately caches encrypted, redacted prompt and assistant excerpts. Vectors, cue labels and metadata remain readable locally. Results reflect the last indexed revisions. Older tracks can remain after a file moves or disappears. Evidence links check the source before opening.</p>
    </details>
    {result===undefined ? <p role="alert">The local index is busy or unreadable. Retry after the current scan.</p> :
      result===null ? <p>No local index yet. Run the command above to begin.</p> :
      result.kind==="lab" ? <Lab legacy={legacy} report={result.report}/> :
      result.kind==="models" ? <Fingerprints legacy={legacy} report={result.report}/> :
      result.kind==="repetition" ? <Repeats report={result.report}/> :
      result.kind==="operations" ? <Operations report={result.report}/> :
      result.kind==="quality" ? <Harness report={result.report}/> :
      result.kind==="patterns" || result.kind==="gaps" ? <>
        <nav aria-label="Workflow sources" className="flex gap-2 flex-wrap">
          <a className={action} href={"/mining?view="+result.kind+(legacy?"&legacy=1":"")}>All sources</a>
          {result.sources.map(source=><a key={source} className={action+(source===result.source?" text-accent-soft bg-bg-elev":"")} href={"/mining?"+new URLSearchParams({view:result.kind,source,...(legacy?{legacy:"1"}:{})})}>{source}</a>)}
        </nav>
        {result.kind==="gaps" ? <Gaps report={result.report}/> : <Forensics report={result.report}/>}
      </> : <Outcomes legacy={legacy} r={result.report}/>}
  </main>;
}

function Outcomes({r,legacy}:{r:Report;legacy:boolean}) {
  const {summary:s,counts:c}=r;
  const url=(mode:string,page=1)=>"/mining?"+new URLSearchParams({...(legacy?{legacy:"1"}:{}),source:r.source,tool:r.tool,family:r.family,mode,reverseName:mode==="reverse"?r.reverseName:"",page:String(page)});
  const ranked=["slow","large"].includes(r.mode);
  return <>
    <form className="flex items-end gap-3 flex-wrap">
      {legacy && <input type="hidden" name="legacy" value="1"/>}
      <label className="grid grid-cols-[minmax(0,1fr)] gap-1 min-w-0 max-w-full">Harness<select name="source" defaultValue={r.source} className={action+" bg-bg min-w-0 max-w-full w-full"}>
        <option value="">All indexed</option>{r.sources.map(x=><option key={x.source} value={x.source}>{x.source} · {num(x.n)}</option>)}
      </select></label>
      <label className="grid grid-cols-[minmax(0,1fr)] gap-1 min-w-0 max-w-full">Tool<select name="tool" defaultValue={r.tool} className={action+" bg-bg min-w-0 max-w-full w-full"}>
        <option value="">All tools</option>{r.tools.map(x=><option value={x.tool} key={x.tool}>{x.tool} · {num(x.results)}</option>)}
      </select></label>
      <label className="grid grid-cols-[minmax(0,1fr)] gap-1 min-w-0 max-w-full">Error family<select name="family" defaultValue={r.family} className={action+" bg-bg min-w-0 max-w-full w-full"}>
        <option value="">All flags</option>{r.families.map(f=><option key={f.family} value={f.family}>{f.family} · {num(f.failures)}</option>)}
      </select></label>
      <button className={action}>Apply filters</button><a href="/mining" className={action}>Reset</a>
    </form>
    <p className="text-xs text-fg-muted">{num(r.tracks.n)} indexed sessions · {fmtBytes(r.tracks.bytes ?? 0)} JSONL and projected ledger bytes · {num(r.tracks.inherited ?? 0)} inherited events excluded
      {r.scan && <> · Latest JSONL pass {new Date(r.scan.at).toISOString().slice(0,16).replace("T"," ")} UTC · {num(r.scan.files)} files · {num(r.scan.failed)} failed · {num(r.scan.deferred+r.scan.oversize+r.scan.unresolved)} deferred or unresolved {r.scan.lowSpace && "· stopped for low disk space"}</>}</p>
    {r.ledger && <p className="text-xs text-fg-muted">Latest SQLite pass · {num(r.ledger.ledgers)} ledgers · {num(r.ledger.unavailable)} empty or unreadable · {num(r.ledger.ambiguous)} ambiguous · {num(r.ledger.failed)} failed</p>}
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] border-y border-bd gap-5 py-5 tabular-nums [overflow-wrap:anywhere]">
      {([["Tool results",s.results,num(s.sessions)+" sessions with results"],["Recorded errors",s.recorded,"Explicit provider status"],["Other error flags",s.failures-s.recorded,"Inferred or unspecified"],["Timed results",s.timed,"Paired with measured duration"]] as const).map(([label,value,note])=>
        <div key={label}><dt className="text-fg-muted">{label}</dt><dd className="text-2xl font-semibold my-1">{num(value)}</dd><dd className="text-xs text-fg-muted">{note}</dd></div>)}
    </dl>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))] gap-6 [overflow-wrap:anywhere]">
      <section><h2 className="font-semibold mb-2">Error families · {num(s.failures)} flags</h2>
        {r.families.map(f=><a key={f.family} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 gap-y-1 py-2 hover:text-accent-soft" href={"/mining?"+new URLSearchParams({...(legacy?{legacy:"1"}:{}),source:r.source,tool:r.tool,family:f.family})}>
          <span>{f.family}</span>
          <span className="text-right tabular-nums">{num(f.failures)}</span>
          <span aria-hidden="true" className="col-span-full h-1.5 rounded-full bg-bg-elev">
            <span className="block h-full rounded-full bg-warn" style={{width:(100*f.failures/s.failures)+"%"}}/>
          </span>
        </a>)}
        <p className="text-xs mt-2 text-fg-muted">Labels use patterns in bounded previews. Unrecognized errors stay in Other. Select a family to inspect the sequence.</p>
      </section>
      <section><h2 className="font-semibold mb-2">After an error · {r.family||"All families"}</h2>
        <p className="text-fg-muted leading-6">Of {num(c.n)} flags, {num(c.followed)} had a later result from the same tool. {num(c.repeats)} also matched the earlier argument preview.</p>
        {([["clear","Next result unflagged",c.followed-c.failedAgain],["again","Flagged again",c.failedAgain],["missing","No qualifying follow-up",c.n-c.followed]] as const).map(([key,label,n])=>
          <a key={key} href={url(key)} className="flex justify-between gap-3 min-h-11 items-center border-b border-bd-subtle hover:text-accent-soft"><span>{label}</span><span className="tabular-nums">{num(n)} →</span></a>)}
        <p className="mt-3 text-xs leading-5 text-fg-muted">The later call must begin after the error and return within 50 turns under the same prompt boundary. Matching previews suggest a retry. An unflagged result does not establish recovery or task completion.</p>
      </section>
    </div>
    <section id="evidence" className="space-y-3">
      <h2 className="font-semibold">Evidence · {num(r.n)} results</h2>
      <nav aria-label="Evidence filters" className="flex flex-wrap gap-2">{modes.map(([key,label])=><a key={key} href={url(key)+"#evidence"} aria-current={r.mode===key?"page":undefined} className={action+(r.mode===key?" text-accent-soft bg-bg-elev border-accent":"")}>{label}</a>)}</nav>
      {r.mode==="reverse" && <p className="text-xs text-fg-muted">Reverse links use the harness filter and include all outcomes. {r.reverseName && <>Later tool · {r.reverseName} · <a className={link} href={"/mining?"+new URLSearchParams({...(legacy?{legacy:"1"}:{}),source:r.source,mode:"reverse"})}>All reverse links</a></>}</p>}
      {ranked && <p className="text-xs text-fg-muted">Ranks all results for the selected tool and source, regardless of error family. Preview bytes are a lower bound on output size.</p>}
      {!r.n && <p>No matching events in the indexed selection.</p>}
      {r.rows.map(row=><article key={JSON.stringify([row.source,row.session,row.turn])} className="flex flex-wrap gap-4 justify-between items-center border-t border-bd-subtle py-3">
        <div className="min-w-0 [overflow-wrap:anywhere]"><h3 className="font-medium">{row.tool} · {row.family || "No flag"} <span className="text-xs text-fg-muted">{row.origin}</span></h3>
          <p className="text-xs text-fg-muted mt-1">{row.source} · {row.at!=null && Number.isFinite(new Date(row.at).valueOf()) ? new Date(row.at).toISOString() : "Time unknown"} · {row.duration==null?"Duration unknown":num(row.duration)+" ms"} · {fmtBytes(row.bytes)} preview</p></div>
        <div className="flex gap-4 flex-wrap">{row.prompt && <a className={link} href={evidenceHref(row,row.prompt)}>Prompt</a>}
          {row.later && <a className={link} href={evidenceHref(row,row.later)}>Later {row.name} call #{num(row.later)}</a>}
          {row.callTurn && <a className={link} href={evidenceHref(row,row.callTurn)}>Call</a>}
          <a className={link} href={evidenceHref(row,row.turn)}>Result #{num(row.turn)}</a>
          {row.following && <a className={link} href={evidenceHref(row,row.following)}>{row.again?"Flagged again":"Next unflagged"} →</a>}</div>
      </article>)}
      <nav aria-label="Evidence pages" className="flex gap-4 items-center justify-center">{r.page>1 && <a href={url(r.mode,r.page-1)+"#evidence"} className={action}>Previous</a>}
        {r.n>0 && <span>{num(r.page)} / {num(Math.ceil(r.n/30))}</span>}{r.page*30<r.n && <a href={url(r.mode,r.page+1)+"#evidence"} className={action}>Next</a>}</nav>
    </section>
  </>;
}
