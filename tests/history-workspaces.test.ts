import { test } from "node:test";
import assert from "node:assert/strict";
import { incrementalRollup } from "../lib/collection/rollup-journal";
import { buildRollup } from "../lib/collection/rollup";
import type { LiveSession } from "../lib/live/types";
import { mergePassages } from "../lib/atlas/join-passages";
import type { Trace } from "../lib/atlas/genealogy";
import type { Track } from "../lib/atlas/dig";
import { workspaceActive, workspaceFor } from "../components/navigation";
import { RefreshWindow } from "../lib/collection/refresh-window";

test("incremental rollups match full history through edits, removal and a new calendar week", () => {
  const now = Date.parse("2026-12-13T14:00:00Z");
  const rows = Array.from(
    { length: 160 },
    (_, i) =>
      ({
        startedAt: now - i * 1000,
        lastEventAt: now + i,
        sourceId: i % 2 ? "codex" : "hemlock",
        project: "p" + (i % 13),
        model: "m" + (i % 4),
        costUsd: i / 4,
        metricSources: { cost: i % 5 ? "inferred" : "measured" },
        isSubagent: i % 3 === 0,
        toolCalls: i,
        inputTokens: i,
        outputTokens: i + 1,
      }) as unknown as LiveSession,
  );
  const first = incrementalRollup(rows, [], now);
  assert.deepEqual(first.result, buildRollup(rows, { now }));
  assert.equal(incrementalRollup(rows, first.parts, now).reused, 32);
  rows[1] = {
    ...rows[1],
    project: "moved",
    costUsd: 10000,
    model: "new",
    lastEventAt: now + 1000,
  };
  const second = incrementalRollup(rows, first.parts, now);
  assert.equal(second.reused, 31);
  assert.deepEqual(second.result, buildRollup(rows, { now }));
  rows.splice(1, 1);
  assert.deepEqual(
    incrementalRollup(rows, second.parts, now).result,
    buildRollup(rows, { now }),
  );
  const later = now + 7 * 86400000;
  assert.deepEqual(
    incrementalRollup(rows, second.parts, later).result,
    buildRollup(rows, { now: later }),
  );
});

test("only a matched session and identical indexed turn collapse into a single hit", () => {
  const a = {
    track: 12,
    turn: 4,
    role: "user",
    at: 123,
    proof: "full-text",
    href: "live",
  } as Trace;
  const tail = { ...a, track: 1 };
  const retained = new Map([
    [
      1,
      { id: 1, revision: "tail:00000000-0000-0000-0000-000000000001" } as Track,
    ],
  ]);
  const paired = new Map([[1, { id: 12 } as Track]]);
  const live = [a];
  assert.equal(
    mergePassages(
      live,
      [tail, { ...tail, turn: 5 }, { ...tail, proof: "different" }],
      retained,
      paired,
    ),
    1,
  );
  assert.equal(live.length, 3);
  assert.equal(live[0].href, "live");
  assert.match(live[1].href, /^\/passages\/read#rev=tail%3A.*turn=5/);
  assert.equal(mergePassages(live, [tail], retained, new Map()), 0);
  assert.equal(live[3].track, -1);
});
test("background and display subscribers share one refresh with different freshness requirements", async () => {
  const jobs = new RefreshWindow<number>(1000);
  let finish!: (v: number) => void;
  const fresh = jobs.get(
    "all",
    () =>
      new Promise<number>((r) => {
        finish = r;
      }),
    () => 1,
    true,
    true,
    true,
  );
  const stale = await jobs.get(
    "all",
    async () => 99,
    () => 1,
    false,
    true,
  );
  assert.equal(stale.refreshing, true);
  assert.equal(stale.value, 1);
  finish(5);
  assert.equal((await fresh).value, 5);
});
test("workspace roots remain selected for deep links without stealing the reading library", () => {
  for (const [path, parent] of [
    ["/activity", "/live"],
    ["/mining", "/passages"],
    ["/passages/read", "/passages"],
    ["/chronicle", "/investigate"],
    ["/lab", "/investigate"],
    ["/museum", "/atlas"],
    ["/cases", "/runs"],
    ["/accuracy", "/runs"],
    ["/collection/timeline", "/collection"],
  ]) {
    assert.equal(workspaceFor(path)?.[0], parent);
    assert(workspaceActive(path, parent));
  }
  assert(!workspaceActive("/collection/reading", "/collection"));
});
