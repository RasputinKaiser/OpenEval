import test from "node:test";
import assert from "node:assert/strict";
import { compareRuns } from "../lib/compare-runs";
import { comparisonReport, regressionSignals, rerunPlan, summarizePairs, type ComparisonSnapshot } from "../lib/comparison";
import type { GraderSpec, RunCaseRecord, RunnerResult } from "../lib/types";

function attempt(status: RunCaseRecord["status"], sample = 0, id = "task", spec: GraderSpec = { type: "regex_match", pattern: "private-value" }): RunCaseRecord {
  const passed = status === "passed";
  const name = "private-name";
  return {
    id: `${id}-${sample}-${status}`, run_id: "example", status, sample, case_id: id, category: "reasoning",
    case_name: name, workdir_path: "private-dir", transcript_path: null,
    started_at: null, ended_at: null, runner_kind: "headless", error_msg: null,
    runner_result: null, evaluation: null,
    case_def: { id, name, category: "reasoning", graders: [spec], prompt: "private-prompt" },
    grader_result: {
      passed, passRatio: Number(passed), durationMs: 10,
      results: [{ spec, passed, score: Number(passed), durationMs: 10, detail: "private-detail" }],
    },
  };
}

function withMetrics(row: RunCaseRecord, costUsd: number, costSource: RunnerResult["usage"]["costSource"]) {
  row.runner_result = {
    durationMs: 2000, numTurns: 0,
    usage: { inputTokens: 1, outputTokens: 0, cacheCreateTokens: 0, cacheReadTokens: 0, costUsd, costSource },
    finalText: "private-text", model: "private-model",
  } as RunnerResult;
  return row;
}

test("every status transition requires two graded outcomes to count as a change", () => {
  const statuses = ["passed", "failed", "error", "skipped", "pending", "running", "grading"] as const;
  for (const a of statuses) for (const b of statuses) {
    const [pair] = compareRuns([attempt(a)], [attempt(b)]);
    const expected = a === "passed" && b === "failed" ? "regression"
      : a === "failed" && b === "passed" ? "improvement"
      : a === b && (a === "passed" || a === "failed") ? a : "excluded";
    assert.equal(pair.outcome, expected, a + " → " + b);
    assert.equal(pair.exclusion === null, expected !== "excluded");
  }
});

test("sample join retains duplicate refs, unpaired cases and invalid samples without inflating the denominator", () => {
  const first = attempt("passed", 0, "task::1");
  const copy = { ...first, id: "other" };
  const rows = compareRuns([first, copy, attempt("failed", 1), attempt("failed", -1)], [
    attempt("passed", 1), attempt("failed", 0, "task::1"), attempt("passed", 0),
  ]);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.find((row) => row.exclusion === "duplicate")?.a.map((r) => r.ref), [first.id, copy.id]);
  assert.deepEqual(rows.map((row) => row.exclusion).filter(Boolean).sort(), ["absent", "duplicate", "invalid"]);
  assert.equal(summarizePairs(rows).deltaPoints, 100);
  assert.equal(summarizePairs(rows.filter((row) => row.exclusion)).deltaPoints, null);
  assert.equal(summarizePairs([]).costA, null);
});

test("contract drift is explicit and descriptions, JSON key order and legacy self-test fields do not block matching", () => {
  const a = attempt("passed"), b = attempt("failed");
  Object.assign(b.case_def, { description: "renamed", pass_threshold: 1, oracle: { known_bad_final_text: "old" } });
  b.case_def.graders[0] = { pattern: "private-value", type: "regex_match" };
  assert.equal(compareRuns([a], [b])[0].outcome, "regression");
  Object.assign(b.case_def, { prompt: "changed", budget: { max_turns: 2 }, pass_threshold: 0.9,
    runner: { timeout_seconds: 80 }, setup: { type: "none" }, visual: { kind: "svg" }, graders: [{ type: "manual" }] });
  const [pair] = compareRuns([a], [b]);
  assert.equal(pair.exclusion, "changed");
  assert.deepEqual(pair.changes, ["prompt", "setup", "runner", "visual", "budget", "graders", "pass_threshold"]);
  b.case_def.graders = [];
  assert.equal(compareRuns([a], [b])[0].exclusion, "definition");
});

test("missing, truncated, mismatched and infrastructure grader evidence is excluded, budget failures are retained", () => {
  const a = attempt("passed"), b = attempt("failed");
  b.budget_exceeded = true;
  b.evaluation = structuredClone(a.grader_result);
  b.grader_result = null;
  assert.equal(compareRuns([a], [b])[0].outcome, "regression");
  b.evaluation!.results[0].infraError = true;
  assert.equal(compareRuns([a], [b])[0].exclusion, "error");
  b.evaluation!.results[0].spec = { type: "file_exists", path: "other" };
  assert.equal(compareRuns([a], [b])[0].exclusion, "grades");
  b.evaluation!.results = [];
  assert.equal(compareRuns([a], [b])[0].exclusion, "grades");
  b.evaluation = null;
  assert.equal(compareRuns([a], [b])[0].exclusion, "grades");
});

test("a rubric comparison requires the recorded judge identity and effort on both sides", () => {
  const spec = { type: "rubric_llm", rubric: "task" } as const;
  const a = attempt("passed", 0, "case", spec), b = attempt("failed", 0, "case", spec);
  const judge = { source: "local", model: "one", reasoningEffort: "high", judgeName: "test", resolution: "case", readiness: "ready" } as const;
  a.grader_result!.results[0].judgeSelection = judge;
  assert.equal(compareRuns([a], [b])[0].exclusion, "judge");
  for (const change of [{ model: "two" }, { source: "other" }, { reasoningEffort: null }]) {
    b.grader_result!.results[0].judgeSelection = { ...judge, ...change };
    assert.equal(compareRuns([a], [b])[0].exclusion, "differentJudge");
  }
  b.grader_result!.results[0].judgeSelection = { ...judge, resolution: "job" };
  assert.equal(compareRuns([a], [b])[0].outcome, "regression");
});

test("only mutually priced matches contribute cost, preserving valid zero and missing token evidence", () => {
  const a = withMetrics(attempt("passed"), 0, "measured");
  const b = withMetrics(attempt("failed"), 0.3, "inferred");
  const c = withMetrics(attempt("failed", 1), 100, "measured");
  const d = withMetrics(attempt("passed", 1), 0, undefined);
  d.runner_result!.usage.inputTokens = 0;
  const rows = compareRuns([a, c], [d, b]);
  const summary = summarizePairs(rows);
  assert.equal(summary.costA, 0);
  assert.equal(summary.costB, 0.3);
  assert.equal(summary.estimated, true);
  assert.equal(summary.costPairs, 1);
  assert.equal(summary.deltaPoints, 0);
  assert.equal(summary.cases, 1);
  assert.equal(rows[0].a[0].rate, 0);
  assert.equal(rows[1].b[0].rate, null);
  for (const cost of [-1, NaN, Infinity, -Infinity]) {
    const [row] = compareRuns([a], [withMetrics(attempt("failed"), cost, "measured")]);
    assert.equal(row.b[0].cost, null);
    assert.equal(summarizePairs([row]).costB, null);
  }
  b.status = "skipped";
  assert.equal(summarizePairs(compareRuns([a], [b])).costPairs, 0);
});

test("filtered JSON exports include exact references and omit private bodies, names, models and artifact paths", () => {
  const a = withMetrics(attempt("passed"), 1, "measured");
  a.case_def.visual = { kind: "text", expected_artifacts: ["private-path"] };
  const b = structuredClone(a);
  b.id = "attempt#1";
  const run = { status: "completed", name: "private-run", model: "private-model", passRate: null, createdAt: 1, summary: null } as const;
  const snapshot: ComparisonSnapshot = {
    a: { ...run, id: "A" }, b: { ...run, id: "B" },
    rows: compareRuns([a, attempt("failed", 2)], [b]),
  };
  const report = comparisonReport(snapshot, snapshot.rows.slice(0, 1));
  assert.deepEqual([report.totalRows, report.selectedRows, report.selectedSummary.matched], [2, 1, 1]);
  assert.equal(report.rows[0].b[0].href, "/runs/B/case/attempt%231");
  assert.doesNotMatch(JSON.stringify(report), /private-/);
});

test("rerun plans deduplicate matching samples, respect B and never silently widen a selection", () => {
  const run = { id: "b", harness: "local", model: "provider/model:free", status: "completed", name: "", passRate: null, createdAt: 0 } as const;
  const rows = compareRuns([attempt("passed"), attempt("passed", 1), attempt("passed", 0, "x & y")], []);
  const plan = rerunPlan(rows, run)!;
  const params = new URL(plan.href, "http://localhost").searchParams;
  assert.equal(plan.count, 2);
  assert.equal(params.get("caseIds"), "task,x & y");
  assert.equal(params.get("model"), run.model);
  assert.equal(params.get("fromCompare"), "b");
  assert.equal(rerunPlan([], run), null);
  for (const caseId of [" leading", "a,b", "", "a".repeat(8000)]) {
    assert.equal(rerunPlan([{ ...rows[0], caseId }], run), null);
  }
});

test("regression filters count repeated check types once, include budget changes and exclude non-regressions", () => {
  const left = attempt("passed"), right = attempt("failed");
  for (const row of [left, right]) {
    row.case_def.graders.push(row.case_def.graders[0]);
    row.grader_result!.results.push(row.grader_result!.results[0]);
  }
  right.budget_exceeded = true;
  const [pair] = compareRuns([left], [right]);
  assert.deepEqual(regressionSignals(pair), ["regex_match", "Budget exceeded"]);
  assert.deepEqual(regressionSignals(compareRuns([right], [left])[0]), []);
  left.grader_result!.results[0].passed = false;
  assert.deepEqual(regressionSignals(compareRuns([left], [right])[0]), ["Budget exceeded"]);
  right.budget_exceeded = false;
  assert.deepEqual(regressionSignals(compareRuns([left], [right])[0]), ["No new failed check"]);
});

test("reversing a comparison inverts change direction without changing coverage for shuffled repeated samples", () => {
  const statuses = ["passed", "failed", "error", "skipped", "grading", "pending"] as const;
  let seed = 178;
  const random = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
  const status = () => statuses[Math.floor(random() * statuses.length)];
  for (let n = 0; n < 64; n++) {
    const a: RunCaseRecord[] = [], b: RunCaseRecord[] = [];
    for (let i = 0; i < 24; i++) {
      const id = "case-" + Math.floor(random() * 7);
      const sample = Math.floor(random() * 5);
      a.push(attempt(status(), sample, id));
      b.unshift(attempt(status(), sample, id));
    }
    const forward = summarizePairs(compareRuns(a, b));
    const reverse = summarizePairs(compareRuns(b, a));
    assert.equal(forward.matched, reverse.matched);
    assert.equal(forward.counts.regression, reverse.counts.improvement);
    assert.equal(forward.counts.improvement, reverse.counts.regression);
    assert.equal(forward.counts.excluded, reverse.counts.excluded);
    assert.equal(forward.passedA, reverse.passedB);
    assert.equal(forward.passedB, reverse.passedA);
  }
});

test("leaderboard weights shared tasks equally, separates provenance and omits duplicates and drift", async () => {
  const { buildLeaderboard } = await import("../lib/leaderboard-data");
  const { sharedPerformance } = await import("../lib/leaderboard");
  const runs = ["a", "b", "c"].map((id) => ({
    id, name: id, created_at: 1, ended_at: 2, status: "completed" as const, summary: null,
    params: { harness: id, runner: "headless" as const, parallel: 1, model: "requested" },
  }));
  const drift = attempt("failed", 0, "changed");
  drift.case_def.prompt = "different";
  const rows = {
    a: [attempt("passed"), attempt("passed", 1), attempt("passed", 2), attempt("failed", 0, "second"),
      attempt("passed", 0, "duplicate"), attempt("failed", 0, "duplicate"), attempt("passed", 0, "changed")],
    b: [attempt("failed"), attempt("passed", 0, "second"), attempt("passed", 0, "duplicate"), drift],
    c: [attempt("error"), attempt("skipped", 0, "second")],
  };
  rows.a.slice(0, 3).forEach((row, index) => {
    withMetrics(row, 0, "measured");
    row.runner_result!.modelSource = ([undefined, "reported", "requested"] as const)[index];
  });
  const board = buildLeaderboard(runs, 240, (id) => rows[id as keyof typeof rows]);
  assert.equal(board.scope.totalRuns, 240);
  const [a,b,c] = runs.map((r) => board.harnesses.find((g) => g.harness === r.id)!);
  assert.equal(c.passRate, null);
  assert.equal(c.totalCostUsd, null);
  assert.equal(a.totalCostUsd, 0);
  assert.equal(a.avgTokPerSec, 0);
  assert.equal(a.passRate, 5/7);
  assert.deepEqual(board.models.filter((m) => m.model === "private-model").map((m) => m.source).sort(), ["legacy","reported","requested"]);
  const shared = sharedPerformance(a, b);
  assert.deepEqual(shared.shared.map((r) => r.left.caseId), ["task", "second"]);
  assert.deepEqual([shared.rateA, shared.rateB, shared.delta, shared.attemptsA, shared.attemptsB], [0.5,0.5,0,4,2]);
  assert.equal(sharedPerformance(b, c).delta, null);
  assert.doesNotMatch(JSON.stringify(board), /private-prompt|private-name|private-detail|private-text/);
});
