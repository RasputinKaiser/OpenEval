/** Synthetic local benchmark. Use an isolated OPENEVAL_DATA_ROOT. No providers or real sessions. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import { _setCollectionSourceDefsForTest } from "../../lib/collection/sources";
import { advanceReplay, replayEvents } from "../../lib/replay/service";
import { closeReplayDb } from "../../lib/replay/store";

if (!process.env.OPENEVAL_DATA_ROOT) throw new Error("Set OPENEVAL_DATA_ROOT to an isolated benchmark directory.");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "openeval-replay-bench-"));
const id = `bench-${randomUUID()}`;
const file = path.join(root, "bench.jsonl");
const count = 12000;
const rows = [{ type: "system", sessionId: id, timestamp: "2026-09-27T00:00:00Z" }, ...Array.from({ length: count }, (_, i) => ({ type: "user", timestamp: "2026-09-27T00:00:01Z", message: { content: `event ${i}: ${"bounded evidence ".repeat(128)}` } }))];
fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
_setCollectionSourceDefsForTest([{ id, label: "Synthetic replay benchmark", roots: [root], format: "jsonl-dir", parseable: true }]);
try {
  const began = performance.now(); let manifest = advanceReplay(id, id); const cold = performance.now() - began;
  let batches = 1;
  while (manifest.status === "indexing") { manifest = advanceReplay(id, id); batches++; }
  const indexMs = performance.now() - began;
  const warm: number[] = [];
  let bytesRead = 0;
  const original = fs.readSync;
  fs.readSync = ((...args: Parameters<typeof fs.readSync>) => { const n = original(...args); bytesRead += n; return n; }) as typeof fs.readSync;
  try { for (let i = 0; i < 20; i++) { const start = performance.now(); advanceReplay(id, id); warm.push(performance.now() - start); } }
  finally { fs.readSync = original; }
  warm.sort((a, b) => a - b);
  const seekStart = performance.now(); const page = replayEvents(id, id, manifest.generation, { offset: 10000 });
  const report = { synthetic: true, sourceBytes: fs.statSync(file).size, events: manifest.count, batches,
    firstWindowMs: cold, indexMs, warmMedianMs: warm[9], warmP95Ms: warm[18], unchangedPollSourceBytesRead: bytesRead,
    seekMs: performance.now() - seekStart, pageEvents: page.events.length, pageBytes: Buffer.byteLength(JSON.stringify(page)),
    rssBytes: process.memoryUsage().rss, browserMemory: "not measured", node: process.version };
  console.log(JSON.stringify(report, null, 2));
  if (page.events.length > 240 || manifest.count !== count + 1 || bytesRead !== 0) process.exitCode = 1;
} finally { closeReplayDb(); _setCollectionSourceDefsForTest(null); fs.rmSync(root, { recursive: true, force: true }); }
