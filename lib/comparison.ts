import type { RunCaseRecord, RunRecord, RunSummary } from "./types";

export const outcomes = {
  regression: "Regressions",
  improvement: "Improvements",
  failed: "Failed both",
  passed: "Passed both",
  excluded: "Excluded",
} as const;
export type Outcome = keyof typeof outcomes;
export type ReviewFilter = Outcome | "all";

export const exclusions = {
  duplicate: "Duplicate sample",
  invalid: "Invalid sample",
  absent: "One run only",
  error: "Execution or grader error",
  skipped: "Skipped",
  unfinished: "Unfinished",
  definition: "Unverified definition",
  changed: "Case changed",
  grades: "Incomplete grader evidence",
  judge: "Unverified judge",
  differentJudge: "Judge changed",
} as const;

export interface Attempt {
  ref: string;
  status: RunCaseRecord["status"];
  model: string | null;
  budgetExceeded: boolean;
  checks: { kind: string; judge?: string; result: "passed" | "failed" | "error" | "unknown" }[];
  cost: number | null;
  costSource: "measured" | "inferred" | null;
  rate: number | null;
  turns: number | null;
  durationMs: number | null;
  artifacts: string[];
}

export interface ComparisonRow {
  caseId: string;
  caseName: string;
  category: string;
  sample: number;
  a: Attempt[];
  b: Attempt[];
  outcome: Outcome;
  exclusion: keyof typeof exclusions | null;
  changes: string[];
}

export interface ComparisonRun {
  id: string;
  name: string;
  status: RunRecord["status"];
  model?: string;
  harness?: string;
  createdAt: number;
  passRate: number | null;
}

export interface ComparisonSnapshot {
  a: ComparisonRun & { summary: RunSummary | null };
  b: ComparisonRun & { summary: RunSummary | null };
  rows: ComparisonRow[];
}

export function sampleKey(caseId: string, sample: number) {
  return JSON.stringify([caseId, sample]);
}

export function summarizePairs(rows: ComparisonRow[]) {
  const counts = { regression: 0, improvement: 0, failed: 0, passed: 0, excluded: 0 };
  const cases = new Set<string>();
  let costPairs = 0, costA = 0, costB = 0, estimated = false;
  for (const row of rows) {
    counts[row.outcome]++;
    if (row.outcome === "excluded") continue;
    cases.add(row.caseId);
    const a = row.a[0], b = row.b[0];
    if (a.cost == null || b.cost == null) continue;
    costPairs++;
    costA += a.cost;
    costB += b.cost;
    estimated ||= a.costSource === "inferred" || b.costSource === "inferred";
  }
  const matched = rows.length - counts.excluded;
  return {
    counts, matched, cases: cases.size,
    passedA: counts.passed + counts.regression,
    passedB: counts.passed + counts.improvement,
    deltaPoints: matched ? 100 * (counts.improvement - counts.regression) / matched : null,
    costPairs, estimated, costA: costPairs ? costA : null, costB: costPairs ? costB : null,
  };
}

export function evidenceHref(run: string, ref: string) {
  return `/runs/${encodeURIComponent(run)}/case/${encodeURIComponent(ref)}`;
}

// New Run accepts comma-delimited IDs. Never turn a single unusual historical
// ID into a different selection or silently drop part of a large selection.
export function rerunPlan(rows: ComparisonRow[], run: ComparisonRun) {
  const ids = [...new Set(rows.map((r) => r.caseId))];
  if (!ids.length || ids.some((id) => !id || id.trim() !== id || id.includes(","))) return null;
  const params = new URLSearchParams({ caseIds: ids.join(","), fromCompare: run.id });
  if (run.harness) {
    params.set("harness", run.harness);
    if (run.model) params.set("model", run.model);
  }
  const href = "/runs/new?" + params;
  return href.length <= 7500 ? { href, count: ids.length } : null;
}

// Use an explicit allowlist. Exports omit case/run names, artifact paths,
// free-text search, prompts, tool payloads, grader details and responses.
export function comparisonReport(snapshot: ComparisonSnapshot, visible: ComparisonRow[]) {
  const attempts = (run: string, items: Attempt[]) => items.map((item) => ({
    href: evidenceHref(run, item.ref), status: item.status, budgetExceeded: item.budgetExceeded,
    checks: item.checks.map(({ kind, result }) => ({ kind, result })), costUsd: item.cost, costSource: item.costSource,
    outputTokensPerSecond: item.rate, turns: item.turns, durationMs: item.durationMs,
  }));
  return {
    schema: "openeval.comparison.v1",
    baseline: snapshot.a.id, comparison: snapshot.b.id, sampleIndexBase: 0,
    totalRows: snapshot.rows.length, selectedRows: visible.length,
    selectedSummary: summarizePairs(visible),
    rows: visible.map((r) => ({
      caseId: r.caseId, sample: r.sample, outcome: r.outcome, exclusion: r.exclusion,
      changes: r.changes, a: attempts(snapshot.a.id, r.a), b: attempts(snapshot.b.id, r.b),
    })),
  };
}

// Multiple checks can flip within one attempt. Count a given kind only once
// per regression, and never infer a cause from a coincident change.
export function regressionSignals(row: ComparisonRow): string[] {
  if (row.outcome !== "regression") return [];
  const a = row.a[0], b = row.b[0];
  const signals = new Set<string>();
  for (const [i, check] of b.checks.entries()) {
    if (a.checks[i]?.result === "passed" && check.result === "failed") signals.add(check.kind);
  }
  if (b.budgetExceeded && !a.budgetExceeded) signals.add("Budget exceeded");
  return signals.size ? [...signals] : ["No new failed check"];
}
