"use client";
import {Workspaces} from "./Workspaces";
import {identityColor,modelColor} from "@/lib/identity-color";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Activity, Download, RefreshCw, Search, X } from "lucide-react";
import clsx from "clsx";
import { fmtDateTime, fmtDuration, fmtInt, fmtNum, fmtUsd } from "@/lib/format";
import type { TelemetryReport } from "@/lib/collection/session-telemetry";
import { useFocusOnSlash } from "@/lib/use-focus-slash";
import {useReportRows} from "./ReportStage";
import PageHeader from "./PageHeader";
import styles from "./telemetry.module.css";

import {labels, type Metric,count,format,change,DailyChart,ComparisonSignal} from "./TelemetryCharts";
const metricKeys = Object.keys(labels) as (keyof typeof labels)[];
const orders = { recent: "Last active", cost: "Highest cost", tokens: "Most tokens", calls: "Most calls", errors: "Most errors", slow: "Slowest tool", duration: "Longest session" };
const scopes = { all: "All sessions", main: "Main sessions", child: "Child agents", available: "Current files", archived: "Archived" };
const groups = ["project", "model", "source", "tool"] as const;
const elapsed = (ms: number) => ms === 0 ? "0ms" : fmtDuration(ms);
function subscribeStart(listener: () => void) {
  window.addEventListener("openeval-start", listener);
  window.addEventListener("focus", listener);
  return () => {
    window.removeEventListener("openeval-start", listener);
    window.removeEventListener("focus", listener);
  };
}
function StartPreference() {
  const selected = useSyncExternalStore(subscribeStart,
    () => document.cookie.split(";").some(pair => pair.trim() === "openeval-start=telemetry"), () => false);
  return <button type="button" aria-pressed={selected} onClick={()=>{
    document.cookie = "openeval-start=telemetry; Path=/; SameSite=Lax; Max-Age=" + (selected ? 0 : 31536000);
    window.dispatchEvent(new Event("openeval-start"));
  }}>{selected ? "Restore default start page" : "Start on telemetry"}</button>;
}

export default function TelemetryClient({ initial }: { initial: TelemetryReport | null }) {
  const params = useSearchParams();
  const searchRef = useRef<HTMLInputElement>(null);
  useFocusOnSlash(searchRef);
  const [result, setResult] = useState<{ query: string; value: TelemetryReport } | null>(() => initial ? {query: params.toString(), value:initial} : null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);
  const basis = params.get("basis") === "active" ? "active" : "start";
  const sessionList = useRef<HTMLElement>(null);
  const [rowLimit,expandRows]=useReportRows(6);
  const pageChanged = useRef(false);
  const raw = params.get("metric") ?? "";
  const metric = Object.hasOwn(labels, raw) ? raw as Metric : "tokens";
  const days = params.get("days") || "30";
  const order = params.get("order") || "recent";
  const day = params.get("day");
  const query = params.toString();
  const durable=new URLSearchParams(query);
  for(const key of ["generation","snapshot","refresh","quick","export","status","page"])durable.delete(key);
  const workspaceUrl="/telemetry"+(durable.size?"?"+durable:"");
  const directLegacy = params.get("source")?.toLowerCase()==="ncode";
  const includeLegacy = directLegacy || params.get("legacy")==="1";
  // Preserve focus, scroll position and the last complete layout during reordering.
  const pending = !!result && result.query !== query;
  // Do not leave the previous source population visible when switching history.
  const data = (pending && error) || result?.value.legacyIncluded !== includeLegacy ? null : result?.value;
  const [density,setDensity]=useState("normal");
  useEffect(()=>{
    try {
      const v=localStorage.getItem("oe.telemetry.density");
      if (v==="compact" || v==="dense") setDensity(v);
    } catch {}
  },[]);
  const [group, setGroup] = useState<typeof groups[number]>(()=>groups.find(g=>g===params.get("compareBy")) ?? "project");
  const left = params.get("left"), right = params.get("right");
  const compareBy = params.get("compareBy") || "project";
  const refresh = useRef(false);
  const generation=useRef<number>();

  const update = (changes: Record<string,string>) => {
    const url = new URL(window.location.href);
    url.searchParams.delete("page");
    if (changes.days || changes.basis || changes.from || changes.to) {
      url.searchParams.delete("day");
      url.searchParams.delete("windowStart");url.searchParams.delete("windowEnd");
    }
    if (changes.days && changes.days !== "custom") {
      url.searchParams.delete("from"); url.searchParams.delete("to");
    }
    pageChanged.current = !!changes.page;
    generation.current=changes.page?data?.generatedAtMs:undefined;
    for (const [k, v] of Object.entries(changes)) {
      if (v) url.searchParams.set(k, v);
      else url.searchParams.delete(k);
    }
    window.history.replaceState(null, "", url);
  };

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load(force: boolean, retry: number) {
      setError(""); setBusy(true);
      const request = new URLSearchParams(query);
      request.delete("status"); request.delete("export"); request.delete("refresh");
      if(generation.current && !force)request.set("generation",String(generation.current));
      request.set("quick","1");
      if (force) request.set("refresh", "1");
      try {
        const response = await fetch("/api/telemetry?" + request, { signal: controller.signal });
        const value = await response.json();
        if (!response.ok) throw new Error(value.error || "Could not load telemetry.");
        if (controller.signal.aborted) return;
        if (value.legacyIncluded !== includeLegacy) throw new Error("The report covers a different history selection. Refresh the telemetry service.");
        setResult({ query, value });
        if (value.refreshing && retry < 90) timer = setTimeout(() => void load(false, retry + 1), 1200);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not load telemetry.");
      } finally { if (!controller.signal.aborted) setBusy(false); }
    }
    void load(refresh.current, 0); refresh.current = false;
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, nonce, includeLegacy]);

  useEffect(() => {
    if (!pending && data && pageChanged.current) {
      pageChanged.current = false;
      sessionList.current?.focus({ preventScroll: true });
      sessionList.current?.scrollIntoView({ block: "start" });
    }
  }, [data, pending]);
  useEffect(() => {
    if (busy || pending || !data || error || generation.current || params.has("generation")) return;
    const controller = new AbortController();
    let checking = false;
    async function check() {
      if (document.hidden || checking) return;
      checking = true;
      try {
        const response = await fetch("/api/telemetry?status=visible",{signal:controller.signal});
        if (!response.ok) return;
        const status = await response.json();
        if (!controller.signal.aborted && (status.due || status.generated > data!.generatedAtMs || (status.fallback && Date.now()-data!.generatedAtMs>=30000))) setNonce(n=>n+1);
      } catch { /* retry on the next visible tick */ }
      finally { checking = false; }
    }
    const timer = setInterval(check,5000);
    document.addEventListener("visibilitychange",check);
    return ()=>{controller.abort(); clearInterval(timer); document.removeEventListener("visibilitychange",check);};
  },[busy,pending,data,error,params]);
  const rescan = () => { generation.current=undefined;update({generation:""}); refresh.current = true; setNonce((n) => n + 1); };
  const current = data?.current;
  const detail = data?.projectDetail;
  const legacyCount = result?.value.legacySessions ?? 0;
  const breakdown = data && group !== "tool" ? data[group === "model" ? "models" : group === "source" ? "sources" : "projects"] : [];
  const top = Math.max(0, ...breakdown.map((b) => b[metric] ?? 0));
  const download = new URLSearchParams(query);
  download.delete("status");
  download.delete("refresh");
  download.set("export", "1");
  if(data && !data.stale && !busy)download.set("generation",String(data.generatedAtMs));
  return <div data-metric={metric} className={clsx("mx-auto max-w-7xl min-w-0 p-4 md:p-7", styles.page)}>
    {params.has("generation")&&<div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
      <Link className="analysis-control" href={"/collection?"+new URLSearchParams({snapshot:params.get("generation")!,legacy:includeLegacy?"1":"0",...(params.get("windowStart")?{vizFrom:params.get("windowStart")!,vizTo:params.get("windowEnd")!}:{}),...(params.get("source")?{vizSource:params.get("source")!}:{})})+"#analysis"}>← Collection</Link>
      <span>Frozen history{params.has("windowStart")?" · local week boundaries, chart in UTC":""}</span>
      <button type="button" onClick={rescan}>Use latest</button>
    </div>}
    <PageHeader title="Session telemetry" icon={Activity} subtitle="Trace token use, costs and tool errors back to the sessions that produced them."
      actions={<>
        <Link href={includeLegacy ? "/activity?legacy=1" : "/activity"} className={styles.action}>Event activity →</Link>
        <Link href="/collection/reading" className={styles.action}>Reading library</Link>
        <Workspaces href={workspaceUrl} label="Session telemetry"/>
        <StartPreference/>
        <button type="button" disabled={busy} onClick={rescan}><RefreshCw size={14} className={busy ? "motion-safe:animate-spin" : ""} /> {busy ? "Refreshing…" : "Rescan"}</button>
        {!pending && !busy && !data?.stale && current && current.sessions > 0 && <a className={styles.action} href={`/api/telemetry?${download}`} title="Download filtered metrics as newline-delimited JSON, without prompts, titles or paths"><Download size={14} /> Export {fmtInt(current.sessions)}</a>}
      </>} />
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <form key={params.get("q")} className="flex grow gap-1 min-w-0" onSubmit={(e) => { e.preventDefault(); update({ q: searchRef.current?.value.trim() ?? "" }); }}>
        <input ref={searchRef} name="q" defaultValue={params.get("q") ?? ""} type="search" maxLength={200} className="min-w-0 grow" aria-label="Find a session" placeholder="Search sessions…" title="Search title, project, model, session ID or tool" />
        <button type="submit" aria-label="Search sessions"><Search size={16}/></button>
      </form>
      <select aria-label="Group dates by" value={basis} onChange={(e) => update({ basis: e.target.value })}>
        <option value="start">Session start</option><option value="active">Last active</option>
      </select>
      <select aria-label="Date range" value={days} onChange={e=>{const days=e.target.value;if(days!=="custom")update({days});else if(data)update({days,from:data.from,to:data.to});}}>
        <option value="1">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 365 days</option><option value="all">All history</option><option disabled={!data} value="custom">Custom dates</option>
      </select>
      <select aria-label="Session type" value={params.get("scope") || "all"} onChange={(e) => update({ scope: e.target.value })}>
        {Object.entries(scopes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      {query && <Link className={styles.action} href="/telemetry">Reset</Link>}
    </div>
    {days === "custom" && <form key={params.get("from")+"-"+params.get("to")} className="flex flex-wrap gap-2 items-end mb-3 text-xs" onSubmit={e=>{
      e.preventDefault();
      const values = new FormData(e.currentTarget);
      const from = String(values.get("from")), to = String(values.get("to"));
      const input = e.currentTarget.querySelector<HTMLInputElement>('[name="to"]')!;
      input.setCustomValidity(from > to ? "End date must follow or equal start date." : "");
      if (input.reportValidity()) update({days:"custom",from,to});
    }} onInput={e=>e.currentTarget.querySelector<HTMLInputElement>('[name="to"]')!.setCustomValidity("")}>
      {(["from","to"] as const).map(k=><label key={k} className="grid gap-1">{k==="from"?"From (UTC)":"Through (UTC)"}
        <input type="date" required min="1970-01-01" max="9999-12-31" name={k} defaultValue={params.get(k) ?? ""}/></label>)}
      <button type="submit">Apply dates</button>
    </form>}
    <div className="flex flex-wrap gap-2">
      {["q", "day", ...groups].filter((k) => params.get(k)).map((k) => <button type="button" key={k} aria-pressed="true" className="mb-3" onClick={() => update({ [k]: "" })}>
        {k === "q" ? "Search" : k} · {k === "project" ? (!pending && data?.projectDetail?.label) || "Selected project" : params.get(k)} <X size={13} />
      </button>)}
    </div>
      <div className={styles.scope}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {data && current && <span role="status">
            <strong className="font-medium text-fg">{fmtInt(current.sessions)} of {fmtInt(data.population)} sessions</strong>
            {current.child > 0 && " · " + fmtInt(current.child) + " child"}{current.archived > 0 && " · " + fmtInt(current.archived) + " archived"}
          </span>}
          {(legacyCount>0 || includeLegacy) && <>
            <label className={styles.legacy}>
              <input type="checkbox" checked={includeLegacy} onChange={e=>{
                if (e.target.checked) return update({legacy:"1"});
                const changes:Record<string,string> = {legacy:""};
                if (directLegacy) changes.source="";
                if (compareBy==="source" && (left?.toLowerCase()==="ncode" || right?.toLowerCase()==="ncode")) {
                  changes.left = left?.toLowerCase()==="ncode" ? right || "" : left || "";
                  changes.right = "";
                }
                update(changes);
              }}/>
              Show legacy history
            </label>
            <span>{includeLegacy ? "nCode history enabled" : fmtInt(legacyCount)+(legacyCount===1 ? " legacy session excluded" : " legacy sessions excluded")}</span>
          </>}
        </div>

        {data && <span role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
          {data.stale && <strong className="text-warn font-medium">Saved snapshot</strong>}
          <time dateTime={new Date(data.generatedAtMs).toISOString()}>{fmtDateTime(data.generatedAtMs)} UTC</time>
          {data.failedRefresh ? <span className="text-warn">Refresh failed</span> : !error && (busy || pending || data.refreshing) && <span className="text-accent-soft">Updating…</span>}
          {data.partial && <span className="text-warn">Partial source coverage</span>}
        </span>}
      </div>
    {error && <p className="card p-4 text-warn mb-4 text-sm" role="alert">{error} {data && "Last successful snapshot remains visible."} <button onClick={rescan}>Retry</button></p>}
    {!data && !error && <section className="card p-5 text-sm text-fg-muted" role="status">
      <h2 className="font-medium text-fg mb-1">Reading session metrics…</h2>
      <p>Large histories can take a few seconds. You can keep browsing while the scan runs.</p>
      <div className="mt-4 flex gap-3"><Link prefetch={false} href="/live" className={styles.action}>Live sessions</Link>
        <Link prefetch={false} href="/collection?section=sessions" className={styles.action}>Find a transcript</Link></div>
    </section>}
    {pending&&!error&&<p className="mb-3 text-sm text-fg-muted" role="status">Updating metrics… The previous selection stays visible until the new one loads.</p>}
    {data && current && <div aria-busy={pending} inert={pending} className={pending ? styles.updating : undefined}>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
        <section className="card p-4 min-w-0" aria-label="Session activity">
          <div className={styles.metrics} role="group" aria-label="Chart metric">
            {metricKeys.map((key) => <button type="button" className={styles.kpi} key={key} aria-pressed={metric===key}
              title={current[key] == null ? "Unavailable" : String(current[key])}
              onClick={() => update({ metric: key, order: key === "sessions" ? "recent" : key })}>
              <span>{labels[key]}</span><strong>{format(current, key)}</strong>
              {data.previous && <small>Prior {format(data.previous, key)}<br/>{change(current,data.previous,key)}</small>}
            </button>)}
          </div>
          <DailyChart key={data.from+data.to+data.interval} series={data.series} interval={data.interval} requested={params.get("interval") || "auto"} day={day} basis={basis} metric={metric}
            switchInterval={interval=>update({interval})} select={(day,through) => update(through && through!==day ? {days:"custom",from:day,to:through,interval:"auto"} : {day})} />
          {data.previousRange && <p className="mt-2 text-xs text-fg-muted">Prior period · {data.previousRange.from} – {data.previousRange.to} UTC
            {data.previous ? " · " + fmtInt(data.previous.withTokens) + " with tokens, " + fmtInt(data.previous.priced) + " priced" : " · No matching sessions"}</p>}
          <div className={styles.coverage}>
            <span><strong>{fmtInt(current.withTokens)} of {fmtInt(current.sessions)}</strong> sessions with tokens</span>
            <span><strong>{fmtInt(current.priced)}</strong> priced · {fmtInt(current.estimated)} estimated</span>
            <span>Cache reads <strong>{count(current.cacheRead)}</strong> · writes <strong>{count(current.cacheWrite)}</strong></span>
          </div>
          {data.insight && <div className="mt-3 text-sm leading-6 [overflow-wrap:anywhere]">
            <strong>{data.insight.label}</strong> accounts for {data.insight.share.toFixed(1)}% of recorded {labels[metric].toLowerCase()} · {format(data.insight,metric)} across {fmtInt(data.insight.sessions)} sessions.
            {" "}<button type="button" onClick={()=>update({project:data.insight!.id})}>Inspect project</button>
          </div>}
          <details className="text-xs leading-5 text-fg-muted mt-2">
            <summary>How to read these numbers</summary>
            <ul className="mt-2 list-disc pl-5 space-y-2">
              <li>Each session counts once, on its start date or last activity date in UTC. Last activity can include file modification time. Today is still in progress.</li>
              <li>The prior period spans the same number of days immediately before this range. Changes can reflect differences in coverage.</li>
              <li>Tokens include input and output. Cache counts are separate. A tilde marks an estimate. A dash means unknown. Totals omit missing values.</li>
              <li>Choosing a day filters the results and keeps the chart in view. Choosing a longer period opens its dates. Weeks start on Monday. Large ranges use wider intervals.</li>
              <li>Square root scale makes small bars more visible. {fmtInt(data.undated)} sessions without a usable date appear only in All history.</li>
              <li>Exports use the same filters and source selection as these totals. All history changes the date range only.</li>
            </ul>
          </details>
        </section>
        <section className="card p-4 min-w-0">
          <div className={styles.tabs} role="group" aria-label="Break down by">
            {groups.map((g) => <button type="button" key={g} aria-pressed={g === group} onClick={() => setGroup(g)} className="capitalize">{g}s</button>)}
          </div>
          <p className="text-xs text-fg-muted leading-5 my-2">{group === "tool" ? "Retained tool summaries · calls, errors and longest recorded span. Select a tool to see whole sessions." : group === "model" ? "Whole sessions using each model. Multi-model sessions appear in several rows." : "Top groups by " + labels[metric].toLowerCase() + ". Select a row to filter."}</p>
          <form className="flex gap-1 mb-2" key={params.get("findGroup")} onSubmit={e=>{
            e.preventDefault(); update({findGroup:String(new FormData(e.currentTarget).get("term")).trim()});
          }}>
            <input name="term" aria-label="Search group names" placeholder="Search group names…" type="search" className="min-w-0 grow" maxLength={160} defaultValue={params.get("findGroup") || ""}/>
            <button aria-label="Find group"><Search size={15}/></button>
            {params.get("findGroup") && <button type="button" aria-label="Clear group search" onClick={()=>update({findGroup:""})}><X size={15}/></button>}
          </form>
          <div className={styles.breakdown}>
            {group === "tool" ? data.tools.map((t) => <button type="button" key={t.name} onClick={() => update({ tool: t.name })}>
              <span className="truncate" title={t.name}>{t.name}</span><span className="mono shrink-0">{fmtNum(t.calls)} · {t.errors} err · {t.longest == null ? "—" : elapsed(t.longest)}</span>
            </button>) : breakdown.map((t) => <div key={t.id} className="flex gap-1">
              <button type="button" className="min-w-0" title={t.label} onClick={() => update({ [group]: t.id })}>
              <span className="line-clamp-2 min-w-0">{t.label}{group==="source" && t.id.toLowerCase()==="ncode" && " (legacy)"}</span><span className="mono ml-auto shrink-0">{format(t, metric)}{t.previous && <small className="block text-fg-muted">{change(t,t.previous,metric)}</small>}</span>
              <i style={{background:group==="source"?identityColor(t.id):group==="model"?modelColor(t.id):undefined,width: (top ? (t[metric] ?? 0) * 100 / top : 0) + "%"}} />
            </button>
              <button type="button" style={{width:"auto"}} title={"Compare "+t.label} aria-label={"Compare "+t.label}
                aria-pressed={compareBy===group && (t.id===left || t.id===right)}
                onClick={()=>update(compareBy!==group ? {compareBy:group,left:t.id,right:""} :
                  t.id===left ? {left:right || "",right:""} : t.id===right ? {right:""} : left ? {right:t.id} : {left:t.id})}>
                {compareBy===group && t.id===left ? "A" : compareBy===group && t.id===right ? "B" : "+"}
              </button>
            </div>)}
            {!(group === "tool" ? data.tools.length : breakdown.length) && <p className="py-4 text-xs text-fg-muted">No group evidence for these filters.</p>}
          </div>
          {group!=="tool" && <p className="mt-2 text-xs text-fg-muted">Top 24 matches · Use + to compare two {group}s. Percentages show change from the prior period.</p>}
        </section>
      </div>
      {detail && <section className="card mt-4 p-4 text-sm leading-6 [overflow-wrap:anywhere]" aria-label="Project insights">
        <h2 className="font-medium mb-2">{detail.label} · {fmtInt(current.sessions)} sessions</h2>
        <div className="grid gap-4 md:grid-cols-3">
          <div><h3 className="text-xs text-fg-muted">Model mix</h3>
            {detail.leading ? <>{detail.modelCount} models · {detail.leading.name} appeared in {fmtInt(detail.leading.sessions)} sessions.</> : "No model evidence."}</div>
          <div><h3 className="text-xs text-fg-muted">Tool reliability</h3>
            {detail.observed ? <>{fmtInt(detail.errors)} of {fmtInt(detail.observed)} sessions with known counts had tool errors.</> : "No error counts."}
            {detail.problem && <button type="button" className="mt-1" onClick={()=>update({tool:detail.problem!.name,order:"errors"})}>
              {detail.problem.name} · {fmtInt(detail.problem.errors)} errors in {fmtInt(detail.problem.calls)} calls →</button>}</div>
          <div><h3 className="text-xs text-fg-muted">Largest recorded token use</h3>
            {detail.largest ? <Link className="text-accent-soft" prefetch={false} href={"/collection/session?"+new URLSearchParams({sourceId:detail.largest.sourceId,sessionId:detail.largest.sessionId})}>
              {count(detail.largest.tokens)} tokens · {detail.largest.title} →</Link> : "No positive token counts."}</div>
        </div>
      </section>}
      {(left || right) && <section className="card mt-4 p-4 text-sm" aria-label="Group comparison">
        <div className="flex items-center justify-between gap-2"><h2 className="font-medium capitalize">{compareBy} comparison</h2>
          <button onClick={()=>update({left:"",right:""})}>Clear comparison</button></div>
        {compareBy==="model" && <p className="text-xs text-fg-muted">{fmtInt(data.shared)} sessions appear in both columns. Costs and tokens cover the whole session. Different workloads can affect averages.</p>}
        {data.comparison[0] && data.comparison[1] && <ComparisonSignal a={data.comparison[0]} b={data.comparison[1]} />}
        <div className="grid gap-4 sm:grid-cols-2 mt-3">
          {data.comparison.map((item,index)=><div key={index} className="min-w-0">
            <h3 className="font-medium [overflow-wrap:anywhere]">{item && compareBy!=="project" && <span className="inline-block size-2.5 rounded-sm mr-2" style={{background:compareBy==="source"?identityColor(item.id):modelColor(item.id)}}/>}{index?"B":"A"} · {item?.label || ((index?right:left)?"No matching sessions":"Select another "+compareBy+" with +")}</h3>
            {item && <>
              {metricKeys.map(key=><div className="flex gap-2 justify-between border-b border-bd py-2 tabular-nums" key={key}>
                <span>{labels[key]}</span><span>{format(item,key)} {item.previous && <span className="text-fg-muted">({change(item,item.previous,key)})</span>}</span>
              </div>)}
              <p className="text-xs text-fg-muted mt-2">{fmtInt(item.withTokens)} with tokens · {fmtInt(item.priced)} priced · {fmtInt(item.estimated)} estimated</p>
              <p className="mt-1">{item.tokens!=null && item.withTokens ? fmtNum(item.tokens/item.withTokens) : "—"} tokens per session with evidence · {item.cost!=null && item.priced ? (item.estimated?"~":"")+fmtUsd(item.cost/item.priced) : "—"} per priced session</p>
            </>}
          </div>)}
        </div>
      </section>}
      <section data-density={density} ref={sessionList} tabIndex={-1} className="card mt-4 p-4" aria-label="Matching sessions">
        <div className="flex flex-wrap gap-2 items-center justify-between mb-2">
          <h2 className="text-sm font-medium">Session evidence · {fmtInt(current.sessions)}</h2>
          <select className="sm:ml-auto" aria-label="Session density" value={density} onChange={e=>{
            setDensity(e.target.value);
            try {localStorage.setItem("oe.telemetry.density",e.target.value);} catch {}
          }}>
            <option value="normal">Comfortable</option><option value="compact">Compact</option><option value="dense">Dense</option>
          </select>
          <select aria-label="Rank sessions" value={order} onChange={(e) => update({ order: e.target.value })}>
            {Object.entries(orders).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        {!current.sessions && <div className="py-8 text-center text-sm text-fg-muted">No sessions match this view. <Link href={directLegacy ? "/telemetry?days=all&source=ncode" : includeLegacy ? "/telemetry?days=all&legacy=1" : "/telemetry?days=all"} className="text-accent-soft">Browse all history</Link></div>}
        {data.rows.slice(0,rowLimit).map((r) => {
          const base = "/collection/session?" + new URLSearchParams({ sourceId:r.sourceId, sessionId:r.sessionId });
          const tool = params.get("tool");
          const mode = order === "slow" ? "slow" : order === "errors" ? "errors" : tool ? "tools" : "all";
          const inspect = base + "&" + new URLSearchParams({ inspect:mode, ...(tool ? {tool} : {}) });
          return <article key={JSON.stringify([r.sourceId, r.sessionId])} className={clsx(styles.row,"report-telemetry-row")}>
            <div className="min-w-0">
              <Link href={base} prefetch={false} className="line-clamp-2 font-medium text-base hover:text-accent-soft" title={r.title}>{r.title}</Link>
              <div className="line-clamp-2 text-sm text-fg-muted mt-1" title={r.project}><i className="inline-block size-2.5 rounded-sm mr-2" style={{background:identityColor(r.sourceId)}}/>{r.source}{r.sourceId.toLowerCase()==="ncode" && " (legacy)"} · {r.model}{r.modelCount > 1 && ` + ${r.modelCount - 1}`}{r.child && " · child"} · {r.project}</div>
              <div className="text-xs mt-1 text-fg-muted [overflow-wrap:anywhere]">{basis === "start" ? "Started " : "Last active "}{fmtDateTime(basis === "start" ? r.startedAt : r.lastEventAt)}{(basis === "start" ? r.startedAt : r.lastEventAt) != null && " UTC"} · {r.duration == null ? "Duration unknown" : elapsed(r.duration)}{r.slow && " · " + r.slow.name + " " + elapsed(r.slow.ms)}</div>
              <details className="text-xs text-fg-muted mt-1 leading-5">
                <summary>Metric sources</summary>
                Tokens {r.tokenSource} · {count(r.input)} in · {count(r.output)} out · cache {count(r.cacheRead)} read, {count(r.cacheWrite)} written.
                Cost {r.costSource} · model {r.modelSource} · duration {r.durationSource}.
              </details>
            </div>
            <div className="grid grid-cols-4 gap-3 tabular-nums text-right text-sm">
              {(["tokens","cost","calls","errors"] as const).map((k) => <div key={k} className={clsx(k === "errors" && (r.errors ?? 0) > 0 && "text-err")} title={k === "tokens" ? `${r.input ?? "—"} in · ${r.output ?? "—"} out` : String(r[k] ?? "—")}>
                <span className="block mb-1 text-xs text-fg-muted">{k === "errors" ? "Errors" : labels[k]}</span>
                {k === "cost" && r.cost != null ? (r.costSource === "inferred" ? "~" : "") + fmtUsd(r.cost) : count(r[k])}
              </div>)}
            </div>
            {r.archived ? <span className="text-xs text-fg-muted">Archived summary</span> : <Link href={inspect} aria-label={`Investigate ${r.title}`} prefetch={false} className={styles.action}>{mode === "slow" ? "Slow calls" : mode === "errors" ? "Errors" : "Investigate"} →</Link>}
          </article>;
        })}
        {data.rows.length>rowLimit&&<button onClick={()=>expandRows(Infinity)}>Show all {data.rows.length} rows</button>}
        {current.sessions > data.pageSize && <div className="flex gap-3 items-center justify-center text-xs mt-3">
          <button disabled={data.stale||data.page<=1} onClick={() => update({page:String(data.page-1)})}>Previous</button>
          Page {data.page} of {Math.ceil(current.sessions/data.pageSize)}
          <button disabled={data.stale||data.page*data.pageSize>=current.sessions} onClick={() => update({page:String(data.page+1)})}>Next</button>
        </div>}
      </section>
    </div>}
  </div>;
}
