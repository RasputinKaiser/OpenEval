"use client";

import { ArrowRight, Download, ListRestart, Search } from "lucide-react";
import Link from "next/link";
import clsx from "clsx";
import { exportJson } from "@/lib/export";
import { fmtInt, fmtPct, fmtSigned } from "@/lib/format";
import {
  comparisonReport, outcomes, rerunPlan, summarizePairs, type ComparisonRow,
  type ComparisonSnapshot, type ReviewFilter,
} from "@/lib/comparison";

const filters = Object.keys(outcomes) as (keyof typeof outcomes)[];
const colors = {
  regression: "var(--color-err)", improvement: "var(--color-ok)",
  failed: "var(--color-warn)", passed: "var(--color-accent-soft)", excluded: "var(--color-fg-muted)",
};

interface Props {
  snapshot: ComparisonSnapshot;
  scoped: ComparisonRow[];
  visible: ComparisonRow[];
  view: ReviewFilter;
  category: string;
  query: string;
  signal: string;
  signals: Map<string, number>;
  update: (changes: Record<string, string>) => void;
}

export default function ComparisonReview({ snapshot, scoped, visible, view, query, category, signal, signals, update }: Props) {
  const { counts, matched, cases, passedA, passedB, deltaPoints, costPairs, costA, costB, estimated } = summarizePairs(scoped);
  const categories = [...new Set(snapshot.rows.map((r) => r.category))].sort();
  const plan = rerunPlan(visible, snapshot.b);
  const amount = costA == null || costB == null ? null : costB - costA;
  const active = !!query || !!category || view !== "all";
  return (
    <section className="card overflow-hidden mb-4" aria-labelledby="paired-review">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-bd">
        <h2 id="paired-review" className="text-sm font-semibold">Matched outcomes</h2>
        <div className="flex flex-wrap gap-2 w-full sm:w-auto">
          <label className="relative flex-1 min-w-0">
            <Search className="absolute left-3 top-3.5 size-4 text-fg-muted" aria-hidden="true" />
            <input type="search" aria-label="Search cases" placeholder="Find a case…" maxLength={160} value={query}
              className="w-full min-h-11 rounded-md border border-bd bg-bg pl-9 pr-2 text-sm sm:w-52"
              onChange={(e) => update({ q: e.target.value })} />
          </label>
          <select aria-label="Filter by category" className="min-h-11 max-w-full rounded-md border border-bd bg-bg px-2 text-xs"
            value={category} onChange={(e) => update({ category: e.target.value })}>
            <option value="">All categories</option>
            {categories.map((name) => <option key={name} value={name}>{name}</option>)}
            {category && !categories.includes(category) && <option value={category}>{category} (unavailable)</option>}
          </select>
        </div>
      </div>
      <div className="p-4">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] items-center">
          <div>
            <div className="text-xs text-fg-muted">Pass rate on matched samples</div>
            {deltaPoints === null ? <div className="mt-2 font-medium">No comparable samples</div> : (
              <div className="flex flex-wrap gap-2 items-center mt-1 tabular-nums">
                <strong className="text-xl font-medium text-fg-muted">{fmtPct(passedA / matched, 1)}</strong>
                <ArrowRight aria-hidden="true" className="size-4 text-fg-muted" />
                <strong className="text-xl font-semibold">{fmtPct(passedB / matched, 1)}</strong>
                <span className={clsx("text-sm font-medium", deltaPoints > 0 ? "text-ok" : deltaPoints < 0 ? "text-err" : "text-fg-muted")}>
                  {fmtSigned(deltaPoints, 1)} pp
                </span>
              </div>
            )}
            <p className="mt-1 text-xs text-fg-muted leading-5">
              {fmtInt(matched)} of {fmtInt(scoped.length)} {scoped.length === 1 ? "sample" : "samples"} matched · {fmtInt(cases)} {cases === 1 ? "case" : "cases"}
            </p>
          </div>
          <div>
            <div className="flex justify-between gap-3 mb-2 text-xs text-fg-muted">
              <span>Outcome changes</span>
              <span className="tabular-nums">{matched ? `${fmtInt(passedA)} → ${fmtInt(passedB)} passed` : "No matched results"}</span>
            </div>
            <div role="img" aria-label={filters.map((key) => outcomes[key] + " " + counts[key]).join(", ")}
              className="flex h-5 rounded overflow-hidden bg-bg-elev">
              {filters.map((key) => counts[key] > 0 && <span key={key} style={{
                width: (100 * counts[key] / scoped.length) + "%", backgroundColor: colors[key],
                backgroundImage: key === "excluded" ? "repeating-linear-gradient(120deg, transparent 0 3px, var(--color-bg-subtle) 3px 6px)" : undefined,
              }} />)}
            </div>
            <div className="mt-2 text-xs text-fg-muted">
              {amount == null ? "Cost change unavailable" : <span className="text-fg">{estimated ? "Estimated cost" : "Measured cost"} Δ {amount < 0 ? "−" : amount > 0 ? "+" : ""}${Math.abs(amount).toFixed(4)}</span>}
              {" · "}{costPairs}/{matched} {matched === 1 ? "match" : "matches"} priced on both sides
            </div>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2" role="group" aria-label="Filter by outcome">
          {(["all", ...filters] as const).map((key) => (
            <button key={key} type="button" aria-pressed={view === key} onClick={() => update({ outcome: key === "all" ? "" : key, signal: "" })}
              className={clsx("flex gap-2 items-center min-h-11 rounded-md border px-2.5 text-xs", view === key
                ? "border-accent bg-bg-elev font-medium" : "border-bd hover:bg-bg-elev")}>
              {key !== "all" && <span aria-hidden="true" className="size-2 shrink-0 rounded-sm" style={{ background: colors[key] }} />}
              {key === "all" ? "All samples" : outcomes[key]}
              <span className="ml-auto mono">{fmtInt(key === "all" ? scoped.length : counts[key])}</span>
            </button>
          ))}
        </div>
        {view === "regression" && (signals.size > 0 || signal) && (
          <div className="border-t border-bd mt-3 pt-3">
            <div className="text-xs font-medium">New failures in B</div>
            <p className="mt-1 text-xs text-fg-muted">Each count covers distinct regressed samples. One sample can have several failed checks.</p>
            <div className="flex flex-wrap items-center gap-2 mt-2">
              {[...signals].sort((a, b) => b[1] - a[1]).map(([kind, count]) => (
                <button key={kind} type="button" aria-pressed={signal === kind}
                  onClick={() => update({ signal: signal === kind ? "" : kind })}
                  className={clsx("text-xs min-h-11 px-3 rounded-md border hover:bg-bg-elev", signal === kind ? "border-accent text-accent-soft" : "border-bd")}>
                  {kind} · {count}
                </button>
              ))}
              {signal && <button type="button" className="text-xs text-accent-soft min-h-11" onClick={() => update({ signal: "" })}>Show all regressions</button>}
            </div>
          </div>
        )}
        <details className="text-xs text-fg-muted leading-5 mt-2">
          <summary className="cursor-pointer py-2 w-fit">How matching works</summary>
          <p>Each sample counts once. The pass rate difference is in percentage points (pp). A match needs the same case ID, sample index, saved task and grading rules, complete grader results and two pass or fail outcomes. Rubric judges must agree on source, model and effort. Budget breaches count as recorded failures.</p>
          <p className="mt-1">Search and category narrow the summary. Outcome buttons filter the list below. Sample numbers identify recorded attempts, starting at zero. They do not establish shared randomness, identical fixture contents or a cause for a change.</p>
        </details>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-bd px-4 py-2">
        <div className="flex flex-wrap items-center gap-3">
          <span role="status" aria-live="polite" className="text-sm tabular-nums">{fmtInt(visible.length)} {visible.length === 1 ? "sample" : "samples"} selected by filters</span>
          {active && <button type="button" className="min-h-11 text-xs text-accent-soft" onClick={() => update({ outcome: "", q: "", category: "", signal: "" })}>Clear filters</button>}
        </div>
        {!!visible.length && <div className="flex items-center flex-wrap gap-3">
          <button type="button" className="inline-flex min-h-11 gap-1.5 items-center text-xs text-fg-muted hover:text-fg" onClick={() => exportJson("openeval-comparison.json", comparisonReport(snapshot, visible))}>
            <Download aria-hidden="true" className="size-4" /> Export JSON
          </button>
          {plan ? <Link href={plan.href} prefetch={false} className="inline-flex min-h-11 gap-1.5 items-center px-3 border border-bd rounded-md text-xs font-medium text-accent-soft hover:bg-bg-elev">
            <ListRestart aria-hidden="true" className="size-4" /> Plan rerun · {plan.count} {plan.count === 1 ? "case" : "cases"}
          </Link> : <span className="text-xs text-fg-muted">Narrow the list to plan a rerun.</span>}
        </div>}
      </div>
    </section>
  );
}
