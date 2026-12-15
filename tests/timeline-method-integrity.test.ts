import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildTimeline } from "../lib/insights/collect";
import { JUDGE_PROMPT_VERSION } from "../lib/insights/judge";
import { detectMarkers, markerImpact, toPoints } from "../lib/insights/timeline";
import type { LiveSession, OutcomeSignals } from "../lib/live";
import { _setCacheDbForTest, saveJudgment, type StoredJudgment } from "../lib/live-cache";
import { makeJudgeSelection } from "../lib/grader/selection";

function session(startedAt: number, extra: Omit<Partial<LiveSession>, "metricSources"> & { metricSources?: Partial<NonNullable<LiveSession["metricSources"]>> } = {}): LiveSession & { sourceLabel: string } {
  const emptySignals: OutcomeSignals = {
    userPositive: 0, userNegative: 0, rephrases: 0, errorTail: false, testsPassedTail: false, reworkFiles: 0,
  };
  const base: LiveSession & { sourceLabel: string } = {
    sessionId: `method-${startedAt}`, displayTitle: null, lastPromptPreview: null, project: "/method", model: "tested-model",
    path: undefined, startedAt, lastEventAt: startedAt, durationMs: 60_000,
    inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreateTokens: 0, totalTokens: 0, costUsd: 0,
    usageSegments: [], toolCalls: 0, toolErrors: 0, numTurns: 1, stopReason: null, isError: false,
    pathBytes: 0, lineCount: 0, malformedLineCount: 0, thinkingBlocks: 0, textBlocks: 0, attachmentCount: 0,
    queueOperationCount: 0, snapshotCount: 0, hookErrors: 0, messageCount: 1, userType: null, dataQuality: 1,
    metricSources: { model: "measured", tokens: "measured", cost: "missing", duration: "measured", turns: "measured" },
    parseWarnings: [], toolErrorRate: 0, toolCallsPerTurn: 0, textAvailability: 0, staleMs: 0,
    traceGraph: { rootMessages: 0, sidechainMessages: 0, agentCount: 0, orphanMessages: 0 },
    toolSummaries: [], toolDurations: [], queueSummary: { enqueue: 0, dequeue: 0, remove: 0, popAll: 0, preview: [] },
    fileActivity: { touchedFiles: [], readLikeOperations: 0, writeLikeOperations: 0 },
    modeSummary: { permissionModes: {}, gitBranch: null, entrypoint: null },
    skillsUsed: [], mcpServersUsed: [], subagentSpawns: 0, cliVersion: null, sourceLabel: "Method fixture",
    outcomeSignals: emptySignals,
  };
  return {
    ...base,
    ...extra,
    metricSources: { ...base.metricSources, ...extra.metricSources },
    outcomeSignals: { ...emptySignals, ...extra.outcomeSignals },
  };
}

const methodA = makeJudgeSelection({ source: "codex", model: "gpt-6-sol", reasoningEffort: "high", resolution: "job" });
const methodB = makeJudgeSelection({ source: "openrouter", model: "anthropic/claude-sonnet-4", reasoningEffort: null, resolution: "job" });

function receipt(file: string, sessionId: string, selection?: typeof methodA, score = 0.5, mtimeMs = 0): StoredJudgment {
  return {
    file, sessionId, mtimeMs, score, reasons: ["fixture verdict"], judge: selection?.judgeName ?? "unknown/judge",
    judgedAt: 1, promptVersion: JUDGE_PROMPT_VERSION, ...(selection ? { selection } : {}),
  };
}

function withDb<T>(run: () => T): T {
  const db = new Database(":memory:");
  _setCacheDbForTest(db);
  try { return run(); }
  finally { _setCacheDbForTest(null); db.close(); }
}

test("headline trend falls back to a homogeneous heuristic pool when current judge methods are mixed", () => withDb(() => {
  const sessions = [] as Array<LiveSession & { sourceLabel: string }>;
  for (let index = 1; index <= 40; index++) {
    const halfIndex = index <= 20 ? index : index - 20;
    const item = session(index, {
      path: `/timeline-method-${index}.jsonl`,
      ...(halfIndex > 8
        ? { outcomeSignals: index <= 20 ? { userPositive: 2 } as OutcomeSignals : { userNegative: 2 } as OutcomeSignals }
        : {}),
    });
    sessions.push(item);
    if (halfIndex <= 4) saveJudgment(receipt(item.path!, item.sessionId, methodA, 0.9));
    else if (halfIndex <= 8) saveJudgment(receipt(item.path!, item.sessionId, methodB, 0.1));
  }

  const report = buildTimeline(sessions);
  assert.equal(report.judgedSessions, 16);
  assert.equal(report.heuristicSignalSessions, 24);
  assert.equal(report.overall.comparable, true);
  assert.equal(report.overall.outcomeProvenance, "heuristic");
  assert.equal(report.overall.firstHalfN, 12);
  assert.equal(report.overall.secondHalfN, 12);
  assert.ok(report.overall.trend < 0);
  assert.equal(report.outcomeSeriesEvidence?.method, undefined);
  assert.equal(report.outcomeSeriesEvidence?.excludedMixedJudgeCount, 16);
  assert.equal(report.judgeComparability?.denominator, 8);
  assert.equal(report.judgeComparability?.currentMethodCount, 16);
  assert.equal(report.judgeComparability?.mixed, true);
}));

test("unknown current judge metadata cannot produce a comparable headline or scatter method key", () => withDb(() => {
  const sessions = Array.from({ length: 12 }, (_, offset) => {
    const index = offset + 1;
    const item = session(index, {
      path: `/unknown-method-${index}.jsonl`, costUsd: index, metricSources: { cost: "measured" },
      ...(index > 6 ? { skillsUsed: ["unknown-review-boundary"] } : {}),
    });
    saveJudgment(receipt(item.path!, item.sessionId, undefined, index / 12));
    return item;
  });
  const report = buildTimeline(sessions);

  assert.equal(report.judgedSessions, 12);
  assert.equal(report.overall.comparable, false);
  assert.equal(report.overall.trend, 0);
  assert.equal(report.outcomeSeriesEvidence?.provenance, "mixed");
  assert.equal(report.outcomeSeriesEvidence?.excludedMixedJudgeCount, 12);
  assert.equal(report.judgeComparability?.denominator, 0);
  assert.equal(report.judgeComparability?.currentMethodCount, 0);
  assert.equal(report.judgeComparability?.mixed, true);
  assert.equal(report.outcomeScatter.length, 12);
  assert.ok(report.outcomeScatter.every((point) => point.methodKey === undefined));
  const impact = report.impacts.find((item) => item.marker.name === "unknown-review-boundary");
  assert.equal(impact?.outcomeComparable, false);
  assert.ok(impact?.confounds.some((reason) => /unknown judge methods/.test(reason)));
}));

test("judge method switches cannot be reported as a comparable marker or automatic outcome shift", () => withDb(() => {
  const sessions = Array.from({ length: 60 }, (_, offset) => {
    const index = offset + 1;
    const item = session(index, {
      path: `/switch-method-${index}.jsonl`,
      ...(index > 30 ? { skillsUsed: ["adopted-skill"] } : {}),
    });
    saveJudgment(receipt(item.path!, item.sessionId, index <= 30 ? methodA : methodB, index <= 30 ? 0.1 : 0.9));
    return item;
  });
  const report = buildTimeline(sessions);
  const impact = report.impacts.find((item) => item.marker.name === "adopted-skill");

  assert.equal(report.overall.comparable, false, "each judge method appears in only one global half");
  assert.equal(report.judgeComparability?.denominator, 0);
  assert.ok(!report.changePoints.some((point) => point.metric === "outcome"));
  assert.equal(impact?.outcomeComparable, false);
  assert.equal(impact?.comparability, "mixed-provenance");
  assert.ok(impact?.confounds.some((reason) => /unknown judge methods/.test(reason)));
}));

test("revision-mismatched receipts are counted but do not enter current judged scores", () => withDb(() => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openeval-revision-integrity-"));
  const file = path.join(root, "session.jsonl");
  try {
    fs.writeFileSync(file, "judged revision\n", "utf8");
    fs.utimesSync(file, new Date(1_000), new Date(1_000));
    saveJudgment(receipt(file, `method-${Date.UTC(2024, 0, 15)}`, methodA, 0.95, 1_000));
    fs.writeFileSync(file, "changed revision\n", "utf8");
    fs.utimesSync(file, new Date(2_000), new Date(2_000));

    const report = buildTimeline([session(Date.UTC(2024, 0, 15), { path: file })]);
    assert.equal(report.judgedSessions, 0);
    assert.equal(report.noSignalSessions, 1);
    assert.equal(report.judgeComparability?.receiptDenominator, 1);
    assert.equal(report.judgeComparability?.revisionMismatchCount, 1);
    assert.equal(report.judgeComparability?.denominator, 0);
    assert.deepEqual(report.coverageByMonth, [{
      at: Date.UTC(2024, 0, 1), total: 1, judged: 0, heuristic: 0, unavailable: 1,
    }]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}));

test("missing duration provenance is unavailable rather than an observed zero", () => {
  const points = toPoints([
    session(100, { metricSources: { duration: "missing" }, durationMs: 0 }),
    session(200, { metricSources: { duration: "missing" }, durationMs: 0 }),
    session(300, { metricSources: { duration: "missing" }, durationMs: 0, skillsUsed: ["duration-after"] }),
    session(400, { metricSources: { duration: "missing" }, durationMs: 0, skillsUsed: ["duration-after"] }),
  ]);
  const marker = detectMarkers(points).find((item) => item.name === "duration-after")!;
  const impact = markerImpact(points, marker, 2, 1);

  assert.equal(impact.beforeEvidence.durationMin.n, 0);
  assert.equal(impact.afterEvidence.durationMin.n, 0);
  assert.equal(impact.metricComparable.durationMin, false);

  const legacyPoints = points.map(({ durationAvailable: _durationAvailable, ...point }) => point);
  const legacyImpact = markerImpact(legacyPoints, marker, 2, 1);
  assert.equal(legacyImpact.beforeEvidence.durationMin.n, 2, "legacy synthetic points without an availability flag keep old behavior");
});
