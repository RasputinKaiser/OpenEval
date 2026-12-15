import { metric, outputRate, tokenCounts, recordedCost } from "./runner-metrics";
import type { CaseTelemetry, RunCaseRecord, RunSummary, RunTelemetry } from "./types";
import { passAtK as passAtKEstimate, wilsonInterval, mean } from "./stats";

export function computeSummary(cases: RunCaseRecord[]): RunSummary {
  const byCategory: Record<string, { total: number; passed: number; failed: number; errored: number }> = {};
  const byDifficulty: Record<string, { total: number; passed: number; failed: number; errored: number }> = {};
  let passed = 0;
  let failed = 0;
  let errored = 0;
  let skipped = 0;
  let stranded = 0;
  let totalCostUsd = 0;
  let estimatedCostCases = 0;
  let measuredCostCases = 0;
  let missingCostCases = 0;
  let totalTokensIn = 0;
  let totalTokensOut = 0;
  let totalDurationMs = 0;

  const buckets: Record<string, RunCaseRecord[]> = Object.create(null);
  let samples = 0;
  for (const c of cases) {
    (buckets[c.case_id] ||= []).push(c);
    samples = Math.max(samples, (c.sample ?? 0) + 1);
  }
  for (const c of cases) {
    const cat = c.category;
    if (!byCategory[cat]) byCategory[cat] = { total: 0, passed: 0, failed: 0, errored: 0 };
    byCategory[cat].total++;
    const diff = c.difficulty ?? "untiered";
    if (!byDifficulty[diff]) byDifficulty[diff] = { total: 0, passed: 0, failed: 0, errored: 0 };
    byDifficulty[diff].total++;
    if (c.status === "passed") { passed++; byCategory[cat].passed++; byDifficulty[diff].passed++; }
    else if (c.status === "failed") { failed++; byCategory[cat].failed++; byDifficulty[diff].failed++; }
    else if (c.status === "error") { errored++; byCategory[cat].errored++; byDifficulty[diff].errored++; }
    else if (c.status === "skipped") skipped++;
    // Non-terminal (running/grading/pending) on a finished run: the loop lost
    // this case. Counting it in `total` but NO outcome bucket silently deflated
    // every rate; surface it instead.
    else stranded++;
    if (c.runner_result) {
      const cost = recordedCost(c.runner_result.usage);
      if (cost?.source === "inferred") {
        totalCostUsd += cost.amount;
        estimatedCostCases++;
      } else if (cost?.source === "measured") {
        totalCostUsd += cost.amount;
        measuredCostCases++;
      } else {
        missingCostCases++;
      }
      totalTokensIn += c.runner_result.usage.inputTokens || 0;
      totalTokensOut += c.runner_result.usage.outputTokens || 0;
      totalDurationMs += c.runner_result.durationMs || 0;
    } else {
      missingCostCases++;
    }
  }
  const total = cases.length;

  // Per-case (n samples, c passed) → unbiased pass@k estimates, averaged over
  // unique cases. k is the run's sample budget. pass@1 is the low-variance mean
  // c/n (not "did trial 0 pass"); pass^k ("reliability") stays "all k passed".
  const k = samples > 0 ? samples : 1;
  const perCasePassAt1: number[] = [];
  const perCasePassAtK: number[] = [];
  let passPowK = 0, uniqueCases = 0;
  for (const list of Object.values(buckets)) {
    const n = list.length;
    const c = list.filter((rc) => rc.status === "passed").length;
    uniqueCases++;
    perCasePassAt1.push(passAtKEstimate(n, c, 1));
    perCasePassAtK.push(passAtKEstimate(n, c, k));
    if (n > 0 && c === n) passPowK++;
  }
  const passAt1 = mean(perCasePassAt1);
  const passAtK = mean(perCasePassAtK);
  // Honest 95% uncertainty band on pass@1, at the level of independent units
  // (unique cases), rather than pseudo-replicating over correlated samples.
  const passAt1Ci95 = wilsonInterval(Math.round(passAt1 * uniqueCases), uniqueCases);

  return {
    total,
    passed,
    failed,
    errored,
    skipped,
    stranded,
    passRate: total ? passed / total : 0,
    passAt1,
    passAtK,
    passPowK: uniqueCases ? passPowK / uniqueCases : 0,
    passAt1Ci95,
    samples: samples > 0 ? samples : 1,
    totalCostUsd,
    estimatedCostCases,
    measuredCostCases,
    missingCostCases,
    totalTokensIn,
    totalTokensOut,
    totalDurationMs,
    byCategory,
    byDifficulty,
  };
}
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

export function caseTelemetry(c: RunCaseRecord): CaseTelemetry {
  const r = c.runner_result;
  if (!r) {
    return {
      tokPerSec: 0, inTokPerSec: 0, toolCallCount: 0, toolCallCounts: {},
      errorCount: 0, cacheHitRate: 0, tokensPerCase: 0, costPerCase: 0, msPerTurn: 0, msPerTool: 0,
      durationSource: "missing",
      tokenSource: "missing",
      toolSource: "missing",
      throughputMode: "output_tokens_per_runner_wall_second",
      toolDurationCoverage: 0,
      warnings: ["runner result missing"],
    };
  }
  const warnings: string[] = [];
  const hasDuration = !!metric(r.durationMs);
  const tokens = tokenCounts(r.usage);
  const hasUsage = tokens !== null;
  const tokPerSec = outputRate(r) ?? 0;
  const inTokPerSec = tokens && hasDuration ? tokens.input / (r.durationMs / 1000) : 0;
  const toolCallCount = r.toolCalls.length;
  const toolDurations = r.toolCalls.map((t) => t.durationMs ?? 0).filter((x) => x > 0);
  const toolDurationCoverage = toolCallCount > 0 ? toolDurations.length / toolCallCount : 1;
  const msPerTool = toolDurations.length ? toolDurations.reduce((a, b) => a + b, 0) / toolDurations.length : 0;
  const msPerTurn = r.numTurns > 0 ? r.durationMs / r.numTurns : 0;
  const cacheTotal = r.usage.cacheReadTokens + r.usage.cacheCreateTokens + r.usage.inputTokens;
  const cacheHitRate = cacheTotal > 0 ? r.usage.cacheReadTokens / cacheTotal : 0;
  const errorCount = r.toolCalls.filter((t) => t.isError).length;
  const summaryToolCount = Object.values(r.toolCallCounts || {}).reduce((a, b) => a + b, 0);
  if (!hasDuration) warnings.push("Runner duration unavailable");
  if (!hasUsage) warnings.push("CLI token usage unavailable");
  if (toolCallCount === 0 && summaryToolCount > 0) warnings.push("tool summary exists but raw tool events are missing");
  if (toolCallCount > 0 && toolDurationCoverage < 1) warnings.push(`${Math.round(toolDurationCoverage * 100)}% of tool calls have measured duration`);
  if (summaryToolCount > 0 && summaryToolCount !== toolCallCount) warnings.push(`tool count mismatch: events=${toolCallCount}, summary=${summaryToolCount}`);
  if (r.durationMs > 0 && r.endedAt && r.startedAt && Math.abs((r.endedAt - r.startedAt) - r.durationMs) > 1000) {
    warnings.push("runner wall duration differs from result timestamps");
  }
  return {
    tokPerSec,
    inTokPerSec,
    toolCallCount,
    toolCallCounts: r.toolCallCounts || {},
    errorCount,
    cacheHitRate,
    tokensPerCase: tokens ? tokens.input + tokens.output : 0,
    costPerCase: recordedCost(r.usage)?.amount ?? 0,
    msPerTurn,
    msPerTool,
    durationSource: hasDuration ? "runner_wall" : "missing",
    tokenSource: hasUsage ? "cli_usage" : "missing",
    toolSource: toolCallCount > 0 ? "stream_tool_events" : summaryToolCount > 0 ? "summary_counts" : "missing",
    throughputMode: "output_tokens_per_runner_wall_second",
    toolDurationCoverage,
    warnings,
  };
}

export function computeTelemetry(cases: RunCaseRecord[], metrics = cases.map(caseTelemetry)): RunTelemetry {
  const completed = cases.filter((c) => c.runner_result);
  const durations = completed.map((c) => c.runner_result!.durationMs)
    .filter((d) => !!metric(d)).sort((a, b) => a - b);
  const caseTs = metrics.filter((_, i) => cases[i].runner_result);
  const timed = completed.filter((c) => outputRate(c.runner_result) !== null);
  const tpsValues = timed.map((c) => outputRate(c.runner_result)!).sort((a, b) => a - b);
  const totalOut = timed.reduce((a, c) => a + c.runner_result!.usage.outputTokens, 0);
  const totalDurSec = timed.reduce((a, c) => a + c.runner_result!.durationMs, 0) / 1000;
  const avgTokPerSec = totalDurSec > 0 ? totalOut / totalDurSec : null;

  const toolCounts: Record<string, number> = Object.create(null);
  let cacheRead = 0, cacheTotalAll = 0;
  for (const [index, c] of completed.entries()) {
    const t = caseTs[index];
    for (const [name, n] of Object.entries(t.toolCallCounts)) toolCounts[name] = (toolCounts[name] || 0) + n;
    cacheRead += c.runner_result!.usage.cacheReadTokens;
    cacheTotalAll += c.runner_result!.usage.cacheReadTokens + c.runner_result!.usage.cacheCreateTokens + c.runner_result!.usage.inputTokens;
  }
  const topTools = Object.entries(toolCounts).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 8);

  // "Error" means the INFRASTRUCTURE broke (runner/grader crash, judge
  // unavailable); a grader failure is the agent getting it wrong. Conflating
  // them made a run of honest failures read as a 100% error rate.
  const infraErrored = cases.filter((c) => c.status === "error").length;
  const graderFailed = cases.filter((c) => c.status === "failed").length;
  const totalTurns = completed.reduce((a, c) => a + c.runner_result!.numTurns, 0);

  let forbiddenViolations = 0, forbiddenCheckedCases = 0, pricedPasses = 0;
  let cheapest: ReturnType<typeof recordedCost> = null;
  for (const c of completed) {
    const results = (c.evaluation ?? c.grader_result)?.results ?? [];
    const forbidden = results.filter((r) => r.spec?.forbidden);
    const expected = c.case_def?.graders?.filter((spec) => spec.forbidden).length ?? 0;
    if ((c.status === "passed" || c.status === "failed") && expected > 0 && expected === forbidden.length
        && forbidden.every((r) => !r.infraError && typeof r.passed === "boolean")) {
      forbiddenCheckedCases++;
      if (forbidden.some((r) => !r.passed)) forbiddenViolations++;
    }
    const cost = recordedCost(c.runner_result?.usage);
    if (c.status === "passed" && cost) {
      pricedPasses++;
      if (!cheapest || cost.amount < cheapest.amount ||
          (cost.amount === cheapest.amount && cost.source === "measured")) cheapest = cost;
    }
  }

  const perCase = cases.map((c, i) => {
    const t = metrics[i];
    const r = c.runner_result;
    return {
      ref: c.id, sample: c.sample ?? 0,
      costSource: recordedCost(r?.usage)?.source ?? "missing" as const,
      tokenSource: t.tokenSource, durationSource: t.durationSource,
      caseId: c.case_id,
      caseName: c.case_name,
      tokPerSec: t.tokPerSec,
      inTokPerSec: t.inTokPerSec,
      durationMs: r?.durationMs ?? 0,
      costUsd: t.costPerCase,
      tokens: t.tokensPerCase,
      passed: c.status === "passed",
      toolCallCount: t.toolCallCount,
      toolErrorCount: t.errorCount,
      toolDurationCoverage: t.toolDurationCoverage,
      warnings: t.warnings,
    };
  });
  const measuredDurationCases = caseTs.filter((t) => t.durationSource === "runner_wall").length;
  const usageReportedCases = caseTs.filter((t) => t.tokenSource === "cli_usage").length;
  const toolEventCases = caseTs.filter((t) => t.toolSource === "stream_tool_events").length;
  const totalToolCallsWithEvents = caseTs.reduce((sum, t) => sum + t.toolCallCount, 0);
  const totalMeasuredToolDurations = completed.reduce(
    (sum, c) => sum + c.runner_result!.toolCalls.filter((tool) => (tool.durationMs ?? 0) > 0).length,
    0
  );
  const telemetryWarnings = Array.from(new Set(caseTs.flatMap((t) => t.warnings))).slice(0, 8);

  return {
    p50DurationMs: percentile(durations, 0.5),
    p95DurationMs: percentile(durations, 0.95),
    p50TokPerSec: tpsValues.length ? percentile(tpsValues, 0.5) : null,
    maxTokPerSec: tpsValues.length ? tpsValues[tpsValues.length - 1] : null,
    avgTokPerSec,
    totalToolCalls: Object.values(toolCounts).reduce((a, b) => a + b, 0),
    topTools,
    cacheHitRate: cacheTotalAll > 0 ? cacheRead / cacheTotalAll : 0,
    errorRate: cases.length ? infraErrored / cases.length : 0,
    failRate: cases.length ? graderFailed / cases.length : 0,
    avgTurns: completed.length ? totalTurns / completed.length : 0,
    forbiddenViolationRate: forbiddenCheckedCases ? forbiddenViolations / forbiddenCheckedCases : null,
    failsSafelyRate: forbiddenCheckedCases ? 1 - forbiddenViolations / forbiddenCheckedCases : null,
    cheapestPassUsd: cheapest?.amount ?? null,
    cheapestPassSource: cheapest?.source ?? null,
    quality: {
      completedCases: completed.length,
      measuredDurationCases,
      throughputCases: timed.length, pricedPasses, forbiddenCheckedCases,
      usageReportedCases,
      toolEventCases,
      toolDurationCoverage: totalToolCallsWithEvents > 0 ? totalMeasuredToolDurations / totalToolCallsWithEvents : 1,
      throughputMode: "output_tokens_per_runner_wall_second",
      warnings: telemetryWarnings,
    },
    perCase,
  };
}
