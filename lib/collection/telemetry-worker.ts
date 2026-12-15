import {foreground} from "../history-scheduler";
import {readerUsage} from "../reader-budget";
import type {AnalysisRequest,analysisResponse} from "./telemetry-response";
type AnalysisReply=Awaited<ReturnType<typeof analysisResponse>>;
import { Worker, MessageChannel } from "node:worker_threads";
import { existsSync } from "node:fs";
import path from "node:path";
import type { TelemetryQuery, TelemetryReport } from "./session-telemetry";

// Only projected reports cross the worker boundary. Keep the full parsed
// collection and selection caches on one thread, including during exports.
interface RequestData { generation?:number; query: TelemetryQuery; refresh: boolean; download: boolean }
type Reply = {expired:true} | { report: TelemetryReport; stream?: ReadableStream<Uint8Array> } | { incomplete: true };
let worker: Worker | undefined;
const idleMs = Math.max(1000, Math.min(3600000, Number(process.env.OPENEVAL_TELEMETRY_IDLE_MS) || 120000));
const leases = new WeakMap<Worker, { active: number; timer?: NodeJS.Timeout }>();

function acquire(thread: Worker) {
  const state = leases.get(thread) ?? { active: 0 };
  leases.set(thread, state);
  clearTimeout(state.timer);
  state.active++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--state.active || worker !== thread) return;
    state.timer = setTimeout(() => {
      if (worker !== thread || state.active) return;
      worker = undefined;readerUsage().telemetry=undefined;
      void thread.terminate();
    }, idleMs);
    state.timer.unref();
  };
}

// A transferred stream still depends on its producer after headers arrive.
// Keep the worker alive until EOF, reader cancellation or client disconnect.
function trackExport(stream: ReadableStream<Uint8Array>, signal: AbortSignal, done: () => void) {
  const reader = stream.getReader();
  const finish = () => { signal.removeEventListener("abort", abort); done(); };
  const abort = () => { void reader.cancel().catch(() => {}); finish(); };
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await reader.read();
        if (next.done) { controller.close(); finish(); }
        else controller.enqueue(next.value);
      } catch (error) { finish(); controller.error(error); }
    },
    async cancel(reason) {
      try { await reader.cancel(reason); } finally { finish(); }
    },
  });
}
const bundle = path.resolve(".next/openeval-worker.cjs");
const compiled = !process.env.OPENEVAL_BUILD_DIR && process.env.NODE_ENV==="production" && existsSync(bundle);
const workerAvailable = compiled || existsSync(path.resolve("node_modules/tsx/package.json"))
  && existsSync(path.resolve("lib/collection/telemetry-response.ts"));
let stats = {budget:{autoMs:10000},generated:0,dirty:false,roots:0,failures:0};
function localStatus(visible=false) {
  if (visible && worker) acquire(worker)();
  if (!workerAvailable) return {...stats, active:false, due:false, fallback:true};
  return {...stats, compiled, active:!!worker, due:!worker || (stats.dirty && Date.now()-stats.generated>=stats.budget.autoMs) || Date.now()-stats.generated >= (stats.roots && !stats.failures ? 180000 : 30000)};
}
function start() {
  const thread = new Worker(`
    const { parentPort, workerData } = require("node:worker_threads");
    if (workerData.endsWith(".ts")) require("tsx/cjs/api").register();
    const { telemetryResponse,analysisResponse,startMonitoring } = require(workerData);
    startMonitoring(value=>parentPort.postMessage(value));
    parentPort.on("message", async ({ input, port }) => {
      try {
        const result = await (input.kind ? analysisResponse(input) : telemetryResponse(input));
        port.postMessage(result, result.stream ? [result.stream] : []);
      } catch { port.postMessage({ failed: true }); }
      finally { port.close(); }
    });
  `, { eval: true, execArgv: [], workerData: compiled ? bundle : path.resolve("lib/collection/telemetry-response.ts") });
  thread.on("message",value=>{if (worker===thread){stats=value;readerUsage().telemetry=value.heap;}});
  const reset = () => { if (worker === thread){worker = undefined;readerUsage().telemetry=undefined;} };
  thread.once("error", reset);
  thread.once("exit", reset);
  thread.unref();
  return thread;
}

function localRequest(input: RequestData, signal: AbortSignal): Promise<Reply>;
function localRequest(input: AnalysisRequest, signal: AbortSignal): Promise<AnalysisReply>;
async function localRequest(input: RequestData|AnalysisRequest, signal: AbortSignal): Promise<Reply|AnalysisReply> {
  return foreground(async()=>{
  signal.throwIfAborted();
  // Installations that omit development dependencies can use the bundled reader.
  if (!workerAvailable) {
    const local=await import("./telemetry-response");
    return "kind" in input?local.analysisResponse(input):local.telemetryResponse(input);
  }
  const thread = worker ??= start();
  const release = acquire(thread);
  let streaming = false;
  try {
    const reply = await new Promise<Reply|AnalysisReply>((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      const fail = () => reject(new Error("Telemetry worker stopped"));
      const abort = () => { port1.close(); reject(signal.reason); };
      const timeout = setTimeout(() => {
        if (worker === thread) worker = undefined;
        void thread.terminate();
        port1.close();
        fail();
      }, 300_000);
      signal.addEventListener("abort", abort, { once: true });
      port1.once("close", () => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
        fail(); // no effect after an ordinary reply
      });
      port1.once("message", (reply: Reply | AnalysisReply | { failed: true }) => {
        if ("failed" in reply) fail();
        else resolve(reply);
        port1.close();
      });
      thread.postMessage({ input, port: port2 }, [port2]);
    });
    if ("stream" in reply && reply.stream) {
      reply.stream = trackExport(reply.stream, signal, release);
      streaming = true;
    }
    return reply;
  } finally { if (!streaming) release(); }
  });
}

// Next server entrypoints can load separate module graphs. A single worker
// owns the monitor, generation-pinned pages and export leases in each process.
const runtime=globalThis as typeof globalThis & {oeTelemetryRuntime?:{status:typeof localStatus;request:typeof localRequest}};
const shared=runtime.oeTelemetryRuntime??={status:localStatus,request:localRequest};
export const telemetryStatus=shared.status;
export const requestTelemetry=shared.request;
