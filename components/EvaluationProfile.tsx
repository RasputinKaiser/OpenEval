import clsx from "clsx";
import { fmtInt, fmtPct } from "@/lib/format";
import { presentSummaryCost } from "@/lib/cost-display";
import type { RunSummary } from "@/lib/types";

interface Props {
  baseline: { name: string; summary: RunSummary };
  comparison: { name: string; summary: RunSummary };
  visualA: number;
  visualB: number;
}
/** A compact, denominator-honest profile of two runs before the case table. */
export default function EvaluationProfile({ baseline, comparison, visualA, visualB }: Props) {
  const metrics = (summary: RunSummary, visuals: number) => {
    const pct = (value?: number) => summary.total > 0 && value != null ? fmtPct(value, 1) : "—";
    const ci = summary.passAt1Ci95;
    const interval = summary.total && ci ? ` (${fmtPct(ci.lo)}–${fmtPct(ci.hi)})` : "";
    return [
      pct(summary.passRate), pct(summary.passAt1) + interval, pct(summary.passAtK), pct(summary.passPowK),
      presentSummaryCost(summary).value,
      summary.totalDurationMs > 0 && Number.isFinite(summary.totalTokensOut)
        ? (summary.totalTokensOut * 1000 / summary.totalDurationMs).toFixed(1) : "—",
      fmtInt(summary.totalTokensIn), fmtInt(summary.errored), fmtInt(visuals),
    ];
  };
  const a = metrics(baseline.summary, visualA), b = metrics(comparison.summary, visualB);
  const labels = ["Pass rate", "pass@1 (95% CI)", "pass@k", "pass^k", "Cost (USD)", "Output tok/s", "Tokens in", "Errors", "Visual contracts"];
  return (
    <div className="border-t border-bd p-4 grid gap-4 lg:grid-cols-2" data-testid="evaluation-profile">
      <div className="min-w-0">
        <p className="mb-3 text-xs leading-5 text-fg-muted">Saved run summaries can cover different cases and sample budgets. The bars include errors and skipped attempts. Visual contracts describe expected artifacts.</p>
        <OutcomeBar label={baseline.name} summary={baseline.summary} tone="baseline" />
        <OutcomeBar label={comparison.name} summary={comparison.summary} tone="comparison" />
        <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted">
          <Legend color="var(--color-ok)" label="passed" />
          <Legend color="var(--color-err)" label="failed" />
          <Legend color="var(--color-warn)" label="error" />
          <Legend color="var(--color-fg-dim)" label="other" />
        </div>
      </div>
      <table className="w-full text-xs table-fixed break-words">
        <thead><tr><th className="text-left">Metric</th><th className="text-right">A · k={baseline.summary.samples ?? "?"}</th><th className="text-right">B · k={comparison.summary.samples ?? "?"}</th></tr></thead>
        <tbody>{labels.map((label, i) => <tr key={label} className="border-t border-bd">
          <th scope="row" className="py-2 font-normal text-left text-fg-muted">{label}</th>
          <td className="text-right tabular-nums">{a[i]}</td><td className="text-right tabular-nums">{b[i]}</td>
        </tr>)}</tbody>
      </table>
    </div>
  );
}

function OutcomeBar({ label, summary, tone }: { label: string; summary: RunSummary; tone: "baseline" | "comparison" }) {
  const total = Math.max(summary.total, 1);
  const other = Math.max(0, summary.total - summary.passed - summary.failed - summary.errored);
  const segments = [
    { label: "passed", count: summary.passed, color: "var(--color-ok)" },
    { label: "failed", count: summary.failed, color: "var(--color-err)" },
    { label: "error", count: summary.errored, color: "var(--color-warn)" },
    { label: "other", count: other, color: "var(--color-fg-dim)" },
  ];
  return (
    <div className="mb-3 last:mb-0">
      <div className="mb-1 flex items-center justify-between gap-3 text-[11px]"><span className="min-w-0 truncate font-medium">{label}</span><span className={clsx("mono tabular-nums", tone === "comparison" ? "text-accent-soft" : "text-fg-muted")}>{summary.passed}/{summary.total} passed</span></div>
      <div className="flex h-5 min-w-0 overflow-hidden rounded border border-bd-subtle bg-bg-elev" role="img" aria-label={`${label}: ${segments.filter((s) => s.count > 0).map((s) => `${s.count} ${s.label}`).join(", ") || "no cases"}`}>
        {segments.map((segment) => segment.count > 0 ? <div key={segment.label} title={`${segment.count} ${segment.label}`} style={{ width: `${(segment.count / total) * 100}%`, background: segment.color, opacity: segment.label === "other" ? 0.45 : 0.82 }} /> : null)}
      </div>
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return <span className="inline-flex items-center gap-1"><span className="size-1.5 rounded-sm" style={{ background: color }} />{label}</span>;
}
