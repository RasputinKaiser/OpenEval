export interface TaskResult {
  key: string;
  caseId: string;
  passed: number;
  total: number;
  latest: { runId: string; ref: string; sample: number };
}

export type ModelSource = "reported" | "requested" | "legacy" | "missing";

export interface Standing {
  id: string;
  harness: string;
  model: string | null;
  source: ModelSource | null;
  runCount: number;
  latestRunAt: number;
  latestRunId: string;
  attempts: number;
  totalCases: number;
  passed: number;
  failed: number;
  errored: number;
  skipped: number;
  unfinished: number;
  passRate: number | null;
  totalCostUsd: number | null;
  priced: number;
  estimated: number;
  totalDurationMs: number | null;
  timed: number;
  totalTokensIn: number | null;
  totalTokensOut: number | null;
  usage: number;
  avgTokPerSec: number | null;
  throughputCases: number;
  tasks: TaskResult[];
}

export interface Leaderboard {
  scope: { totalRuns: number; includedRuns: number; limit: number };
  harnesses: Standing[];
  models: Standing[];
}

/** Average within each verified contract first, then give each contract one vote. */
export function sharedPerformance(a: Standing, b: Standing) {
  const other = new Map(b.tasks.map((task) => [task.key, task]));
  const shared = a.tasks.flatMap((left) => {
    const right = other.get(left.key);
    if (!right || !left.total || !right.total) return [];
    const rateA = left.passed / left.total, rateB = right.passed / right.total;
    return [{ left, right, rateA, rateB, delta: rateB - rateA }];
  }).sort((x, y) => x.delta - y.delta || x.left.caseId.localeCompare(y.left.caseId));
  const average = (key: "rateA" | "rateB" | "delta") => shared.length
    ? shared.reduce((sum, row) => sum + row[key], 0) / shared.length
    : null;
  return {
    shared, rateA: average("rateA"), rateB: average("rateB"), delta: average("delta"),
    attemptsA: shared.reduce((n, t) => n + t.left.total, 0),
    attemptsB: shared.reduce((n, t) => n + t.right.total, 0),
  };
}
