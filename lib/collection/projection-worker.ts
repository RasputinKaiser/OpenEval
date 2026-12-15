import path from "node:path";
import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
export function projectionWorker<T>(
  kind: "dashboard" | "observation",
  legacy = false,
) {
  const bundle = path.resolve(
    process.env.OPENEVAL_BUILD_DIR || ".next",
    kind + "-worker.cjs",
  );
  const entry =
    process.env.NODE_ENV === "production" && existsSync(bundle)
      ? bundle
      : path.resolve(
          kind === "dashboard"
            ? "lib/collection/dashboard-projection.ts"
            : "lib/dashboard-observation.ts",
        );
  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(
      `
    const {parentPort,workerData}=require("node:worker_threads")
    if(workerData.entry.endsWith(".ts"))require("tsx/cjs/api").register()
    const api=require(workerData.entry)
    const result=workerData.kind==="dashboard"?api.dashboardProjection(workerData.legacy):api.deriveObservation()
    Promise.resolve(result).then(value=>parentPort.postMessage(value))
  `,
      { eval: true, execArgv: [], workerData: { entry, legacy, kind } },
    );
    const timer = setTimeout(() => {
      reject(Error("Dashboard refresh timed out"));
      void worker.terminate();
    }, 300000);
    worker.once("message", (value) => {
      clearTimeout(timer);
      resolve(value);
      void worker.terminate();
    });
    worker.once("error", reject);
    worker.once("exit", () => {
      clearTimeout(timer);
      reject(Error("Dashboard worker stopped"));
    });
  });
}
