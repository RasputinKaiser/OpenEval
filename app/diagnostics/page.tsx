"use client";
import LayoutAudit from "./LayoutAudit";
import IndexPanel from "@/components/IndexPanel";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import {fmtBytes,fmtNumFull} from "@/lib/format";

type Stats = { active:boolean; generated:number; roots:number; failures:number; dirty:boolean;
  budget:{memory:boolean;busy:boolean;lowDisk:boolean;autoMs:number};
  compiled:boolean; directoryHits:number; directoryReads:number; fallback:boolean; restamped:number; reused:number; changed:number; rebuilt:number; restoredSources:number; diskHits:number; recalculated:number;
  sampled:number; metadataChanges:number; batches:number; scans:number; reads:number; scanMs:number; heap:number; restored:number; written:number; errors:number };
type Storage = {at:number; databaseBytes:number; capacity:{availableBytes:number;low:boolean}|null;
  archive:{measured:number;privateBytes:number;measuredLogical:number}|null};

export default function Diagnostics() {
  const [history,setHistory]=useState<{at:string;initial:number;refresh:number;page:number;sort:number;sessions:number;collection?:number;reconcile?:number;rss?:number;indexBytes?:number;search?:number;repeat?:number;spans?:number;coldCollection?:number;coldTelemetry?:number;coldSearch?:number}[]>([]);
  useEffect(()=>{
    fetch("/api/diagnostics?history=1").then(r=>r.json()).then(rows=>{if(Array.isArray(rows)) setHistory(rows.reverse());}).catch(()=>{});
  },[]);
  const [stats,setStats]=useState<Stats>();
  const [storage,setStorage]=useState<Storage>();
  const [previous,setPrevious]=useState<{bytes:number;at:number}>();
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  const [offline,setOffline]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    async function read() {
      if (document.hidden) return;
      try {
        const response=await fetch("/api/telemetry?status=diagnostics",{signal:controller.signal});
        if (!response.ok) throw Error();
        setStats(await response.json());
        setOffline(false);
      } catch { if (!controller.signal.aborted) setOffline(true); }
    }
    void read();
    const timer=setInterval(read,5000);
    document.addEventListener("visibilitychange",read);
    return ()=>{controller.abort(); clearInterval(timer); document.removeEventListener("visibilitychange",read);};
  },[]);
  async function measure() {
    setBusy(true); setFailed(false);
    try {
      const response=await fetch("/api/diagnostics");
      if (!response.ok) throw Error();
      const sample:Storage=await response.json();
      setStorage(sample);
      try {
        const key="openeval.db.sample.v1";
        setPrevious(JSON.parse(localStorage.getItem(key) || "null"));
        localStorage.setItem(key,JSON.stringify({at:sample.at,bytes:sample.databaseBytes}));
      } catch { /* Private browsing may disable persistence. */ }
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  const archive=storage?.archive;
  const delta=storage && previous ? storage.databaseBytes-previous.bytes : null;
  return <main className="max-w-4xl mx-auto p-4 md:p-6 space-y-6">
    <PageHeader icon={Activity} title="Diagnostics" subtitle="Local telemetry performance and storage" />
    <LayoutAudit/>
    <IndexPanel/>
    <section className="card p-5 space-y-3">
      <h2 className="font-semibold">Telemetry worker</h2>
      <p role="status" className="text-sm text-fg-muted">{offline ? "Status unavailable. Retrying…" : !stats ? "Checking worker…" :
        !stats.active ? "Idle · last sample retained until server restart" : stats.dirty ? "Changes pending" : stats.failures || !stats.roots ? "Periodic reconciliation" : "Watching source folders"}</p>
      {stats?.generated ? <dl className="text-sm divide-y divide-bd-subtle">{[
        ["Last scan",stats.scanMs+" ms · "+new Date(stats.generated).toLocaleTimeString()],
        ["Snapshot reuse",fmtNumFull(Math.max(0,stats.reads-stats.scans))+" of "+fmtNumFull(stats.reads)+" requests"],
        ["Worker heap at last request",fmtBytes(stats.heap)],
        ["Folders watched at last sample",stats.roots+" · "+stats.failures+" failed"],
        ["Metadata fallback",stats.sampled+" paths · "+stats.metadataChanges+" changes"],
        ["Worker runtime", stats.compiled ? "Compiled" : "TypeScript"],
        ["Directory inventory", stats.directoryHits+" reused · "+stats.directoryReads+" read"],
        ["File journal",stats.fallback ? "Full scan fallback" : stats.reused+" reused · "+stats.changed+" changed · "+stats.rebuilt+" sources rebuilt · "+stats.restamped+" updated during discovery"],
        ["Restored sources at last scan",fmtNumFull(stats.restoredSources)],
        ["Aggregate groups since startup",stats.diskHits+" restored · "+stats.recalculated+" calculated"],
        ["Automatic refresh interval",stats.budget.autoMs/1000+" s"+(stats.budget.busy ? " · High load":"")+(stats.budget.memory ? " · Low free memory":"")+(stats.budget.lowDisk ? " · Low disk":"")],
        ["Change batches",fmtNumFull(stats.batches)],
        ["Parser checkpoints",stats.restored+" resumed · "+stats.written+" written · "+stats.errors+" errors"],
      ].map(([label,value])=><div key={label} className="py-3 flex justify-between flex-wrap gap-2"><dt className="text-fg-muted">{label}</dt><dd className="tabular-nums">{value}</dd></div>)}</dl> :
      <p className="text-sm">Open Telemetry to collect a sample.</p>}
      <Link className="inline-flex items-center min-h-11 text-accent-soft" href="/telemetry">Open Telemetry →</Link>
    </section>
    <section className="card p-5 space-y-3 text-sm">
      <h2 className="font-semibold text-base">Local benchmark history</h2>
      <p className="text-fg-muted">Run <code>npm run bench:history -- 3000 --cold</code> with your local server port. First reads may use a saved view. Reconciliation measures fresh Collection work. The cold columns use a fresh process with your existing indexes and bypass saved search answers. Other timings include HTTP.</p>
      {!!history.length && <div className="overflow-x-auto"><table className="w-full tabular-nums text-right whitespace-nowrap">
        <caption className="sr-only">Last 20 local benchmarks in milliseconds</caption>
        <thead><tr>{["Measured","Sessions","Collection","Reconcile","Telemetry","Refresh","Page","Sort","Search","Repeat","Cold collection","Cold telemetry","Cold search","Spans","Server RAM","Index size"].map(label=><th key={label} className="px-2 py-2 font-medium">{label}</th>)}</tr></thead>
        <tbody>{history.map(row=><tr key={row.at} className="border-t border-bd-subtle"><td className="p-2">{new Date(row.at).toLocaleString()}</td><td>{fmtNumFull(row.sessions)}</td>{[row.collection,row.reconcile,row.initial,row.refresh,row.page,row.sort,row.search,row.repeat,row.coldCollection,row.coldTelemetry,row.coldSearch].map((v,i)=><td key={i} className="px-2">{v==null?"—":v+" ms"}</td>)}<td>{row.spans==null?"—":fmtNumFull(row.spans)}</td><td>{row.rss==null?"—":fmtBytes(row.rss)}</td><td>{row.indexBytes==null?"—":fmtBytes(row.indexBytes)}</td></tr>)}</tbody>
      </table></div>}
    </section>
    <section className="card p-5 space-y-3 text-sm">
      <h2 className="font-semibold text-base">Storage and archive clones</h2>
      <p className="text-fg-muted">Measure local databases and private archive allocation. Shared clone blocks can make file sizes overstate disk use. This check reads metadata only.</p>
      <button type="button" disabled={busy} className="min-h-11 border border-bd rounded-md px-4 hover:bg-bg-elev" onClick={measure}>{busy ? "Measuring…" : "Measure storage"}</button>
      {failed && <p role="alert" className="text-err">Measurement failed. Retry when the data folder is available.</p>}
      {storage && <div aria-live="polite" className="tabular-nums space-y-2">
        <p>{storage.capacity ? fmtBytes(storage.capacity.availableBytes)+" available"+(storage.capacity.low ? " · Low space" : "") : "Available space unknown"}</p>
        <p>Databases including journals · {fmtBytes(storage.databaseBytes)} {delta!==null && previous && <span className="text-fg-muted">({delta<0?"−":"+"}{fmtBytes(Math.abs(delta))} since {new Date(previous.at).toLocaleString()})</span>}</p>
        {archive?.measured ? <><p>Archive · {fmtNumFull(archive.measured)} measured files · {fmtBytes(archive.measuredLogical)} logical · {fmtBytes(archive.privateBytes)} private</p>
          <p className="text-fg-muted">Private bytes exclude shared blocks. Snapshots and filesystem overhead can affect actual recovery. Keep the archive for historical evidence.</p></> :
          <p>Private allocation unavailable. Requires a supported macOS volume and Python 3.</p>}
      </div>}
    </section>
  </main>;
}
