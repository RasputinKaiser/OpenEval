import { createHash } from "node:crypto";
import { metric, recordedCost, outputRate } from "./runner-metrics";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { CaseDefinitionSchema, type ZodCaseDefinition } from "./cases";
import { sampleKey, type Attempt, type ComparisonRow, type ComparisonRun } from "./comparison";
import type { RunCaseRecord, RunRecord } from "./types";

export function comparisonRun(run: RunRecord): ComparisonRun {
  return {
    id: run.id, name: run.name, createdAt: run.created_at, status: run.status,
    harness: run.params.harness, model: run.params.model,
    passRate: run.summary?.total ? run.summary.passRate : null,
  };
}

// The fixture self-test oracle is never executed by the harness. Older
// snapshots used a different oracle shape, unrelated to the task or grading.
const recordedTask = CaseDefinitionSchema.extend({ oracle: z.unknown().optional() });

function project(row: RunCaseRecord) {
  const runner = row.runner_result;
  const cost = recordedCost(runner?.usage);
  const parsed = recordedTask.safeParse(row.case_def);
  const def = parsed.success && parsed.data.id === row.case_id ? parsed.data : null;
  const results = (row.evaluation ?? row.grader_result)?.results;
  const judges: Array<[string, string, string | null]> = [];
  let verified = !!def && Array.isArray(results) && results.length === def.graders.length;
  let missingJudge = false;
  let infra = runner?.isError === true;
  const checks: Attempt["checks"] = (def?.graders ?? []).map((spec, i) => {
    const check = results?.[i];
    if (!check || !isDeepStrictEqual(check.spec, spec) || typeof check.passed !== "boolean") {
      verified = false;
      return { kind: spec.type, result: "unknown" };
    }
    if (check.infraError || check.judgeReceipt?.status === "blocked") {
      infra = true;
      return { kind: spec.type, result: "error" };
    }
    let judgeLabel: string | undefined;
    if (spec.type === "rubric_llm") {
      const judge = check.judgeReceipt?.selection ?? check.judgeSelection;
      if (typeof judge?.source !== "string" || !judge.source.trim()
          || typeof judge.model !== "string" || !judge.model.trim()
          || (judge.reasoningEffort != null && typeof judge.reasoningEffort !== "string")) {
        missingJudge = true;
        judgeLabel = "Judge unavailable";
      } else {
        judges.push([judge.source, judge.model, judge.reasoningEffort ?? null]);
        judgeLabel = [judge.source, judge.model, judge.reasoningEffort].filter(Boolean).join(" · ");
      }
    }
    return { kind: spec.type, judge: judgeLabel, result: check.passed ? "passed" : "failed" };
  });
  const attempt: Attempt = {
    ref: row.id, status: row.status, budgetExceeded: !!row.budget_exceeded,
    model: typeof runner?.model === "string" ? runner.model : null, checks,
    cost: cost?.amount ?? null, costSource: cost?.source ?? null,
    rate: outputRate(runner), turns: metric(runner?.numTurns), durationMs: metric(runner?.durationMs),
    artifacts: def?.visual?.expected_artifacts ?? [],
  };
  return { attempt, def, verified, infra, judges, missingJudge };
}

type Projection = ReturnType<typeof project>;
const fields = ["prompt", "setup", "runner", "visual", "budget", "graders", "pass_threshold"] as const;

function contractValue(def: Pick<ZodCaseDefinition, typeof fields[number]>, field: typeof fields[number]) {
  return field === "pass_threshold" ? def.pass_threshold ?? 1 : def[field];
}

// Use the same behavioral fields as Compare. Object key order is irrelevant,
// while array order (grader positions, command arguments) remains significant.
function digest(value: unknown) {
  const text = JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v);
  return createHash("sha256").update(text).digest("hex");
}

function taskKey(def: NonNullable<Projection["def"]>) {
  return digest([def.id, ...fields.map((field) => contractValue(def, field))]);
}

export function taskDefinitionKey(definition: unknown) {
  const parsed = recordedTask.safeParse(definition);
  return parsed.success ? taskKey(parsed.data) : null;
}

export function gradedTaskKey(row: RunCaseRecord) {
  if (row.status !== "passed" && row.status !== "failed") return null;
  const p = project(row);
  if (!p.def || p.infra || !p.verified || p.missingJudge) return null;
  return digest([taskKey(p.def), p.judges]);
}

function classify(a: Projection[], b: Projection[], sample: number): Pick<ComparisonRow, "exclusion" | "outcome" | "changes"> {
  const exclude = (exclusion: NonNullable<ComparisonRow["exclusion"]>, changes: string[] = []) =>
    ({ outcome: "excluded" as const, exclusion, changes });
  if (a.length > 1 || b.length > 1) return exclude("duplicate");
  if (!Number.isSafeInteger(sample) || sample < 0) return exclude("invalid");
  if (!a.length || !b.length) return exclude("absent");
  const left = a[0], right = b[0];
  const from = left.attempt.status, to = right.attempt.status;
  if (from === "error" || to === "error" || left.infra || right.infra) return exclude("error");
  if (from === "skipped" || to === "skipped") return exclude("skipped");
  if (![from, to].every((s) => s === "passed" || s === "failed")) return exclude("unfinished");
  const defA = left.def, defB = right.def;
  if (!defA || !defB) return exclude("definition");
  const changes = fields.filter((key) => !isDeepStrictEqual(contractValue(defA, key), contractValue(defB, key)));
  if (changes.length) return exclude("changed", changes);
  if (!left.verified || !right.verified) return exclude("grades");
  if (left.missingJudge || right.missingJudge) return exclude("judge");
  if (!isDeepStrictEqual(left.judges, right.judges)) return exclude("differentJudge");
  const outcome = from === "passed"
    ? (to === "passed" ? "passed" : "regression")
    : (to === "passed" ? "improvement" : "failed");
  return { outcome, exclusion: null, changes: [] };
}

// Consume one source record at a time. Only compact projections survive the
// join. A duplicate identity cannot overwrite an earlier sample's evidence.
export function compareRuns(baseline: Iterable<RunCaseRecord>, comparison: Iterable<RunCaseRecord>): ComparisonRow[] {
  const pairs = new Map<string, Pick<ComparisonRow, "caseId" | "sample" | "caseName" | "category"> & {
    a: Projection[]; b: Projection[];
  }>();
  for (const [side, rows] of [["a", baseline], ["b", comparison]] as const) {
    for (const row of rows) {
      const sample = row.sample ?? 0;
      const key = sampleKey(row.case_id, sample);
      const pair = pairs.get(key) ?? {
        caseId: row.case_id, sample, caseName: row.case_name, category: row.category, a: [], b: [],
      };
      pair[side].push(project(row));
      pairs.set(key, pair);
    }
  }
  return [...pairs.values()].map(({ a, b, ...pair }) => ({
    ...pair, ...classify(a, b, pair.sample), a: a.map((p) => p.attempt), b: b.map((p) => p.attempt),
  })).sort((x, y) => x.caseName.localeCompare(y.caseName) || x.caseId.localeCompare(y.caseId) || x.sample - y.sample);
}
