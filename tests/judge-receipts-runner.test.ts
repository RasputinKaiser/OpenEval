import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { JUDGE_PROMPT_VERSION } from "../lib/insights/judge";

const run = promisify(execFile);
test("standalone exact-cohort runner persists progress and resumes without re-reviewing finished members", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "receipt-runner-"));
  try {
    const source = path.join(root, "source.jsonl"), missing = path.join(root, "missing.jsonl");
    fs.writeFileSync(source, JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "Say hi" } }) + "\n" + JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "hi" } }));
    const cohort = [source, missing].map((file, i) => ({ point: { path: file, sessionId: `s${i}`, source: "fixture", at: i, durationMin: 1, toolErrorRate: 0 }, original: { file, judgedAt: 1, promptVersion: 3, score: 0.5 } }));
    const digest = crypto.createHash("sha256").update(JSON.stringify(cohort.map(entry => [entry.point.path, entry.original.judgedAt, entry.original.promptVersion]))).digest("hex");
    const manifest = path.join(root, "cohort.json");
    fs.writeFileSync(manifest, JSON.stringify({ schema: "openeval.receipt-cohort.v1", digest, selection: { source: "stub", model: "deterministic-v1" }, cohort }));
    const args = ["--import", "tsx", "scripts/judge-receipts.ts", "--manifest", manifest, "--concurrency", "2"];
    const options = { cwd: process.cwd(), env: { ...process.env, OPENEVAL_DATA_ROOT: root }, timeout: 30_000 };
    await run(process.execPath, args, options);
    const dir = path.join(root, `review-v${JUDGE_PROMPT_VERSION}`);
    const first = fs.readFileSync(path.join(dir, "journal.jsonl"), "utf8");
    const summary = JSON.parse(fs.readFileSync(path.join(dir, "summary.json"), "utf8"));
    assert.equal(summary.total, 2); assert.equal(summary.remaining, 0);
    assert.deepEqual(summary.counts, { unavailable: 1, scored: 1 });
    const seed = { state: "running", total: 2, done: 2, judged: 1, failed: 1, judge: "stub", selection: { source: "stub", model: "deterministic-v1", reasoningEffort: null }, startedAt: Date.now(), finishedAt: null, lastError: null, queue: [source, missing], leaseId: "exited-worker-fixture", heartbeatAt: Date.now() };
    const seedCode = 'const {claimJudgeJob}=require("./lib/live-cache.ts"); const job=JSON.parse(process.argv[1]); job.ownerPid ??= process.pid; if(!claimJudgeJob(job)) throw new Error("Could not seed job");';
    await run(process.execPath, ["--import", "tsx", "-e", seedCode, JSON.stringify(seed)], options);
    await run(process.execPath, args, options);
    assert.equal(fs.readFileSync(path.join(dir, "journal.jsonl"), "utf8"), first);
    assert.equal(fs.existsSync(path.join(dir, "worker.lock")), false);
    await run(process.execPath, ["--import", "tsx", "-e", seedCode, JSON.stringify({ ...seed, leaseId: "live-worker-fixture", ownerPid: process.pid })], options);
    await assert.rejects(run(process.execPath, args, options), /Another durable judge job is running/);
    assert.equal(fs.readFileSync(path.join(dir, "journal.jsonl"), "utf8"), first);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
