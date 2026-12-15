"use client";

import { useState } from "react";
import { fmtInt, fmtPct } from "@/lib/format";

type Month = { at: number; total: number; judged: number; heuristic: number; unavailable: number };

/** The trend's blind spots stay visible beside its scored observations. */
export default function TimelineCoverage({ months }: { months: Month[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!months.length) return null;
  const shown = months.slice(expanded ? -12 : -6);
  return (
    <div className="timeline-coverage mt-4 border-t border-bd-subtle pt-4" aria-label="Outcome evidence coverage by month">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-fg">Signal coverage by month</h3>
          <p className="mt-1 text-xs text-fg-muted">All top-level sessions. A gap in evidence is not an outcome of zero.</p>
        </div>
        {months.length > 6 && <button type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} className="min-h-10 rounded-md border border-bd px-3 text-xs text-fg-muted hover:bg-bg-elev focus-visible:ring-2 focus-visible:ring-accent">{expanded ? "Last 6 months" : "Last 12 months"}</button>}
      </div>
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted" aria-label="Coverage legend">
        <span>Reviewed <span className="inline-block h-2 w-4 rounded-sm bg-accent" aria-hidden /></span>
        <span>Rule-based <span className="inline-block h-2 w-4 rounded-sm bg-fg-muted" aria-hidden /></span>
        <span>No signal <span className="inline-block h-2 w-4 rounded-sm bg-bg-elev" aria-hidden /></span>
      </div>
      <ul className="space-y-1">
        {shown.map((month) => {
          const label = new Date(month.at).toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" });
          const coverage = month.total ? (month.judged + month.heuristic) / month.total : 0;
          const description = `${label}: ${fmtInt(month.total)} sessions; ${fmtInt(month.judged)} reviewed, ${fmtInt(month.heuristic)} rule-based, ${fmtInt(month.unavailable)} with no signal (${fmtPct(coverage)} coverage)`;
          return (
            <li key={month.at} className="timeline-coverage-row grid min-h-9 items-center gap-3 text-xs" title={description} aria-label={description}>
              <span className="text-fg-muted">{label}</span>
              <div className="flex h-2.5 overflow-hidden rounded-sm bg-bg-elev" aria-hidden>
                <span className="h-full bg-accent" style={{ width: `${month.total ? month.judged / month.total * 100 : 0}%` }} />
                <span className="h-full bg-fg-muted" style={{ width: `${month.total ? month.heuristic / month.total * 100 : 0}%` }} />
              </div>
              <span className="mono text-right tabular-nums text-fg">{fmtPct(coverage)}</span>
              <span className="mono text-right tabular-nums text-fg-muted">{fmtInt(month.total)} <span className="font-sans">sessions</span></span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
