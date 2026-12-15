import path from "node:path";
import { Worker } from "node:worker_threads";
import { NextResponse } from "next/server";
import type { IndexProgress } from "@/lib/collection/search";
import { badRequest } from "@/lib/api-http";

export const dynamic = "force-dynamic";
let active: Worker | undefined;
let stop: Int32Array;
let status = "idle";
let progress: IndexProgress | undefined;
export function GET() {
  return NextResponse.json({status, progress}, {headers:{"Cache-Control":"private, no-store"}});
}

export async function POST(request: Request) {
  const action = (await request.json().catch(()=>null))?.action;
  if (action === "stop") {
    if (active) { Atomics.store(stop,0,1); status = "stopping"; }
    return GET();
  }
  if (action !== "start") return badRequest("Choose start or stop.");
  if (active) return GET();
  stop = new Int32Array(new SharedArrayBuffer(4));
  progress = undefined;
  status = "running";
  try {
    const thread = new Worker(`
      const { parentPort, workerData } = require("node:worker_threads");
      require("tsx/cjs/api").register();
      const { backgroundIndex } = require(workerData.file);
      backgroundIndex(workerData.stop, p => parentPort.postMessage(p))
        .catch(() => { process.exitCode = 1; });
    `, { eval:true, execArgv:[], resourceLimits:{maxOldGenerationSizeMb:256},
      workerData:{file:path.resolve("lib/collection/search.ts"),stop} });
    active = thread;
    thread.on("message", (p: IndexProgress) => { progress = p; });
    thread.once("error", () => { status = "failed"; });
    thread.once("exit", code => {
      status = code || !progress || status === "failed" ? "failed"
        : Atomics.load(stop,0) ? "stopped" : progress.lowSpace ? "low-space" : progress.failed ? "partial" : "complete";
      active = undefined;
    });
    thread.unref();
  } catch { status = "failed"; }
  return GET();
}
