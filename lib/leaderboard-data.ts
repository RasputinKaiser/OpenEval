import { createHash } from "node:crypto";
import { countRuns, getDb, iterateRunCases, listRuns } from "./db";
import { gradedTaskKey } from "./compare-runs";
import { sampleKey } from "./comparison";
import type { Leaderboard, ModelSource, Standing, TaskResult } from "./leaderboard";
import { isPlaceholderModel } from "./pricing";
import { metric, recordedCost, tokenCounts } from "./runner-metrics";
import type { RunRecord, RunCaseRecord } from "./types";

const limit = 200;

function modelId(value: unknown) {
  return typeof value === "string" && !isPlaceholderModel(value) ? value.trim() : null;
}

function modelIdentity(run: RunRecord, row: RunCaseRecord) {
  const result = row.runner_result;
  const stored = modelId(result?.model);
  const requested = modelId(run.params.model) ?? modelId(row.case_def?.runner?.model);
  const source: ModelSource = stored
    ? result?.modelSource === "reported" || result?.modelSource === "requested" ? result.modelSource : "legacy"
    : requested ? "requested" : "missing";
  return { model: stored ?? requested, source };
}

interface Aggregate extends Omit<Standing, "tasks"> {
  tasks: Map<string, TaskResult>;
  runs: Set<string>;
  timedOutput: number;
  rateMs: number;
}

function group(map: Map<string, Aggregate>, run: RunRecord, model: string | null, source: ModelSource | null) {
  const harness = run.params.harness || "unknown";
  const key = JSON.stringify([harness, model, source]);
  let entry = map.get(key);
  if (!entry) {
    entry = {
      id: createHash("sha256").update(key).digest("hex").slice(0, 24), harness, model, source,
      latestRunId: run.id, latestRunAt: run.created_at, runs: new Set(), runCount: 0,
      attempts: 0, totalCases: 0, passed: 0, failed: 0, errored: 0, skipped: 0, unfinished: 0, passRate: null,
      totalCostUsd: null, priced: 0, estimated: 0, totalDurationMs: null, timed: 0,
      usage: 0, totalTokensIn: null, totalTokensOut: null, timedOutput: 0, rateMs: 0,
      throughputCases: 0, avgTokPerSec: null, tasks: new Map(),
    };
    map.set(key, entry);
  }
  entry.runs.add(run.id);
  return entry;
}

type TaskEvidence = Pick<RunCaseRecord, "id" | "sample" | "case_id" | "run_id" | "status">;

function addTask(group: Aggregate, row: TaskEvidence, key: string) {
  const task = group.tasks.get(key) ?? {
    key, caseId: row.case_id, passed: 0, total: 0,
    latest: { runId: row.run_id, ref: row.id, sample: row.sample ?? 0 },
  };
  if (task.latest.runId === row.run_id) task.latest = { runId: row.run_id, ref: row.id, sample: row.sample ?? 0 };
  task.total++;
  if (row.status === "passed") task.passed++;
  group.tasks.set(key, task);
}

function record(group: Aggregate, row: RunCaseRecord) {
  group.attempts++;
  if (row.status === "error") group.errored++;
  else if (row.status === "skipped") group.skipped++;
  else if (row.status === "passed" || row.status === "failed") {
    group.totalCases++;
    group[row.status]++;
  } else group.unfinished++;

  const runner = row.runner_result;
  const cost = recordedCost(runner?.usage);
  if (cost) {
    group.totalCostUsd = (group.totalCostUsd ?? 0) + cost.amount;
    group.priced++;
    if (cost.source === "inferred") group.estimated++;
  }
  const duration = metric(runner?.durationMs);
  if (duration) {
    group.timed++;
    group.totalDurationMs = (group.totalDurationMs ?? 0) + duration;
  }
  const tokens = tokenCounts(runner?.usage);
  if (tokens) {
    group.usage++;
    group.totalTokensIn = (group.totalTokensIn ?? 0) + tokens.input;
    group.totalTokensOut = (group.totalTokensOut ?? 0) + tokens.output;
    if (duration) {
      group.throughputCases++;
      group.timedOutput += tokens.output;
      group.rateMs += duration;
    }
  }
}

function finish(groups: Map<string, Aggregate>): Standing[] {
  return [...groups.values()].map(({ runs, tasks, timedOutput, rateMs, ...g }) => ({
    ...g, runCount: runs.size, tasks: [...tasks.values()],
    passRate: g.totalCases ? g.passed / g.totalCases : null,
    avgTokPerSec: rateMs ? timedOutput / (rateMs / 1000) : null,
  })).sort((a, b) => (b.passRate ?? -1) - (a.passRate ?? -1) || b.totalCases - a.totalCases || a.id.localeCompare(b.id));
}

/** Runs arrive newest first, attempts in recorded sequence. Discard the raw
 * record before advancing to the next attempt. Duplicate samples stay in the
 * descriptive totals but never in a shared-task score. */
export function buildLeaderboard(runs: RunRecord[], totalRuns: number, attempts: (id: string) => Iterable<RunCaseRecord>): Leaderboard {
  const harnesses = new Map<string, Aggregate>(), models = new Map<string, Aggregate>();
  for (const run of runs) {
    const harness = group(harnesses, run, null, null);
    const withinRun = new Map<string, { model: Aggregate; key: string; row: TaskEvidence } | null>();
    for (const row of attempts(run.id)) {
      const identity = modelIdentity(run, row);
      const model = group(models, run, identity.model, identity.source);
      record(harness, row);
      record(model, row);
      const sample = row.sample ?? 0;
      if (!Number.isSafeInteger(sample) || sample < 0) continue;
      const slot = sampleKey(row.case_id, sample);
      const key = withinRun.has(slot) ? null : gradedTaskKey(row);
      withinRun.set(slot, key ? {
        model, key, row: { id: row.id, case_id: row.case_id, run_id: run.id, status: row.status, sample },
      } : null);
    }
    for (const candidate of withinRun.values()) {
      if (!candidate) continue;
      addTask(harness, candidate.row, candidate.key);
      if (candidate.model.model) addTask(candidate.model, candidate.row, candidate.key);
    }
  }
  return { scope: { totalRuns, includedRuns: runs.length, limit }, harnesses: finish(harnesses), models: finish(models) };
}

export function readLeaderboard() {
  return getDb().transaction(() => buildLeaderboard(listRuns(limit), countRuns(), iterateRunCases))();
}
