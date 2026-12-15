"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import StatusBadge from "./StatusBadge";
import HarnessBadge from "./HarnessBadge";
import { useSearchParams } from "next/navigation";
import type { runHistory } from "@/lib/run-history";
import { fmtDateTime, fmtStableDateTime } from "@/lib/format";
import { useFocusOnSlash } from "@/lib/use-focus-slash";


type History = ReturnType<typeof runHistory>;

export default function RunsClient({ history: initial, referenceTimeMs }: { history: History; referenceTimeMs?: number }) {
  const params = useSearchParams();
  const query = params.toString();
  const [result, setResult] = useState({ query, value: initial });
  const [failure, setFailure] = useState<{ query: string; message: string }>();
  const [retry, setRetry] = useState(0);
  const { runs: paged, total, page, pages } = result.value;
  const status = params.get("status") || "";
  const sort = params.get("sort") || "newest";
  const caseId = params.get("caseId") || "";
  const q = params.get("q") || "";
  const size = params.get("limit") || "50";
  const loadError = failure?.query === query ? failure.message : null;
  const pending = result.query !== query && !loadError;
  const [nowMs, setNowMs] = useState<number | null>(referenceTimeMs ?? null);
  const searchRef = useRef<HTMLInputElement>(null);
  useFocusOnSlash(searchRef);
  useEffect(() => { setNowMs(Date.now()); }, []);

  // Keep the server-rendered first page. Filter changes only need the
  // history projection, not another evaluation overview and case catalog.
  useEffect(() => {
    if (query === result.query) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let active = true;
    async function load() {
      setFailure(undefined);
      try {
        const response = await fetch("/api/run-history?" + query, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not read run history.");
        const value: History = await response.json();
        if (active) setResult({ query, value });
      } catch {
        if (active) setFailure({ query, message: controller.signal.aborted ? "Run search timed out." : "Could not read run history." });
      } finally { clearTimeout(timer); }
    }
    void load();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [query, result.query, retry]);

  function navigate(changes: Record<string,string>, reset = false) {
    const next = new URLSearchParams(reset ? "" : window.location.search);
    next.delete("page");
    if (!reset) next.set("q", searchRef.current?.value.trim() ?? q);
    for (const [k,v] of Object.entries(changes)) next.set(k,v);
    for (const [k,v] of [...next]) if (!v) next.delete(k);
    if (loadError && next.toString() === query) setRetry((n) => n + 1);
    window.history.replaceState(null, "", next.size ? "/runs?" + next : "/runs");
  }

  const dateSorted = sort === "newest" || sort === "oldest";
  const groups = useMemo(() => {
    if (!dateSorted || nowMs === null) return [{ label: "", items: paged }];
    const current = new Date(nowMs);
    const startOfUtcDay = (ms: number) => {
      const date = new Date(ms);
      return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
    };
    const today = startOfUtcDay(current.getTime());
    const dayMs = 86_400_000;
    const result: { label: string; items: typeof paged }[] = [];
    let currentLabel = "";
    let bucket: typeof paged = [];
    for (const r of paged) {
      const dayStart = startOfUtcDay(r.created_at);
      const daysAgo = Math.floor((today - dayStart) / dayMs);
      let label: string;
      if (daysAgo === 0) label = "Today";
      else if (daysAgo === 1) label = "Yesterday";
      else if (daysAgo < 7) label = "This week";
      else if (daysAgo < 30) label = "This month";
      else label = "Older";
      if (label !== currentLabel) {
        if (bucket.length) result.push({ label: currentLabel, items: bucket });
        currentLabel = label;
        bucket = [];
      }
      bucket.push(r);
    }
    if (bucket.length) result.push({ label: currentLabel, items: bucket });
    return result;
  }, [paged, dateSorted, nowMs]);

  return (
    <div>
      <form className="mb-4 flex flex-wrap gap-2 items-center text-sm" onSubmit={(e) => {e.preventDefault();navigate({});}}>
        <input key={q} ref={searchRef} type="search" defaultValue={q} name="q" aria-label="Search runs" placeholder="Run, model, harness or case…" maxLength={200}
          className="min-h-11 w-56 grow min-w-0 border border-bd rounded-md bg-bg px-3" />
        <button className="min-h-11 px-3 text-accent-soft border border-bd rounded-md">Search</button>
        <select aria-label="Run status or outcome" value={status} onChange={e=>navigate({status:e.target.value})} className="min-h-11 border border-bd bg-bg rounded-md px-2">
          <option value="">All outcomes</option>
          <option value="running">Running</option><option value="completed">Completed</option>
          <option value="failed">Failed runs</option><option value="aborted">Aborted</option>
          <option value="passed">Has passes</option><option value="failures">Has failed cases</option><option value="errors">Has errors</option>
        </select>
        <select aria-label="Sort runs" value={sort} onChange={e=>navigate({sort:e.target.value})} className="min-h-11 border border-bd bg-bg rounded-md px-2">
          <option value="newest">Newest</option><option value="oldest">Oldest</option>
          <option value="pass-desc">Highest pass rate</option><option value="pass-asc">Lowest pass rate</option>
        </select>
        <select aria-label="Runs per page" value={size} onChange={e=>navigate({limit:e.target.value})} className="min-h-11 border border-bd bg-bg rounded-md px-2">
          {[25,50,100,200].map(n=><option key={n} value={n}>{n} per page</option>)}
        </select>
        {(q || status || caseId) && <button type="button" className="min-h-11 text-accent-soft px-2" onClick={()=>navigate({},true)}>Clear filters</button>}
      </form>
      {caseId && <p className="text-sm break-words">History for {caseId} · Includes all saved versions</p>}
      <div className="flex flex-wrap gap-3 items-center mb-3 text-sm text-fg-muted">
        <span role="status">{loadError ? "Search unavailable" : pending ? "Loading…" : total + (total === 1 ? " run" : " runs")}</span>
        {!loadError && pages > 1 && <>
          <button className="min-h-11 border border-bd rounded-md px-3 disabled:opacity-50" disabled={pending || page===1} onClick={()=>navigate({page:String(page-1)})}>Previous</button>
          Page {page} of {pages}
          <button className="min-h-11 border border-bd rounded-md px-3 disabled:opacity-50" disabled={pending || page===pages} onClick={()=>navigate({page:String(page+1)})}>Next</button>
        </>}
      </div>
      {loadError ? (
        <div role="alert" className="card p-4 text-warn text-sm">{loadError} <button className="min-h-11 underline px-3" onClick={() => setRetry((n) => n+1)}>Retry</button></div>
      ) : paged.length === 0 ? (
        <div className="card p-8 text-center text-sm text-fg-muted">No matching runs. <button type="button" onClick={()=>navigate({},true)} className="text-accent-soft">Show all runs</button></div>
      ) : (
        <div aria-busy={pending} className={clsx("space-y-3", pending && "opacity-60")}>
          {groups.map((group) => (
            <div key={group.label}>
              {dateSorted && group.label && (
                <div className="px-1 pb-1.5 pt-2 text-[10px] uppercase tracking-[0.12em] text-fg-dim">{group.label}</div>
              )}
              <div className="card overflow-hidden">
                {group.items.map((r) => (
                  <Link
                    key={r.id}
                    href={`/runs/${encodeURIComponent(r.id)}`} prefetch={false}
                    className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 border-b border-bd-subtle px-4 py-3 transition-colors last:border-0 hover:bg-bg-elev"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{r.name}</div>
                      {r.params.model && <div className="truncate text-xs text-fg-muted">{r.params.model}</div>}
                      <div className="text-[11px] text-fg-dim mono mt-0.5 flex items-center gap-1.5 flex-wrap">
                        <time dateTime={fmtStableDateTime(r.created_at)} title={fmtDateTime(r.created_at)}>
                          {nowMs === null ? fmtStableDateTime(r.created_at) : fmtDateTime(r.created_at)}
                        </time> · {r.params.runner}
                        {r.params.harness && <HarnessBadge harness={r.params.harness} />}
                        <span>· {r.params.parallel}×</span>
                        {r.params.samples && r.params.samples > 1 ? <span>· {r.params.samples} samples</span> : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      {r.summary && r.summary.total > 0 && (
                        <div className="text-right">
                          <span className={clsx(
                            "text-sm mono font-semibold tabular-nums",
                            r.summary.passRate >= 1 ? "text-ok" : r.summary.passRate >= 0.5 ? "text-warn" : "text-err"
                          )}>
                            {(r.summary.passRate * 100).toFixed(0)}%
                          </span>
                          <div className="mt-1 h-1.5 w-16 overflow-hidden rounded-full bg-bg-elev">
                            {r.summary.total > 0 && (
                              <div className="h-full flex">
                                <div className="bg-ok" style={{ width: `${(r.summary.passed / r.summary.total) * 100}%` }} />
                                {(r.summary.failed > 0 || r.summary.errored > 0) && (
                                  <div className="bg-err" style={{ width: `${(r.summary.failed / r.summary.total) * 100}%` }} />
                                )}
                                {r.summary.errored > 0 && (
                                  <div className="bg-warn" style={{ width: `${(r.summary.errored / r.summary.total) * 100}%` }} />
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                      <StatusBadge status={r.status} />
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
