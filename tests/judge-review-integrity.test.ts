import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { _setCacheDbForTest, saveJudgment, loadJudgments, loadInsufficientJudgments, loadJudgeFailures, recordJudgeFailure } from "../lib/live-cache";
import { buildJudgeReviewPlan, judgePoints, extractJudgeDigest, buildJudgePrompt, judgeSkipSet, JUDGE_PROMPT_VERSION } from "../lib/insights/judge";
import { makeJudgeSelection } from "../lib/grader/selection";
import type { SessionPoint } from "../lib/insights/timeline";
import { judgeRevisionMatches, judgeTranscriptRevision } from "../lib/judge-revision";

function point(file: string, i = 1): SessionPoint {
  return { sessionId: `s${i}`, path: file, at: i * 1000, source: "test", model: "test", outcome: 0.5, outcomeHasSignal: false, outcomeProvenance: "unavailable", outcomeReasons: [], costUsd: 1, toolErrorRate: 0, toolCallsPerTurn: 1, subagentSpawns: 0, durationMin: 1, skills: [], mcpServers: [] };
}
function transcript(file: string) {
  fs.writeFileSync(file, [JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "Fix the task" } }), JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "Task fixed with a concrete result." } })].join("\n"));
}
async function fixture(fn: (dir: string) => void | Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "judge-integrity-"));
  const db = new Database(":memory:"); _setCacheDbForTest(db);
  try { await fn(dir); } finally { _setCacheDbForTest(null); db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}

test("review preview separates method, prompt, revision and failure eligibility without provider calls", async () => fixture((dir) => {
  const method = makeJudgeSelection({ source: "stub", model: "deterministic-v1", resolution: "job" });
  const other = makeJudgeSelection({ source: "codex", model: "other", resolution: "job" });
  const points = Array.from({ length: 6 }, (_, i) => { const file = path.join(dir, `${i}.jsonl`); transcript(file); return point(file, i + 1); });
  for (const [i, selection, version, mtime] of [[0, method, JUDGE_PROMPT_VERSION, 0], [1, method, JUDGE_PROMPT_VERSION - 1, 0], [2, other, JUDGE_PROMPT_VERSION, 0], [3, method, JUDGE_PROMPT_VERSION, 1]] as const) {
    saveJudgment({ file: points[i].path!, sessionId: points[i].sessionId, mtimeMs: mtime, score: 0.9, reasons: ["result"], judge: selection.judgeName, judgedAt: 1, promptVersion: version, selection });
  }
  for (let i = 0; i < 3; i++) recordJudgeFailure(points[4].path!, "provider timeout /private/local/path");
  recordJudgeFailure(points[5].path!, "file no longer exists", { permanent: true });
  const markers = [{ kind: "skill" as const, name: "test", firstSeenAt: 3000, sessionCount: 3 }];
  const before = loadJudgments().size;
  const plan = buildJudgeReviewPlan(points, markers, method);
  assert.equal(plan.current, 1); assert.equal(plan.stalePrompt, 1); assert.equal(plan.otherMethod, 1); assert.equal(plan.changedTranscript, 1);
  assert.equal(plan.blocked, 1); assert.equal(plan.permanent, 1); assert.equal(plan.pending, 3); assert.equal(plan.sampleSize, 3);
  assert.equal(buildJudgeReviewPlan(points, markers, method, { retryBlocked: true }).pending, 4);
  assert.equal(loadJudgments().size, before, "preview does not mutate receipts");
  assert.equal(JSON.stringify(plan).includes("/private"), false, "preview error categories are path-free");
}));

test("bounded digest retains final evidence and counts omitted context", async () => fixture((dir) => {
  const file = path.join(dir, "long.jsonl");
  const messages = Array.from({ length: 20 }, (_, i) => ({ type: "event_msg", payload: { type: i % 2 ? "agent_message" : "user_message", message: `opening ${i} ` + "x".repeat(800) + ` conclusion ${i}` } }));
  fs.writeFileSync(file, messages.map((message) => JSON.stringify(message)).join("\n"));
  const digest = extractJudgeDigest(file);
  assert.ok(digest.lastAssistant?.endsWith("conclusion 19"));
  assert.equal(digest.recentMessages?.length, 12); assert.equal(digest.coverage?.omitted, 8); assert.equal(digest.coverage?.users, 10);
  assert.ok(buildJudgePrompt(digest, { durationMin: 1, toolErrorRate: 0 }).includes("never turn insufficient evidence into a numeric score"));
  assert.match(buildJudgePrompt(digest, { durationMin: null, toolErrorRate: 0 }), /duration unavailable/);
}));

test("same-stat rewrites invalidate bounded receipt identity and remain reviewable", async () => fixture((dir) => {
  const file = path.join(dir, "rewritten.jsonl"); transcript(file);
  const before = fs.statSync(file);
  const revision = judgeTranscriptRevision(file);
  const method = makeJudgeSelection({ source: "stub", model: "deterministic-v1", resolution: "job" });
  saveJudgment({ file, sessionId: "s1", ...revision, score: 0.9, reasons: ["result"], judge: method.judgeName, judgedAt: 1, promptVersion: JUDGE_PROMPT_VERSION, selection: method });
  assert.equal(judgeRevisionMatches(file, loadJudgments().get(file)!), true);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("Task fixed", "Task broke"));
  fs.utimesSync(file, before.atime, before.mtime);
  assert.equal(fs.statSync(file).size, before.size);
  assert.equal(judgeRevisionMatches(file, { ...loadJudgments().get(file)!, mtimeMs: fs.statSync(file).mtimeMs }), false, "fingerprint detects changed content even with matching stat values");
  assert.equal(buildJudgeReviewPlan([point(file)], [], method).changedTranscript, 1);
}));

for (const mode of ["changed", "insufficient", "no-reasons", "valid"] as const) {
  test(`judge persistence respects ${mode} evidence`, async () => fixture(async (dir) => {
    const file = path.join(dir, "session.jsonl"); transcript(file);
    const oldFetch = globalThis.fetch; const oldKey = process.env.OPENROUTER_API_KEY;
    process.env.OPENROUTER_API_KEY = "test-only-key";
    globalThis.fetch = async () => {
      if (mode === "changed") fs.appendFileSync(file, "\n" + JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "Actually the task is still broken" } }));
      const verdict = { score: mode === "insufficient" ? null : 0.9, reasons: mode === "no-reasons" ? [] : ["Visible concrete result"] };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(verdict) } }] }), { status: 200 });
    };
    try {
      // This checks receipt semantics, not transport speed. Deadline behavior
      // has dedicated tests; allow parallel-suite scheduling on a busy host.
      const result = await judgePoints([point(file)], [], { selection: makeJudgeSelection({ source: "openrouter", model: "test", resolution: "job" }), timeoutMs: 5000 });
      assert.equal(result.judged, mode === "valid" || mode === "insufficient" ? 1 : 0); assert.equal(loadJudgments().has(file), mode === "valid");
      if (mode === "changed") assert.match(result.lastError!, /transcript changed/);
      if (mode === "insufficient") {
        assert.equal(result.failed, 0); assert.equal(result.lastError, null);
        assert.equal(loadInsufficientJudgments().get(file)?.score, null);
        assert.equal(loadJudgeFailures().has(file), false, "valid abstention is not a provider failure");
        assert.equal(judgeSkipSet().has(file), true, "unchanged abstention is not repeatedly billed");
        assert.equal(buildJudgeReviewPlan([point(file)], [], result.selection).insufficient, 1);
        fs.appendFileSync(file, "\n" + JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "The missing result is now available" } }));
        assert.equal(judgeSkipSet().has(file), false, "new evidence makes the session eligible again");
      }
      if (mode === "no-reasons") assert.match(result.lastError!, /reason is required/);
    } finally { globalThis.fetch = oldFetch; if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = oldKey; }
  }));
}
