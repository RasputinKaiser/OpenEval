import test from "node:test";
import assert from "node:assert/strict";
import { RefreshWindow } from "../lib/collection/refresh-window";
import { readHistory } from "../components/history-request";
import { SnapshotService } from "../lib/collection/snapshot-service";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test("opening saved history and waiting for its refresh reads disk once, even when the worker fails", async () => {
  const reports = new RefreshWindow<number>(6000);
  const scan = deferred<number>();
  let starts = 0, reads = 0;
  const load = () => { starts++; return scan.promise; };
  const saved = () => { reads++; return 3; };
  assert.deepEqual(await reports.get("all", load, saved, false, true),
    { value: 3, refreshing: true, failed: false });
  const followers = Array.from({ length: 6 }, () =>
    reports.get("all", load, saved, false, true, true));
  scan.reject(new Error("interrupted"));
  for (const result of await Promise.all(followers))
    assert.deepEqual(result, { value: 3, refreshing: false, failed: true });
  assert.equal(starts, 1);
  assert.equal(reads, 1);
  assert.deepEqual(await reports.get("all", async () => 4, saved, true, true, true),
    { value: 4, refreshing: false, failed: false });
  assert.equal(reads, 1);
});

test("delayed history startup reuses both foreground reads and still forces the next reconciliation", async t => {
  const { startHistoryService } = await import("../lib/collection/history-service");
  const { serviceState } = await import("../lib/collection/engine-status");
  const { quickDashboard } = await import("../lib/collection/quick-dashboard");
  const { quickTelemetry } = await import("../lib/collection/quick-telemetry");
  const { telemetryQuery } = await import("../lib/collection/session-telemetry");
  const state = serviceState();
  const previous = { ...state };
  t.after(() => { Object.assign(state, previous); });

  // Keep the production projection keys, expiry and coalescing. Replace only
  // the workers and the on-disk snapshots with deterministic input.
  const read = RefreshWindow.prototype.get;
  const loads = new Map<string, number>();
  t.mock.method(RefreshWindow.prototype, "get", function (this: RefreshWindow<unknown>,
    key: string, _load: unknown, _saved: unknown, ...flags: boolean[]) {
    return read.call(this, key, async () => {
      loads.set(key, (loads.get(key) ?? 0) + 1);
      return { data: { totalParsedSessions: 2 }, population: 2 };
    }, () => undefined, ...flags);
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stop = startHistoryService();
  t.after(stop);
  await Promise.all([quickDashboard(false), quickTelemetry(telemetryQuery.parse({ days: "30" }))]);
  assert.deepEqual([...loads.values()], [1, 1]);
  t.mock.timers.tick(800);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.cycles, 1);
  assert.deepEqual([...loads.values()], [1, 1], "fresh foreground work must satisfy startup");

  state.completedAt = 0;
  t.mock.timers.tick(5000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.cycles, 2);
  assert.deepEqual([...loads.values()], [2, 2], "the next watcher cycle must reconcile both views");
});

test("a waiting reader without previous evidence gets the real failure", async () => {
  const reports = new RefreshWindow<number>(6000);
  await assert.rejects(reports.get("new", async () => { throw Error("scan stopped"); },
    () => undefined, false, true, true), /scan stopped/);
});

test("a burst of new filters cannot bypass the worker limit or duplicate the next scan", async () => {
  const reports = new RefreshWindow<number>(6000, 1);
  const scan = deferred<number>();
  const none = () => undefined;
  const first = reports.get("all", () => scan.promise, none);
  let starts = 0;
  const calls = Array.from({ length: 5 }, () =>
    reports.get("project", async () => ++starts, none, false, true, true));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(starts, 0);
  scan.resolve(7);
  assert.equal((await first).value, 7);
  assert.deepEqual((await Promise.all(calls)).map(r => r.value), [1, 1, 1, 1, 1]);
  assert.equal(starts, 1);
});

test("an expanded Collection joins a forced rescan even while its previous rows are young", async () => {
  const scan = deferred<number>();
  let calls = 0;
  const snapshots = new SnapshotService({
    load: () => ++calls === 1 ? 80 : scan.promise,
    now: () => 100, maxAgeMs: 30000,
  });
  await snapshots.get();
  const refreshing = await snapshots.get({ forceRefresh: true });
  assert.equal(refreshing.refreshing, true);
  const waiting = snapshots.get({ waitForRefresh: true });
  const limited = await snapshots.get({
    loader: () => ({ value: 20, cacheable: false }), forceRefresh: true, waitForRefresh: true,
  });
  assert.equal(limited.value, 20);
  assert.equal(limited.partial, true);
  scan.resolve(160);
  const settled = await waiting;
  assert.equal(settled.value, 160);
  assert.equal(settled.refreshing, false);
  assert.equal(calls, 2);
});

type Sample = { refreshing: boolean; count: number };

test("visible history downloads just the finished scan, a new filter can also show its saved report", async () => {
  const params = new URLSearchParams("legacy=0&days=30&quick=1&wait=1&refresh=1");
  for (const mode of ["saved", "wait", "rescan"] as const) {
    const urls: URLSearchParams[] = [];
    const counts: number[] = [];
    const controller = new AbortController();
    const result = await readHistory<Sample>("/api/telemetry", params, controller.signal, mode,
      report => counts.push(report.count), async (url, init) => {
        const q = new URL(String(url), "https://local.invalid").searchParams;
        urls.push(q);
        assert.equal(init?.signal, controller.signal);
        assert.equal(init?.cache, "no-store");
        assert.equal(q.get("legacy"), "0");
        assert.equal(q.get("days"), "30");
        assert.equal(q.has("refresh"), mode === "rescan");
        return Response.json({ refreshing: !q.has("wait"), count: q.has("wait") ? 8 : 7 });
      });
    assert.equal(result.count, 8);
    assert.deepEqual(counts, mode === "saved" ? [7, 8] : [8]);
    assert.equal(urls.length, counts.length);
    assert.equal(urls.at(-1)?.get("wait"), "1");
  }
});

test("a slow response cannot shrink the list after loading more sessions", async () => {
  const controller = new AbortController();
  const response = deferred<Response>();
  const shown = [240];
  const pending = readHistory<Sample>("/api/collection", new URLSearchParams("limit=80"),
    controller.signal, "wait", report => shown.push(report.count), () => response.promise);
  controller.abort();
  response.resolve(Response.json({ count: 80, refreshing: false }));
  await assert.rejects(pending, { name: "AbortError" });
  assert.deepEqual(shown, [240]);
});

test("a server that never settles gets one follow-up, with a visible retry path", async () => {
  let requests = 0;
  const shown: number[] = [];
  await assert.rejects(readHistory<Sample>("/api/telemetry", new URLSearchParams(),
    new AbortController().signal, "saved", report => shown.push(report.count),
    async () => Response.json({ refreshing: true, count: ++requests })), /Rescan/);
  assert.equal(requests, 2);
  assert.deepEqual(shown, [1]);
});
