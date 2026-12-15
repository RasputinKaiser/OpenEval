"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import clsx from "clsx";
import { ArrowLeftRight, ChevronDown, GitCompareArrows, Loader2, RefreshCw } from "lucide-react";
import {
  evidenceHref, exclusions, outcomes, regressionSignals, sampleKey,
  type Attempt, type ComparisonRun, type ComparisonSnapshot, type ReviewFilter,
} from "@/lib/comparison";
import { fmtDateTime, fmtSigned, fmtUsd } from "@/lib/format";
import PageHeader from "./PageHeader";
import EvaluateNav from "./EvaluateNav";
import RegressionSignals from "./RegressionSignals";
import { CompareCharts } from "./CompareCharts";
import {comparisonKey,transitionKey} from "@/lib/comparison-analysis";
import ExperimentPanel from "./ExperimentPanel";
import ComparisonReview from "./ComparisonReview";
import EvaluationProfile from "./EvaluationProfile";
import VisualComparisonStage from "./VisualComparisonStage";

interface Props { runs: ComparisonRun[]; initialA?: string; initialB?: string; }

export default function CompareClient({ runs, initialA, initialB }: Props) {
  const params = useSearchParams();
  const a = params.get("a") ?? initialA ?? "";
  const b = params.get("b") ?? initialB ?? "";
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<ComparisonSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (a && b && (!params.has("a") || !params.has("b"))) {
      const url = new URL(window.location.href);
      url.searchParams.set("a", a);
      url.searchParams.set("b", b);
      window.history.replaceState(null, "", url);
    }
  }, [a, b, params]);

  const changePair = (left: string, right: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("a", left);
    url.searchParams.set("b", right);
    for (const key of ["outcome", "category", "q", "signal"]) url.searchParams.delete(key);
    window.history.replaceState(null, "", url);
  };

  useEffect(() => {
    setSnapshot(null);
    setLoadError(null);
    setLoading(false);
    if (!a || !b || a === b) return;
    const controller = new AbortController();
    setLoading(true);
    fetch("/api/runs/compare?" + new URLSearchParams({ a, b }), { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(response.status === 404 ? "A selected run is unavailable." : `Request failed (HTTP ${response.status}).`);
        const data: ComparisonSnapshot = await response.json();
        if (data.a.id !== a || data.b.id !== b) throw new Error("Unexpected run IDs in the comparison.");
        if (!controller.signal.aborted) setSnapshot(data);
      })
      .catch((error) => { if (!controller.signal.aborted) setLoadError(String(error.message ?? error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [a, b, revision]);

  // Guard the render before the fetch effect runs, including browser navigation.
  const current = snapshot?.a.id === a && snapshot.b.id === b ? snapshot : null;
  const refresh = () => setRevision((r) => r + 1);
  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto">
      <PageHeader icon={GitCompareArrows} title="Compare runs" subtitle="Find changes in matched attempts, inspect grader results and plan a focused rerun."
        actions={a && b && a !== b && <button type="button" className="inline-flex items-center gap-2 text-xs min-h-11 rounded-md px-3 border border-bd hover:bg-bg-elev disabled:opacity-50" disabled={loading} onClick={refresh}>
          <RefreshCw aria-hidden="true" className="size-3.5" /> Refresh
        </button>} />
      <EvaluateNav />
      {runs.length >= 2 && (
        <div className="card p-4 mb-4">
          <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-x-3 gap-y-1 items-center">
            <RunSelect label="Baseline A" value={a} onChange={(next) => changePair(next, b)} runs={runs} current={current?.a} />
            <button type="button" aria-label="Swap baseline and comparison" title="Swap baseline and comparison"
              className="justify-self-center grid place-items-center size-11 text-fg-muted hover:text-accent-soft hover:bg-bg-elev rounded-md" onClick={() => changePair(b, a)}>
              <ArrowLeftRight aria-hidden="true" className="size-4 rotate-90 md:rotate-0" />
            </button>
            <RunSelect label="Comparison B" value={b} onChange={(next) => changePair(a, next)} runs={runs} current={current?.b} />
          </div>
          {current && current.a.createdAt > current.b.createdAt && <p className="mt-3 text-xs text-warn">Baseline A is newer than B. Swap the runs to review changes in chronological order.</p>}
          {(current?.a.status === "running" || current?.b.status === "running") && <p className="mt-3 text-xs text-warn">A run is still in progress. Refresh for the latest recorded samples.</p>}
        </div>
      )}
      {runs.length === 0 && <section className="card p-8 text-center text-sm">No runs to compare yet. <Link href="/runs/new" className="text-accent-soft">Start your first run →</Link></section>}
      {runs.length === 1 && <section className="card p-8 text-center text-sm">Only one run so far. <Link href="/runs/new" className="text-accent-soft">Start a second run →</Link></section>}
      {runs.length >= 2 && (!a || !b) && <p className="card p-6 text-center text-sm text-fg-muted">Select a baseline and a comparison run.</p>}
      {a && a === b && <p className="card p-6 text-center text-sm text-fg-muted">Select two different runs to compare outcomes.</p>}
      {loading && <div role="status" aria-live="polite" className="text-sm text-fg-muted mb-4 flex items-center gap-2"><Loader2 className="size-3.5 animate-spin" /> Loading diff…</div>}
      {loadError && <div role="alert" className="card p-4 text-sm text-err">Couldn&apos;t load the diff. {loadError} <button type="button" className="min-h-11 underline px-3" onClick={refresh}>Retry</button></div>}
      {current && <Results snapshot={current} />}
    </div>
  );
}

function RunSelect({ label, value, onChange, runs, current }: {
  label: string; value: string; onChange: (id: string) => void; runs: ComparisonRun[]; current?: ComparisonRun;
}) {
  const id = label === "Baseline A" ? "compare-baseline-a" : "compare-comparison-b";
  const selected = current ?? runs.find((r) => r.id === value);
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-[11px] uppercase tracking-[0.12em] text-fg-muted">{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="mt-1.5 min-h-11 w-full px-3 py-2 text-sm bg-bg border border-bd rounded-md outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent">
        <option value="">Select run…</option>
        {value && !selected && <option value={value}>Unavailable run ({value})</option>}
        {runs.map((run) => <option key={run.id} value={run.id}>{run.name} ({run.id}){run.model ? ` · ${run.model}` : ""}</option>)}
      </select>
      {selected && <div className="mt-1.5 break-words text-xs text-fg-muted">
        <Link className="hover:underline text-accent-soft" href={`/runs/${encodeURIComponent(selected.id)}`}>{selected.status}</Link> · {fmtDateTime(selected.createdAt)} UTC{selected.harness && ` · ${selected.harness}`}
      </div>}
    </div>
  );
}

function Results({ snapshot }: { snapshot: ComparisonSnapshot }) {
  const params = useSearchParams();
  const [query, setQuery] = useState(params.get("q")?.slice(0, 160) ?? "");
  const category = params.get("category") ?? "";
  const outcome = params.get("outcome") ?? "";
  const view: ReviewFilter = Object.hasOwn(outcomes, outcome) ? outcome as ReviewFilter : "all";
  const { rows, a, b } = snapshot;
  const [limit, setLimit] = useState(50);
  const [expanded, setExpanded] = useState<string | null>(null);

  const update = (changes: Record<string, string>) => {
    if (changes.q != null) setQuery(changes.q);
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(changes)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    window.history.replaceState(null, "", url);
    setLimit(50);
    setExpanded(null);
  };

  const scoped = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => (!category || category === r.category) &&
      (!q || r.caseName.toLowerCase().includes(q) || r.caseId.toLowerCase().includes(q)));
  }, [category, query, rows]);
  const signal = view === "regression" ? params.get("signal") ?? "" : "";
  const signals = new Map<string, number>();
  const chartRows = scoped.filter(row=>row.outcome!=="excluded").map(({caseId,caseName,sample,a:[left],b:[right]})=>({
    caseId,caseName,sample,aStatus:left.status,bStatus:right.status,aCost:left.cost,bCost:right.cost,
    aCostSource:left.costSource??undefined,bCostSource:right.costSource??undefined,
    aTokPerSec:left.rate,bTokPerSec:right.rate,aTurns:left.turns,bTurns:right.turns
  }));
  const cell=params.get("transition"), sample=params.get("pair");
  const chartKeys = cell||sample ? new Set(chartRows.filter(r=>cell?transitionKey(r)===cell:comparisonKey(r)===sample).map(comparisonKey)):null;
  const visible = scoped.filter((row) => {
    if(chartKeys && !chartKeys.has(comparisonKey(row)))return false;
    if (view === "all") return true;
    if (row.outcome !== view) return false;
    if (view !== "regression") return true;
    const kinds = regressionSignals(row);
    for (const kind of kinds) signals.set(kind, (signals.get(kind) ?? 0) + 1);
    return !signal || kinds.includes(signal);
  });
  const visualRows = useMemo(() => rows.flatMap((row) => {
    const left = row.a.length === 1 ? row.a[0] : null;
    const right = row.b.length === 1 ? row.b[0] : null;
    if (!left?.artifacts.length && !right?.artifacts.length) return [];
    return [{
      caseId: row.caseId, sample: row.sample, caseName: row.caseName, category: row.category,
      aCaseRef: left?.ref ?? null, bCaseRef: right?.ref ?? null,
      aStatus: left?.status ?? null, bStatus: right?.status ?? null,
      aVisualArtifacts: left?.artifacts ?? [], bVisualArtifacts: right?.artifacts ?? [],
    }];
  }), [rows]);

  if (!rows.length) return <p className="card p-6 text-center text-sm text-fg-muted">Neither run has recorded attempts yet.</p>;
  return (
    <>
      <ComparisonReview {...{ snapshot, scoped, visible, view, category, query, signal, signals, update }} />
      {chartRows.length>0 && <CompareCharts rows={chartRows} onTransition={transition=>update({transition,pair:"",outcome:""})} onCase={pair=>update({pair,transition:"",outcome:""})}/>}
      {chartKeys && <button className="analysis-control" onClick={()=>update({transition:"",pair:""})}>Clear chart filter · {visible.length} matching samples</button>}
      <details className="my-4"><summary className="analysis-control cursor-pointer">Save and review experiments</summary>
        <ExperimentPanel key={a.id+"/"+b.id} baselineRunId={a.id} candidateRunId={b.id} baselineName={a.name} candidateName={b.name} sharedCohort={chartRows}/>
      </details>
      <RegressionSignals rows={visible} inspect={q=>update({q})}/>
      {!visible.length ? <p className="card p-6 text-sm text-center text-fg-muted">No samples match these filters.</p> : (
        <section className="card mb-4 overflow-hidden" aria-label="Sample evidence">
          <div className="text-xs text-fg-muted px-4 py-3 flex flex-wrap justify-between gap-2">
            <span>Expand a case to inspect graders. Select a status to open the recorded attempt.</span>
            <span>Δ = B − A · <span className="md:hidden">Swipe for metrics · </span>— unavailable</span>
          </div>
          <div className="chart-scroll-well overflow-x-auto pb-1" role="region" tabIndex={0} aria-label="Scrollable comparison table">
            <table className="w-full text-sm">
              <caption className="sr-only">Per-case comparison. Deltas use matched samples only.</caption>
              <thead className="text-xs text-fg-muted bg-bg-elev border-y border-bd">
                <tr>
                  <th scope="col" className="sticky left-0 z-[1] bg-bg-elev text-left px-4 py-3 font-medium">Case / sample</th>
                  {["A", "B", "Output tok/s Δ", "Cost (USD) Δ", "Turns Δ"].map((title, index) => <th key={title} scope="col"
                    className={clsx("whitespace-nowrap px-3 py-3 font-medium", index < 2 ? "text-left" : "text-right")}>{title}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-bd">
                {visible.slice(0, limit).map((row, index) => {
                  const key = sampleKey(row.caseId, row.sample);
                  const open = expanded === key;
                  const detailsId = "attempts-" + index;
                  const name = row.caseName + " sample " + row.sample;
                  const matched = row.outcome !== "excluded";
                  return (
                    <Fragment key={key}>
                      <tr className={open ? "bg-bg-elev" : undefined}>
                        <th scope="row" className="sticky left-0 z-[1] bg-bg-subtle text-left font-normal">
                          <button type="button" aria-expanded={open} aria-controls={open ? detailsId : undefined}
                            onClick={() => setExpanded(open ? null : key)}
                            className="flex gap-2 text-left items-center px-3 py-2.5 min-h-11 hover:bg-bg-elev w-full">
                            <ChevronDown aria-hidden="true" className={clsx("size-4 shrink-0 text-fg-muted", open && "rotate-180")} />
                            <span className="block min-w-0 w-32 sm:w-56 lg:w-64">
                              <span className="block truncate font-medium" title={row.caseName}>{row.caseName}</span>
                              <span className="block text-xs text-fg-muted mt-0.5">Sample {row.sample} · <span className={clsx(
                                row.outcome === "regression" && "text-err", row.outcome === "improvement" && "text-ok",
                                row.outcome === "failed" && "text-warn",
                              )}>{row.exclusion ? exclusions[row.exclusion] : row.outcome === "regression" ? "Regression" : row.outcome === "improvement" ? "Improvement" : outcomes[row.outcome]}</span></span>
                            </span>
                          </button>
                        </th>
                        <td className="px-3"><StatusLink runId={a.id} attempts={row.a} caseName={name} side="baseline A" /></td>
                        <td className="px-3"><StatusLink runId={b.id} attempts={row.b} caseName={name} side="comparison B" /></td>
                        {(["rate", "cost", "turns"] as const).map((field) => (
                          <td key={field} className="px-3 text-right text-xs mono">
                            {matched ? <MetricDelta a={row.a[0][field]} b={row.b[0][field]} label={field}
                              estimated={field === "cost" && (row.a[0].costSource === "inferred" || row.b[0].costSource === "inferred")} />
                              : <span aria-label="Excluded from comparison" className="text-fg-muted">—</span>}
                          </td>
                        ))}
                      </tr>
                      {open && <tr id={detailsId}><td colSpan={6} className="bg-bg">
                        <div className="sticky left-0 p-4 w-[calc(100vw-2.5rem)] md:w-auto max-w-full text-xs">
                          <h3 className="font-medium break-words">{row.caseName} · {row.caseId} · {row.category} · sample {row.sample}</h3>
                          {row.exclusion && <p className="mt-2 text-warn">Excluded · {exclusions[row.exclusion]}{row.changes.length > 0 && " (" + row.changes.join(", ") + ")"}</p>}
                          <div className="grid gap-4 mt-3 sm:grid-cols-2">
                            <Evidence run={a.id} side="Baseline A" attempts={row.a} />
                            <Evidence run={b.id} side="Comparison B" attempts={row.b} />
                          </div>
                        </div>
                      </td></tr>}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {limit < visible.length && <button type="button" className="w-full min-h-11 text-xs text-accent-soft border-t border-bd"
            onClick={() => setLimit(limit + 50)}>Show more · {limit} of {visible.length} displayed</button>}
        </section>
      )}
      {a.summary && b.summary && <details className="card mb-4" aria-label="Outcome profile">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Whole-run profile · before matching and filters</summary>
        <EvaluationProfile baseline={{ name: a.name, summary: a.summary }} comparison={{ name: b.name, summary: b.summary }}
          visualA={visualRows.filter((r) => r.aVisualArtifacts.length).length}
          visualB={visualRows.filter((r) => r.bVisualArtifacts.length).length} />
      </details>}
      {visualRows.length > 0 && <VisualComparisonStage baseline={a} comparison={b} rows={visualRows} />}
    </>
  );
}

function StatusLink({ runId, attempts, caseName, side }: { runId: string; attempts: Attempt[]; caseName: string; side: string }) {
  if (attempts.length !== 1) return <span className="text-xs text-fg-muted">{attempts.length ? attempts.length + " records" : "Absent"}</span>;
  const { status, ref } = attempts[0];
  return <Link href={evidenceHref(runId, ref)} prefetch={false} aria-label={`Open ${caseName} in ${side}, ${status}`}
    className={clsx("inline-flex items-center min-h-11 min-w-11 text-xs hover:underline font-medium",
      status === "passed" ? "text-ok" : status === "failed" ? "text-err" : status === "error" ? "text-warn" : "text-fg-muted")}>{status}</Link>;
}

function MetricDelta({ a, b, label, estimated }: { a: number | null; b: number | null; label: "rate" | "cost" | "turns"; estimated: boolean }) {
  if (a == null || b == null) {
    const missing = a == null && b == null ? "both runs" : a == null ? "baseline A" : "comparison B";
    const detail = `Not comparable: ${label} evidence is missing on ${missing}.`;
    return <span className="text-fg-muted" title={detail} aria-label={detail}>—</span>;
  }
  const delta = b - a;
  const good = label === "rate" ? delta > 0 : delta < 0;
  return <span className={delta === 0 ? "text-fg-muted" : good ? "text-ok" : "text-err"}
    title={`${a} → ${b}${estimated ? " · includes estimated cost" : ""}`}>
    {estimated && "~"}{fmtSigned(delta, label === "rate" ? 1 : label === "cost" ? 4 : 0)}
  </span>;
}

function Evidence({ run, side, attempts }: { run: string; side: string; attempts: Attempt[] }) {
  return <div className="min-w-0 space-y-2">
    <h4 className="text-fg-muted">{side}</h4>
    {!attempts.length && <p>No recorded attempt.</p>}
    {attempts.map((item) => <div key={item.ref} className="break-words leading-5">
      <Link href={evidenceHref(run, item.ref)} className="inline-flex min-h-11 items-center text-accent-soft hover:underline">Open {item.status} attempt →</Link>
      {item.budgetExceeded && <span className="ml-2 text-warn">Budget exceeded</span>}
      <div className="text-fg-muted">{item.model ?? "Model unavailable"} · {item.durationMs == null ? "Time unavailable" : item.durationMs + " ms"} · {item.cost == null ? "Cost unavailable" : (item.costSource === "inferred" ? "~" : "") + fmtUsd(item.cost)}</div>
      {!item.checks.length && <p>No verified grader list.</p>}
      {item.checks.map((check, i) => <div key={i} className="flex justify-between gap-2 border-t border-bd py-1 mt-1">
        <span className="mono">{i + 1}. {check.kind}{check.judge && <span className="block text-fg-muted">{check.judge}</span>}</span>
        <span className={check.result === "passed" ? "text-ok" : check.result === "failed" ? "text-err" : "text-fg-muted"}>{check.result}</span>
      </div>)}
    </div>)}
  </div>;
}
