/** Re-review an immutable receipt cohort outside Next/HMR. See --manifest. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { requireReadyJudgeSelection } from "../lib/grader/selection";
import { JUDGE_PROMPT_VERSION, reviewSessionOutcome } from "../lib/insights/judge";
import { loadJudgments, loadInsufficientJudgments, loadJudgeJob, claimJudgeJob, heartbeatJudgeJob, judgeJobLeaseOwned, updateJudgeJobProgress, finishJudgeJob, interruptJudgeJob } from "../lib/live-cache";
import { readFileLines } from "../lib/live/util";
import { validateReceiptCohort } from "../lib/insights/receipt-cohort";
import { startCohortHeartbeat } from "../lib/insights/cohort-heartbeat";

const argument = (name: string) => process.argv[process.argv.indexOf(name) + 1];
function atomicJson(file: string, value: unknown) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}
function ownerExited(pid: number | null): boolean {
  if (!Number.isInteger(pid) || pid == null || pid <= 0) return false;
  try { process.kill(pid, 0); return false; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH"; }
}
function runtimeModel(sessionId: string | null): string | null {
  if (!sessionId) return null;
  for (const offset of [0, -1, 1]) {
    const date = new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "/");
    const dir = path.join(process.env.CODEX_HOME || path.join(process.env.HOME!, ".codex"), "sessions", date);
    try {
      const file = fs.readdirSync(dir).find(file => file.endsWith(`${sessionId}.jsonl`));
      if (!file) continue;
      for (const line of readFileLines(path.join(dir, file))) {
        try { const record = JSON.parse(line); if (record.type === "turn_context") return typeof record.payload?.model === "string" ? record.payload.model : null; } catch {}
      }
    } catch {}
  }
  return null;
}

async function main() {
  if (!process.argv.includes("--manifest")) throw new Error("Usage: npm run judge:receipts -- --manifest <frozen cohort.json> [--concurrency 3] [--timeout-ms 120000]");
  const manifestPath = path.resolve(argument("--manifest"));
  const manifest = validateReceiptCohort(JSON.parse(fs.readFileSync(manifestPath, "utf8")));
  const selection = await requireReadyJudgeSelection(manifest.selection);
  const concurrency = Number(process.argv.includes("--concurrency") ? argument("--concurrency") : 3);
  const timeoutMs = Number(process.argv.includes("--timeout-ms") ? argument("--timeout-ms") : 120_000);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 3) throw new Error("Concurrency must be 1..3");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300_000) throw new Error("Timeout must be 1000..300000 ms");
  const dir = path.join(path.dirname(manifestPath), `review-v${JUDGE_PROMPT_VERSION}`);
  fs.mkdirSync(dir, { recursive: true });
  const contractDigest = crypto.createHash("sha256");
  for (const file of ["lib/insights/judge.ts", "lib/collection/conversation.ts", "lib/grader/judge.ts", "lib/grader/codex-isolation.ts"]) contractDigest.update(fs.readFileSync(file));
  const method = { cohortDigest: manifest.digest, promptVersion: JUDGE_PROMPT_VERSION, source: selection.source, model: selection.model, reasoningEffort: selection.reasoningEffort, contractDigest: contractDigest.digest("hex") };
  const methodPath = path.join(dir, "method.json");
  if (fs.existsSync(methodPath)) {
    if (JSON.stringify(JSON.parse(fs.readFileSync(methodPath, "utf8"))) !== JSON.stringify(method)) throw new Error("Frozen method changed; refusing to mix resumed reviews");
  } else atomicJson(methodPath, method);
  const lock = path.join(dir, "worker.lock");
  if (fs.existsSync(lock)) {
    const pid = Number(fs.readFileSync(lock, "utf8"));
    let alive = false;
    try { process.kill(pid, 0); alive = true; } catch {}
    if (alive) throw new Error(`Cohort already owned by process ${pid}`);
    fs.unlinkSync(lock);
  }
  fs.writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  const journalPath = path.join(dir, "journal.jsonl");
  const rows = new Map<number, Record<string, unknown>>();
  if (fs.existsSync(journalPath)) for (const line of readFileLines(journalPath)) {
    // A torn last append is retryable; an intact row must belong to this cohort.
    let row: Record<string, unknown>; try { row = JSON.parse(line); } catch { continue; }
    const index = Number(row.index);
    if (!Number.isInteger(index) || !manifest.cohort[index] || row.file !== manifest.cohort[index].point.path || row.cohortDigest !== manifest.digest) throw new Error("Journal row does not match frozen cohort");
    rows.set(index, row);
  }
  const journal = fs.openSync(journalPath, "a", 0o600);
  let halted: string | null = null;
  const terminal = (row?: Record<string, unknown>) => row && ["scored", "insufficient", "unavailable"].includes(String(row.status));
  const queue = manifest.cohort.map((_, i) => i).filter(i => !terminal(rows.get(i)));
  let next = 0;
  const summary = () => {
    const counts: Record<string, number> = {};
    for (const row of rows.values()) counts[String(row.status)] = (counts[String(row.status)] ?? 0) + 1;
    return { ...method, total: manifest.cohort.length, terminal: [...rows.values()].filter(terminal).length, remaining: manifest.cohort.length - [...rows.values()].filter(terminal).length, counts, runtimeModelVerified: [...rows.values()].filter(row => row.runtimeModel === selection.model).length, halted, updatedAt: new Date().toISOString() };
  };
  const previousJobPath = path.join(dir, "previous-job.json");
  if (!fs.existsSync(previousJobPath)) atomicJson(previousJobPath, loadJudgeJob());
  const leaseId = `${process.pid}:${crypto.randomUUID()}`;
  const existing = summary();
  const paths = manifest.cohort.map(entry => entry.point.path!);
  const prior = loadJudgeJob();
  const sameQueue = prior?.queue.length === paths.length && prior.queue.every((file, index) => file === paths[index]);
  const sameSelection = prior?.selection?.source === selection.source && prior.selection.model === selection.model && prior.selection.reasoningEffort === selection.reasoningEffort;
  const takeoverLeaseId = prior?.state === "running" && sameQueue && sameSelection && ownerExited(prior.ownerPid) ? prior.leaseId : undefined;
  if (!claimJudgeJob({ state: "running", total: manifest.cohort.length, done: existing.terminal, judged: (existing.counts.scored ?? 0) + (existing.counts.insufficient ?? 0), failed: existing.counts.unavailable ?? 0, judge: selection.judgeName, selection, startedAt: Date.now(), finishedAt: null, lastError: null, queue: paths, leaseId, ownerPid: process.pid, heartbeatAt: Date.now() }, { takeoverLeaseId })) {
    fs.closeSync(journal); fs.unlinkSync(lock);
    throw new Error("Another durable judge job is running; cohort not dispatched");
  }
  const heartbeat = setInterval(() => { if (!heartbeatJudgeJob(leaseId)) halted = "Cohort lease lost"; }, 5000);
  heartbeat.unref();
  let independentHeartbeat: Awaited<ReturnType<typeof startCohortHeartbeat>> | undefined;
  const stop = () => { halted = "Cohort worker interrupted; current reviews will finish before stopping"; };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    independentHeartbeat = await startCohortHeartbeat(leaseId, detail => { halted = detail; });
    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (next < queue.length && !halted) {
        if (!judgeJobLeaseOwned(leaseId)) { halted = "Cohort lease lost"; break; }
        const index = queue[next++];
        const { point, original } = manifest.cohort[index];
        let result: Awaited<ReturnType<typeof reviewSessionOutcome>>;
        let attempts = Number(rows.get(index)?.attempts ?? 0);
        do {
          attempts++;
          result = await reviewSessionOutcome(point, selection, timeoutMs, leaseId);
          if (/judge job lease lost/i.test(result.error ?? "")) { halted = "Cohort lease lost"; break; }
          if (result.status !== "blocked" || /file no longer exists|no conversational|limit|429|budget/i.test(result.error ?? "")) break;
          if (!halted && attempts < 3) await new Promise(resolve => setTimeout(resolve, 2000));
        } while (!halted && attempts < 3);
        const unavailable = /file no longer exists|no conversational/i.test(result.error ?? "");
        const receipt = result.status === "insufficient" ? loadInsufficientJudgments().get(point.path!) : result.status === "scored" ? loadJudgments().get(point.path!) : undefined;
        const actualModel = runtimeModel(result.sessionId);
        if (actualModel && actualModel !== selection.model) halted = `Runtime model mismatch: ${actualModel}`;
        if (/limit|429|budget/i.test(result.error ?? "")) halted = result.error;
        const row = { index, file: point.path, cohortDigest: manifest.digest, status: unavailable ? "unavailable" : result.status, attempts, oldScore: original.score, score: receipt?.score ?? null, reasons: receipt?.reasons ?? [], error: result.error, providerSessionId: result.sessionId, configuredModel: selection.model, runtimeModel: actualModel ?? "unverified", reviewedAt: new Date().toISOString(), receipt };
        fs.writeSync(journal, JSON.stringify(row) + "\n"); fs.fsyncSync(journal);
        rows.set(index, row); atomicJson(path.join(dir, "summary.json"), summary());
        if (!updateJudgeJobProgress(leaseId, { ok: result.status !== "blocked", error: result.error })) halted = "Cohort lease lost";
        console.log(JSON.stringify({ index, status: row.status, score: row.score, ...summary() }));
      }
    }));
    atomicJson(path.join(dir, "summary.json"), summary());
    console.log(JSON.stringify(summary(), null, 2));
    if (summary().remaining) process.exitCode = 1;
    if (summary().remaining || halted) interruptJudgeJob(leaseId, halted ?? "Cohort has blocked reviews; resume with the same manifest");
    else finishJudgeJob(leaseId);
  } finally {
    clearInterval(heartbeat);
    await independentHeartbeat?.stop();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    if (judgeJobLeaseOwned(leaseId)) interruptJudgeJob(leaseId, "Cohort worker stopped before completion");
    fs.closeSync(journal); fs.unlinkSync(lock);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
