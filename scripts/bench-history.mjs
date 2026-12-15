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
  const data = await r.json();
  return { ms: Math.round(performance.now() - start), data };
}
const landing = "/api/collection?quick=1&rollup=1&legacy=0&limit=80";
const first = await sample(landing + "&refresh=1");
row.collection = first.ms;
const initialGeneration = first.data.generatedAtMs;
let latest = first.data;
const deadline = Date.now() + 180000;
while (latest.refreshing && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 125));
  latest = (await sample(landing)).data;
}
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
  const ids = (r) => r.data.passages.exact.map((x) => x.href);
  if (JSON.stringify(ids(a)) !== JSON.stringify(ids(b)))
    throw Error("Search order changed during benchmark");
  row.search = a.ms;
  row.repeat = b.ms;
  row.spans = results.stats.spans;
}
for (const [key, query] of [
  ["initial", ""],
  ["refresh", "&refresh=1"],
  ["page", "&page=2"],
  ["sort", "&order=slow"],
]) {
  const t = performance.now();
  const result = await read("days=all" + query);
  if (
    result.partial ||
    result.stale ||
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
