import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inventoryStamp } from "../lib/collection/history-engine";
import { RefreshWindow } from "../lib/collection/refresh-window";
import { coordinates, allowedTurns } from "../lib/atlas/passage-index";
import { organize } from "../lib/atlas/passages";
import type { Trace } from "../lib/atlas/genealogy";
import { historyMap } from "../lib/collection/history-map";
import type { LiveSession } from "../lib/live";
import { updateWorkspace, workspaces } from "../components/workspace-store";

test("source fingerprint detects equal-size replacements, WAL growth and missing inputs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oe-stamps-"));
  const file = path.join(dir, "test");
  try {
    assert.equal(inventoryStamp([file], false), undefined);
    fs.writeFileSync(file, "one");
    const a = inventoryStamp([file], false);
    fs.writeFileSync(file + ".next", "two");
    fs.renameSync(file + ".next", file);
    assert.notEqual(inventoryStamp([file], false), a);
    const plain = inventoryStamp([file], false),
      ledger = inventoryStamp([file], true);
    fs.writeFileSync(file + "-wal", "more");
    assert.equal(inventoryStamp([file], false), plain);
    assert.notEqual(inventoryStamp([file], true), ledger);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
test("coordinates apply date, role and automation filters before ranking", () => {
  const at = Date.parse("2026-05-01");
  const block = coordinates(
    ["user", "assistant", "user", "user"].map((role, i) => ({
      role,
      at: i === 3 ? at + 86400000 : at,
      automatic: i === 2,
      text: "",
      turn: i + 1,
    })),
  );
  assert.deepEqual(
    [...allowedTurns([block], { role: "user", until: "2026-05-01" })],
    [1],
  );
  assert.deepEqual(
    [...allowedTurns([block], { automation: true, since: "2026-05-02" })],
    [4],
  );
  assert.deepEqual([...allowedTurns([block], { role: "assistant" })], [2]);
});
test("deep results separate suggestions, deduplicate chats and paginate exact matches", () => {
  const hits = Array.from(
    { length: 30 },
    (_, i) => ({ track: 1, at: i, role: "user" }) as Trace,
  );
  const r = organize(
    [...hits, { ...hits[0], similarity: 0.6 }, { ...hits[0], similarity: 0.7 }],
    { page: 2 },
  );
  assert.equal(r.total, 30);
  assert.equal(r.exact.length, 6);
  assert.equal(r.chats, 1);
  assert.deepEqual(
    r.related.map((x) => x.similarity),
    [0.7],
  );
});
test("project comparison reconciles daily counts with full-year totals", () => {
  const now = Date.UTC(2026, 9, 23);
  const h = historyMap(
    Array.from(
      { length: 380 },
      (_, i) =>
        ({
          startedAt: now - i * 86400000,
          project: "p" + (i % 3),
        }) as LiveSession,
    ),
    now,
  );
  assert.equal(
    h.projects.reduce((n, p) => n + p.count, 0),
    365,
  );
  for (const p of h.projects)
    assert.equal(
      p.daily.reduce((n, x) => n + x, 0),
      p.count,
    );
});
test("workspace updates preserve views, reject external destinations and stale edits", () => {
  let raw = "";
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => raw || null,
      setItem: (_: string, value: string) => {
        raw = value;
      },
    },
  });
  try {
    const item = {
      id: crypto.randomUUID(),
      at: 1,
      name: "River",
      points: [{ href: "/investigate#view=Source&split=55", label: "Water" }],
      notes: "One",
    };
    updateWorkspace(item);
    updateWorkspace({ ...item, at: 2, notes: "Two" }, 1);
    assert.throws(() => updateWorkspace(item, 1));
    assert.throws(() =>
      updateWorkspace(
        { ...item, points: [{ href: "https://example.com", label: "bad" }] },
        2,
      ),
    );
    assert.equal(workspaces()[0].notes, "Two");
  } finally {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
test("dashboard counters distinguish cold reads from saved results and joined jobs", async () => {
  const counters = {
    reads: 0,
    served: 0,
    joined: 0,
    started: 0,
    completed: 0,
    failed: 0,
  };
  const cache = new RefreshWindow<number>(5000, 2, counters);
  const get = () =>
    cache.get(
      "k",
      async () => 8,
      () => undefined,
    );
  await Promise.all([get(), get()]);
  await get();
  assert.equal(counters.served, 1);
  assert.equal(counters.reads, 3);
  assert.equal(counters.joined, 1);
  assert.equal(counters.completed, 1);
});

import { routeActive } from "../components/navigation";
test("desktop and mobile use the same exclusive current-page decisions", () => {
  assert.equal(routeActive("/collection/reading", "/collection"), false);
  assert.equal(routeActive("/collection/session", "/collection"), true);
  assert.equal(routeActive("/runs/compare", "/runs"), false);
  assert.equal(routeActive("/runs/abcdef", "/runs"), true);
  assert.equal(routeActive("/passages", "/passages"), true);
});
