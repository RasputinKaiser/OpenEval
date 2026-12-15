import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

test("cohort heartbeat survives a blocked main thread and cannot renew a replacement lease", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cohort-heartbeat-"));
  const file = path.join(root, "probe.cjs");
  fs.writeFileSync(file, `
    const assert = require("node:assert/strict");
    const { startCohortHeartbeat } = require(${JSON.stringify(path.resolve("lib/insights/cohort-heartbeat.ts"))});
    const { claimJudgeJob, loadJudgeJob } = require(${JSON.stringify(path.resolve("lib/live-cache.ts"))});
    (async () => {
      const job = { state: "running", total: 1, done: 0, judged: 0, failed: 0, judge: "stub", startedAt: Date.now(), finishedAt: null, lastError: null, queue: [], leaseId: "probe", ownerPid: process.pid, heartbeatAt: Date.now() };
      assert.equal(claimJudgeJob(job), true);
      let lost;
      const heartbeat = await startCohortHeartbeat("probe", detail => { lost = detail; }, 20);
      try {
        const before = Date.now();
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
        assert.ok(loadJudgeJob().heartbeatAt > before, "heartbeat must advance while the main event loop is blocked");
        const replacementTime = Date.now();
        assert.equal(claimJudgeJob({ ...job, leaseId: "replacement", heartbeatAt: replacementTime }, { takeoverLeaseId: "probe" }), true);
        const deadline = Date.now() + 5000;
        while (!lost && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
        assert.match(lost ?? "", /lease lost/);
        assert.equal(loadJudgeJob().leaseId, "replacement");
        assert.equal(loadJudgeJob().heartbeatAt, replacementTime);
      } finally { await heartbeat.stop(); }
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `);
  try {
    const result = await promisify(execFile)(process.execPath, ["--import", "tsx", file], { cwd: process.cwd(), env: { ...process.env, OPENEVAL_DATA_ROOT: root }, timeout: 30_000 });
    assert.equal(result.stderr, "");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
