import path from "node:path";
import { Worker } from "node:worker_threads";

/** Keep the lease fresh even while the transcript reader blocks the main thread. */
export async function startCohortHeartbeat(
  leaseId: string,
  onLost: (detail: string) => void,
  intervalMs = 5000,
): Promise<{ stop: () => Promise<void> }> {
  const worker = new Worker(`
    const { parentPort, workerData } = require("node:worker_threads");
    require("tsx/cjs/api").register();
    const { heartbeatJudgeJob } = require(workerData.module);
    const tick = () => {
      if (heartbeatJudgeJob(workerData.leaseId)) return true;
      parentPort.postMessage({ type: "lost" });
      return false;
    };
    if (tick()) {
      parentPort.postMessage({ type: "ready" });
      const timer = setInterval(() => { if (!tick()) clearInterval(timer); }, workerData.intervalMs);
    }
  `, {
    eval: true,
    execArgv: [],
    workerData: { leaseId, intervalMs, module: path.resolve("lib/live-cache.ts") },
  });
  let stopped = false;
  let failed = false;
  const reportLost = (detail: string) => {
    if (stopped || failed) return;
    failed = true;
    onLost(detail);
  };
  await new Promise<void>((resolve, reject) => {
    let ready = false;
    worker.on("message", message => {
      if (stopped) return;
      if (message.type === "ready") { ready = true; resolve(); }
      if (message.type === "lost") {
        const detail = "Cohort heartbeat lease lost";
        reportLost(detail);
        if (!ready) reject(new Error(detail));
      }
    });
    worker.on("error", error => {
      if (stopped) return;
      reportLost(`Cohort heartbeat failed: ${error.message}`);
      if (!ready) reject(error);
    });
    worker.on("exit", code => {
      if (stopped) return;
      const detail = `Cohort heartbeat exited (${code})`;
      reportLost(detail);
      if (!ready) reject(new Error(detail));
    });
  }).catch(async error => { stopped = true; await worker.terminate(); throw error; });
  worker.unref();
  return { stop: async () => { stopped = true; await worker.terminate(); } };
}
