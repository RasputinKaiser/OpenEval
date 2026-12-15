// Run against an explicitly chosen, loopback-only OpenEval server. Never
// persist session identifiers or response bodies in benchmark history.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
const port = Number(process.argv[2] || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error("Expected local port");
const base = "http://127.0.0.1:" + port + "/api/telemetry?";
async function read(query) {
  const response = await fetch(base + query, {
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) throw Error("Telemetry HTTP " + response.status);
  return response.json();
}
const initial = await read("status=diagnostics");
const row = { at: new Date().toISOString(), workerWasActive: initial.active };
const origin = "http://127.0.0.1:" + port;
async function sample(path, body) {
  const start = performance.now();
  const r = await fetch(origin + path, {
    signal: AbortSignal.timeout(120000),
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!r.ok) throw Error(path.split("?")[0] + " HTTP " + r.status);
  const text = await r.text();
  const data = JSON.parse(text);
  return { ms: Math.round(performance.now() - start), data, bytes: Buffer.byteLength(text) };
}
const landing = "/api/collection?quick=1&rollup=1&legacy=0&limit=80";
const first = await sample(landing + "&refresh=1");
row.collection = first.ms;
const initialGeneration = first.data.generatedAtMs;
// Match the browser's saved-view handoff. A second request joins the scan
// and must return its outcome, even on a very large history.
const settled = first.data.refreshing ? await sample(landing + "&wait=1") : undefined;
const latest = (settled ?? first).data;
row.collectionReady = first.ms + (settled?.ms ?? 0);
row.collectionRequests = settled ? 2 : 1;
row.collectionJsonBytes = first.bytes + (settled?.bytes ?? 0);
assert(
  !latest.refreshError &&
    !latest.partial &&
    !latest.stale &&
    !latest.refreshing,
  "Collection incomplete",
);
if (first.data.refreshing)
  assert(
    latest.generatedAtMs > initialGeneration,
    "Collection generation stalled",
  );
assert(latest.sessions.length <= 80, "Landing payload exceeded 80");
row.collectionSessions = latest.totalParsedSessions;
const engine = (await sample("/api/diagnostics?engine=1")).data;
row.reconcile = engine.collection.lastMs;
row.rss = engine.rss;
row.indexBytes = engine.mining;
row.cycles = engine.service?.cycles;
if (engine.archive?.records) {
  const q = {
    view: "passages",
    corpus: "archive",
    feature: "project history",
    deep: true,
    semantic: true,
  };
  const a = await sample("/api/atlas", q),
    b = await sample("/api/atlas", q);
  const results = a.data.passages;
  assert(
    results &&
      !results.stats.failed &&
      results.stats.covered === results.stats.sessions,
    "Archive coverage incomplete",
  );
  const ids = (r) => {
    const { total, exact, related } = r.data.passages;
    return [total, exact.map(x => x.href), related.map(x => [x.href, x.similarity])];
  };
  if (JSON.stringify(ids(a)) !== JSON.stringify(ids(b)))
    throw Error("Search order changed during benchmark");
  row.search = a.ms;
  row.repeat = b.ms;
  row.spans = results.stats.spans;
}
for (const [key, query] of [
  ["initial", ""],
  ["refresh", "&quick=1&refresh=1&wait=1"],
  ["page", "&page=2"],
  ["sort", "&order=slow"],
]) {
  const t = performance.now();
  const result = await read("days=all" + query);
  if (
    result.partial ||
    result.stale ||
    result.refreshing ||
    result.failedRefresh ||
    !Number.isSafeInteger(result.current?.sessions)
  )
    throw Error("Incomplete telemetry");
  row[key] = Math.round(performance.now() - t);
  row.sessions = result.current.sessions;
}
const state = await read("status=diagnostics");
Object.assign(row, {
  heap: state.heap,
  compiled: state.compiled,
  fallback: state.fallback,
  changed: state.changed,
  directoryHits: state.directoryHits,
});
if (process.argv.includes("--cold")) {
  const sample = execFileSync(
    process.execPath,
    ["--import", "tsx", "scripts/cold-history.ts"],
    { timeout: 240000, encoding: "utf8" },
  );
  Object.assign(row, JSON.parse(sample.trim()));
}
const dir = path.resolve(process.env.OPENEVAL_DATA_ROOT || ".", "data");
fs.mkdirSync(dir, { recursive: true });
const target = path.join(dir, "history-benchmarks.json");
const prior = fs.existsSync(target)
  ? JSON.parse(fs.readFileSync(target, "utf8"))
  : [];
const tmp = target + "." + process.pid;
fs.writeFileSync(tmp, JSON.stringify([...prior.slice(-99), row]), {
  flag: "wx",
  mode: 0o600,
});
fs.renameSync(tmp, target);
const previous = prior.at(-1);
const comparisons = Object.fromEntries(
  [
    "coldCollection",
    "coldTelemetry",
    "coldSearch",
    "collection",
    "collectionReady",
    "collectionRequests",
    "collectionJsonBytes",
    "reconcile",
    "refresh",
    "search",
    "repeat",
    "rss",
    "indexBytes",
  ]
    .filter((k) => Number.isFinite(previous?.[k]) && Number.isFinite(row[k]))
    .map((k) => [
      k,
      { previous: previous[k], current: row[k], delta: row[k] - previous[k] },
    ]),
);
console.log(row, comparisons);
