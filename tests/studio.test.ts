import test from "node:test";
import assert from "node:assert/strict";
import { history } from "../lib/atlas/history";
import { chronicle } from "../lib/atlas/biography";
import type { Trace } from "../lib/atlas/genealogy";

const day = 86400000;
const row = (
  track: number,
  d: number,
  text: string,
  source = "codex",
): Trace => ({
  track,
  turn: d,
  at: day * d,
  source,
  href: "/turn/" + track + "/" + d,
  role: "user",
  project: "p" + track,
  tags: "",
  model: "test",
  text,
});
const rows = [
  row(
    1,
    1,
    "Build terrain streaming around the village before measuring performance.",
  ),
  row(2, 1, "A completely unrelated request about typography."),
  row(1, 30, "The terrain streaming is broken whenever the map is large."),
  row(3, 87, "Verify terrain streaming with subagents in parallel.", "hemlock"),
  row(3, 89, "Revise the task artifact terrain streaming every day."),
  { ...row(3, 90, "Terrain streaming failed again."), role: "assistant" },
];
test("history distinguishes same-day activity from shared language and filters wrappers", () => {
  const h = history(rows, String, String, day * 91);
  assert.equal(h.count, 4);
  assert.equal(h.projects[0].peers[0].id, "2");
  assert.equal(h.projects[0].days[1].issues, 1);
  assert.equal(h.habits[0].n, 1);
  assert.equal(
    h.denominator.reduce((n, x) => n + x, 0),
    4,
  );
  assert.equal(h.feed.length, 1);
  assert.equal(h.feed[0].recent.href, rows[3].href);
  assert.deepEqual(h.feed[0].shared, ["terrain", "streaming"]);
  assert.equal(history(rows, String, String, day * 130).feed.length, 0);
});
test("biography connects the original prompt, a problem and later verification across harnesses", () => {
  const book = chronicle([...rows].reverse(), String);
  const t = book.threads[0];
  assert.deepEqual(
    t.points.map((p) => p.kind),
    ["Request", "Problem", "Verification"],
  );
  assert.equal(t.days, 86);
  for (const p of t.points) assert.ok(p.text.includes(p.quote));
  assert.equal(t.points[2].href, rows[3].href);
  assert.equal(chronicle(rows.slice(0, 1), String).threads.length, 0);
});

import { fingerprint, possible } from "../lib/atlas/prefilter";
import { indexedWindow } from "../lib/atlas/window";
import { openMining } from "../lib/mining/store";
import { capture } from "../lib/atlas/capture";
test("depth filter preserves every substring including short and non-ASCII terms", () => {
  const text = "Storage CleANup — Grüße 🪵保存する";
  const bits = fingerprint([
    { text, turn: 4, role: "user", at: 8, automatic: false },
  ]);
  const lower = text.toLowerCase();
  for (let i = 0; i < lower.length; i++)
    for (let end = i + 1; end <= lower.length; end++)
      assert.ok(possible(bits, [lower.slice(i, end)]));
  assert.equal(possible(bits, ["unknown-item-90000"]), false);
});
test("indexed windows require the exact revision and page across gaps", () => {
  const db = openMining(":memory:", true);
  try {
    db.exec("INSERT INTO tracks VALUES(1,'codex','one','revision',0,0,0)");
    const put = capture(db, 1, "forest", "test");
    for (let turn = 100; turn <= 5000; turn += 100) {
      db.prepare(
        "INSERT INTO signals(track,turn,kind,at,bytes) VALUES(1,?,'user',1,40)",
      ).run(turn);
      put(
        { preview: "original prompt " + turn } as Parameters<typeof put>[0],
        { kind: "user", turn } as Parameters<typeof put>[1],
      );
    }
    const get = (rev: string, n: number) =>
      indexedWindow(db, "codex", "one", rev, n);
    assert.equal(get("wrong", 2200), undefined);
    assert.equal(get("revision", 2201), undefined);
    const window = get("revision", 2200)!;
    assert.equal(window.previous, 100);
    assert.equal(window.next, 4300);
    assert.equal(window.turns[20].text, "original prompt 2200");
  } finally {
    db.close();
  }
});
