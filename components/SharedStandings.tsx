"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { AlertTriangle, Loader2, GitCompareArrows, ArrowUp, ArrowDown } from "lucide-react";
import HarnessBadge from "./HarnessBadge";

import { sharedPerformance, type Standing as HarnessAggregate, type Leaderboard } from "@/lib/leaderboard";
import { evidenceHref } from "@/lib/comparison";
import { fmtDuration, fmtNum, fmtNumFull, fmtPct, fmtUsd, fmtSigned } from "@/lib/format";


/** Sticky harness column: row identity stays put while metrics scroll on narrow screens. */
const STICKY_TH = "sticky left-0 z-[2] bg-bg-subtle";
const STICKY_TD = "sticky left-0 z-[1] bg-bg-subtle";

export function EmptyStandings({onClear}: {onClear?: () => void}) {
  return <section className="card p-4 sm:p-6 text-center">
    <h2 className="font-semibold">{onClear ? "No runs match these filters" : "No results to compare yet"}</h2>
    <p className="text-sm text-fg-muted mt-1">
      {onClear ? "Clear the filters to see other workloads." : "Run the same cases across two harnesses to compare their results."}
    </p>
    <div className="my-3 flex flex-wrap gap-2 justify-center">
      {onClear && <button className="analysis-control" onClick={onClear}>Clear filters</button>}
      <Link href="/runs/new" className="analysis-control">Set up a run →</Link>
    </div>
    <details className="mx-auto max-w-full w-fit text-left">
      <summary className="cursor-pointer min-h-11 py-3 text-sm text-accent-soft">Command line example</summary>
      <pre className="text-xs mono bg-bg border border-bd-subtle rounded-md p-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{`npx tsx lib/cli/run.ts \\\n  --harness claude-code \\\n  --harness codex \\\n  --parallel 4 \\\n  --category agentic-swe`}</pre>
    </details>
  </section>;
}

export default function SharedStandings() {
  const [report, setReport] = useState<Leaderboard | null>(null);
  const [mode, setMode] = useState<"models" | "harnesses">("models");
  const [revision, setRevision] = useState(0);
  const rows = useMemo(() => report?.[mode] ?? [], [report, mode]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<keyof HarnessAggregate>("passRate");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    fetch("/api/harnesses/leaderboard?scope=shared", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (!controller.signal.aborted) setReport(data);
      })
      .catch((e) => { if (!controller.signal.aborted) setLoadError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);

  const sortedRows = useMemo(() => {
    const sorted = [...rows].sort((a, b) => {
      const av = a[sortKey], bv = b[sortKey];
      if (av == null || bv == null) return Number(av == null) - Number(bv == null);
      if (typeof av === "string" && typeof bv === "string") {
        return sortDir === "asc" ? av.localeCompare(bv) : bv.localeCompare(av);
      }
      return sortDir === "asc" ? (av as number) - (bv as number) : (bv as number) - (av as number);
    });
    return sorted;
  }, [rows, sortKey, sortDir]);

  function toggleSort(key: keyof HarnessAggregate) {
    if (sortKey === key) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortKey(key);
      setSortDir(typeof sortedRows[0]?.[key] === "string" ? "asc" : "desc");
    }
  }

  return (
    <div>
      <button className="analysis-control mb-3" disabled={loading} onClick={()=>setRevision(revision+1)}>Refresh standings</button>
      <div className="flex flex-wrap mb-4 items-center gap-2 text-sm">
        {(["models","harnesses"] as const).map((key) => <button type="button" key={key} aria-pressed={mode===key} className={clsx("capitalize min-h-11 border rounded-md px-3",mode===key?"text-accent-soft border-accent":"border-bd")} onClick={()=>setMode(key)}>{key}</button>)}
        {report && <span className="text-fg-muted">Latest {report.scope.includedRuns} of {report.scope.totalRuns} runs</span>}
      </div>
      {loadError && (
        <div className="mb-4 rounded-lg border border-err/40 bg-err/10 p-3 flex items-start gap-2.5" role="alert">
          <AlertTriangle className="size-4 text-err shrink-0 mt-0.5" />
          <div className="min-w-0 text-sm">
            <span className="font-medium text-err">Couldn&apos;t load the leaderboard</span>
            <span className="text-fg-muted"> — {loadError}. Use Refresh to retry.</span>
          </div>
        </div>
      )}

      {loading ? (
        <div role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-fg-muted"><Loader2 className="size-4 animate-spin" /> Aggregating runs…</div>
      ) : loadError ? null : rows.length === 0 ? (
        <EmptyStandings/>
      ) : (
        <>
          <SharedTasks key={mode} rows={rows} />
          <p className="my-3 text-sm text-fg-muted leading-6">Overall pass rates use graded attempts. Errors, skips and unfinished attempts stay separate. Costs and throughput show coverage across all attempts. Legacy model IDs may include requested defaults.</p>
          <section className="card overflow-hidden">
            <div className="chart-scroll-well overflow-x-auto pb-2" tabIndex={0} aria-label="Scrollable harness leaderboard table">
              <table className="w-full min-w-[980px] text-sm">
                <caption className="sr-only">Harness leaderboard. Pass-rate denominator is total graded cases; cost is in US dollars; token columns show input and output totals.</caption>
                <thead className="sticky top-0 z-10 text-[11px] uppercase tracking-[0.12em] text-fg-muted bg-bg-subtle border-b border-bd-subtle">
                  <tr>
                    <th scope="col" className="text-center px-2 py-2 font-medium w-8">#</th>
                    <th scope="col" aria-sort={sortKey === "harness" ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className={clsx("text-left px-4 py-2 font-medium", STICKY_TH)}>
                      <SortBtn label="Harness" k="harness" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} align="left" />
                    </th>
                    <th scope="col" aria-sort={sortKey === "runCount" ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className="text-right px-4 py-2 font-medium">
                      <SortBtn label="Runs" k="runCount" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                    </th>
                    <th scope="col" aria-sort={sortKey === "totalCases" ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className="text-right px-4 py-2 font-medium">
                      <SortBtn label="Graded" k="totalCases" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                    </th>
                    <th scope="col" aria-sort={sortKey === "passRate" ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className="text-right px-4 py-2 font-medium">
                      <SortBtn label="Pass rate" k="passRate" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                    </th>
                    <th scope="col" aria-sort={sortKey === "passed" ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className="text-right px-4 py-2 font-medium">
                      <SortBtn label="Passed" k="passed" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                    </th>
                    <th scope="col" aria-sort={sortKey === "totalCostUsd" ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className="text-right px-4 py-2 font-medium">
                      <SortBtn label="Cost (USD)" k="totalCostUsd" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                    </th>
                    <th scope="col" aria-sort={sortKey === "totalTokensOut" ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className="text-right px-4 py-2 font-medium">
                      <SortBtn label="Tokens (in / out)" k="totalTokensOut" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                    </th>
                    <th scope="col" aria-sort={sortKey === "avgTokPerSec" ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className="text-right px-4 py-2 font-medium">
                      <SortBtn label="Avg output tok/s" k="avgTokPerSec" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                    </th>
                    <th scope="col" aria-sort={sortKey === "totalDurationMs" ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className="text-right px-4 py-2 font-medium">
                      <SortBtn label="Total time" k="totalDurationMs" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} />
                    </th>
                    <th scope="col" aria-sort={sortKey === "model" ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className="text-left px-4 py-2 font-medium">
                      <SortBtn label="Model" k="model" sortKey={sortKey} sortDir={sortDir} onClick={toggleSort} align="left" />
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-bd-subtle">
                  {sortedRows.map((r, idx) => (
                    <tr key={r.id} className="hover:bg-bg-elev">
                      <td className="px-2 text-center text-fg-muted">{idx+1}</td>
                      <td className={clsx("px-3 py-3 max-w-48", STICKY_TD)}>
                        <HarnessBadge harness={r.harness} />
                        {mode === "models" && <div className="text-xs break-words mt-1">{r.model || "Unknown model"} · {r.source}</div>}
                        <Link className="text-xs text-accent-soft hover:underline" href={`/runs/${encodeURIComponent(r.latestRunId)}`}>Latest run →</Link>
                      </td>
                      <td className="text-right px-4 tabular-nums">{r.runCount}</td>
                      <td className="text-right px-4 tabular-nums">{r.totalCases}/{r.attempts}</td>
                      <td className="px-4 text-right">
                        {r.passRate === null ? "—" : <>
                          <div className="h-1.5 w-full overflow-hidden rounded bg-bg-elev" role="img" aria-label={`${r.harness}: ${fmtPct(r.passRate)} pass rate, ${r.passed} passed of ${r.totalCases} graded`}>
                            <div className="h-full bg-accent-soft" style={{ width: boundedPercent(r.passRate) + "%" }} />
                          </div>
                          <span className="tabular-nums">{fmtPct(r.passRate)}</span>
                        </>}
                      </td>
                      <td className="px-4 text-xs text-right whitespace-nowrap">
                        {r.passed} pass · {r.failed} fail
                        <div className="text-fg-muted">{r.errored} err · {r.skipped} skipped · {r.unfinished} open</div>
                      </td>
                      <td className="px-4 text-right tabular-nums">{r.totalCostUsd == null ? "—" : (r.estimated ? "~" : "") + fmtUsd(r.totalCostUsd)}<Coverage n={r.priced} total={r.attempts} /></td>
                      <td className="px-4 text-right tabular-nums">{r.totalTokensIn == null || r.totalTokensOut == null ? "—" : <span title={`${fmtNumFull(r.totalTokensIn)} input / ${fmtNumFull(r.totalTokensOut)} output`}>{fmtNum(r.totalTokensIn)} / {fmtNum(r.totalTokensOut)}</span>}<Coverage n={r.usage} total={r.attempts}/></td>
                      <td className="px-4 text-right tabular-nums">{r.avgTokPerSec?.toFixed(1) ?? "—"}<Coverage n={r.throughputCases} total={r.attempts}/></td>
                      <td className="px-4 text-right tabular-nums">{r.totalDurationMs == null ? "—" : fmtDuration(r.totalDurationMs)}<Coverage n={r.timed} total={r.attempts}/></td>
                      <td className="px-4 text-xs text-fg-muted">{mode === "models" ? r.model ?? "Unknown" : "All models"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="border-t border-bd-subtle px-3 py-2 text-[11px] text-fg-dim sm:hidden">Swipe horizontally to inspect cost, tokens, speed, and model.</p>
          </section>
          <div className="mt-4 flex items-center gap-3 text-xs">
            <Link href="/runs/compare" className="flex items-center gap-1.5 text-accent-soft hover:underline">
              <GitCompareArrows className="size-3.5" /> Diff two runs
            </Link>
            <span className="text-fg-dim">·</span>
            <Link href="/harnesses" className="text-accent-soft hover:underline">Inspect discovered harnesses</Link>
          </div>
        </>
      )}
    </div>
  );
}

function SortBtn({
  label,
  k,
  sortKey,
  sortDir,
  onClick,
  align = "right",
}: {
  label: string;
  k: keyof HarnessAggregate;
  sortKey: keyof HarnessAggregate;
  sortDir: "asc" | "desc";
  onClick: (k: keyof HarnessAggregate) => void;
  align?: "left" | "right";
}) {
  const active = sortKey === k;
  return (
    <button
      type="button"
      onClick={() => onClick(k)}
      aria-label={`${label}${active ? `, sorted ${sortDir === "asc" ? "ascending" : "descending"}` : ", not sorted"}`}
      className={clsx(
        "inline-flex items-center gap-1 hover:text-fg transition-colors",
        active && "text-accent-soft"
      )}
    >
      {align === "left" ? label : null}
      {active && (sortDir === "asc" ? <ArrowUp className="size-2.5" /> : <ArrowDown className="size-2.5" />)}
      {align === "right" ? label : null}
    </button>
  );
}

function boundedPercent(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value * 100)) : 0;
}

function Coverage({ n, total }: { n: number; total: number }) {
  return <div className="text-xs text-fg-muted">{n}/{total}</div>;
}

function SharedTasks({ rows }: { rows: HarnessAggregate[] }) {
  const options = rows.filter((r) => r.tasks.length);
  const [left, setLeft] = useState(options[0]?.id ?? "");
  const [right, setRight] = useState(options[1]?.id ?? "");
  const a = options.find((r) => r.id === left);
  const b = options.find((r) => r.id === right);
  const analysis = a && b && a.id !== b.id ? sharedPerformance(a,b) : null;
  return <section className="card p-4">
    <h2 className="font-medium mb-1">Shared tasks</h2>
    <p className="text-sm text-fg-muted max-w-[72ch] leading-6">Each common task version counts once. Repeated attempts contribute to that task’s pass rate. Only matching definitions and verified grading evidence qualify.</p>
    {options.length < 2 ? <p className="text-sm mt-3">Two groups with verified results are needed for a comparison.</p> : <>
      <div className="grid gap-3 sm:grid-cols-2 my-4">
        {(["A","B"] as const).map((side) => <label key={side} className="text-sm">Group {side}
          <select className="block w-full min-h-11 rounded-md border border-bd bg-bg px-2 mt-1" value={side==="A"?left:right} onChange={(e) => (side==="A"?setLeft:setRight)(e.target.value)}>
            {options.map((r) => <option key={r.id} value={r.id}>{r.harness}{r.model && ` · ${r.model} (${r.source})`}</option>)}
          </select>
        </label>)}
      </div>
      {analysis?.delta != null && a && b ? <>
        <p className="text-lg font-medium tabular-nums">{fmtPct(analysis.rateA!,1)} → {fmtPct(analysis.rateB!,1)} <span className="text-accent-soft">{fmtSigned(analysis.delta*100,1)} pp</span></p>
        <p className="text-sm text-fg-muted my-2">{analysis.shared.length} shared · A has {a.tasks.length} eligible tasks, B has {b.tasks.length}. {analysis.attemptsA} vs {analysis.attemptsB} attempts on shared tasks.</p>
        <details><summary className="cursor-pointer py-2 text-sm text-accent-soft">Inspect tasks and latest attempts</summary>
          <div className="max-h-80 overflow-y-auto">{analysis.shared.map(({left:l,right:r,delta}) =>
            <div key={l.key} className="grid sm:grid-cols-[1fr_auto_auto_auto] gap-x-4 border-t border-bd py-2 text-sm tabular-nums items-center">
              <div className="break-words">{l.caseId} <span className="text-xs text-fg-muted">{l.key.slice(0,8)}</span></div>
              <Link className="py-2 text-accent-soft" href={evidenceHref(l.latest.runId,l.latest.ref)}>A · {l.passed}/{l.total} →</Link>
              <Link className="py-2 text-accent-soft" href={evidenceHref(r.latest.runId,r.latest.ref)}>B · {r.passed}/{r.total} →</Link>
              <span>{fmtSigned(delta*100,1)} pp</span>
            </div>)}</div>
        </details>
      </> : <p className="text-sm text-warn">{analysis ? "No common verified task versions. Overall rates cover different work." : "Choose two different groups."}</p>}
    </>}
  </section>;
}
