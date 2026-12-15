import test from "node:test";
import assert from "node:assert/strict";
import { museum, lifetime } from "../lib/atlas/museum";
import { history } from "../lib/atlas/history";
import { scoreBlock, rankIndex } from "../lib/atlas/rank";
import { cosine } from "../lib/atlas/vector";
import Database from "better-sqlite3";
import type { Trace } from "../lib/atlas/genealogy";
const day = 86400000;
const line = (
  track: number,
  d: number,
  text: string,
  source = "codex",
): Trace => ({
  track,
  turn: d,
  text,
  source,
  href: "/session/" + track + "/" + d,
  at: d * day,
  role: "user",
  tags: "",
  model: "m",
  project: "test",
});
const rows = [
  line(1, 1, "Could we prototype a tidal orchard with seasonal shading?"),
  line(
    2,
    34,
    "Please add seasonal shading for the mountain terrain.",
    "hemlock",
  ),
  line(1, 39, "Instead of orchard sprites, use tiled geometry."),
  line(
    1,
    78,
    "The geometry stopped working after a regression.",
    "claude-code",
  ),
];
test("museum totals reconcile and cross-project links retain distinct sources", () => {
  const m = museum(rows, String, String, 130 * day);
  assert.equal(m.count, 4);
  assert.equal(
    m.periods.reduce((n, p) => n + p.n, 0),
    4,
  );
  assert.equal(
    m.exhibitions[0].months.reduce((n, v) => n + v, 0),
    3,
  );
  assert.equal(m.bridges.length, 1);
  assert.deepEqual(m.bridges[0].shared, ["seasonal", "shading"]);
  assert.equal(m.experiments[0].href, rows[0].href);
  assert.equal(m.harnesses.length, 3);
  assert.equal(
    history(
      [...rows, line(1, 40, "<system-reminder>ignore me")],
      String,
      String,
      130 * day,
      true,
    ).museum?.count,
    4,
  );
});
test("monthly series share UTC buckets, preserve empty counts and keep sample order", () => {
  const march = Date.UTC(2026, 2, 1);
  const messages = [
    { ...line(3, 3, "Verify the rendering"), at: march + day },
    { ...line(4, 4, "Test the filter"), at: march - 1 },
    { ...line(1, 1, "Adjust the typography"), at: Date.UTC(2025, 11, 31) },
    { ...line(2, 2, "Test and measure the view"), at: march },
    { ...line(5, 5, "Test again"), at: march + 3 * day },
    { ...line(6, 6, "Test again"), at: march, role: "assistant" as const },
    { ...line(7, 7, "<instructions>Test</instructions>"), at: march - 45 * day },
  ];
  const report = history(messages, String, String, march + 2 * day);
  assert.deepEqual(report.months, ["2025-12", "2026-02", "2026-03"]);
  assert.deepEqual(report.denominator, [1, 1, 2]);
  const verify = report.habits.find(item => item.name === "Verification")!;
  assert.deepEqual(verify.counts, [0, 1, 2]);
  assert.deepEqual(verify.samples.map(p => p.at), [march - 1, march, march + day]);
  for (const habit of report.habits) {
    assert.equal(habit.counts.length, report.months.length);
    assert.equal(habit.counts.reduce((a, b) => a + b, 0), habit.n);
  }
  assert.deepEqual(history([], String, String).denominator, []);
});

test("a later matching prompt in the same project excludes a loose end", () => {
  const a = line(1, 2, "Could we implement detailed fractal terrain shadows?");
  assert.equal(museum([a], String, String, 90 * day).ideas.length, 1);
  assert.equal(
    museum(
      [a, line(1, 9, "The fractal terrain is taking shape beautifully.")],
      String,
      String,
      90 * day,
    ).ideas.length,
    0,
  );
});
test("feature lifetime excludes semantic neighbors and retains alternatives and regression wording", () => {
  const l = lifetime(
    [...rows, { ...rows[0], similarity: 0.65 }],
    String,
    String,
  );
  assert.equal(l.total, 4);
  assert.equal(l.events[2].stage, "Alternative");
  assert.equal(l.events[3].stage, "Regression cue");
  assert.equal(l.events[3].gap, 39);
  const wide = lifetime(
    Array.from({ length: 201 }, (_, i) => line(1, i + 1, "test")),
    String,
    String,
  );
  assert(wide.sampled);
  assert.equal(wide.events.length, 160);
  assert.equal(wide.events.at(-1)?.turn, 201);
});
test("packed rank matches independent cosine scores and clears on a new generation", () => {
  const q = Buffer.alloc(300, 1);
  const b = Buffer.concat([
    Buffer.alloc(8),
    q,
    Buffer.alloc(8),
    Buffer.alloc(300, 255),
    Buffer.alloc(308),
  ]);
  const scores = scoreBlock(b, q);
  assert.deepEqual(scores, scoreBlock(b, q, true));
  // The independent cosine multiplies the norms before taking the square root.
  const expected = [cosine(q, q), cosine(b.subarray(316, 616), q), 0];
  assert.equal(scores.length, expected.length);
  scores.forEach((n, i) =>
    assert.ok(Math.abs(n - expected[i]) <= Number.EPSILON),
  );
  const db = new Database(":memory:");
  try {
    db.exec("CREATE TABLE blocks(rev TEXT,vectors BLOB)");
    const stmt = db.prepare("SELECT vectors FROM blocks WHERE rev=?").pluck();
    const idx = rankIndex();
    assert.equal(idx.read(stmt, "v").length, 0);
    db.prepare("INSERT INTO blocks VALUES('v',?)").run(b);
    idx.clear();
    assert.deepEqual(idx.read(stmt, "v"), b);
  } finally {
    db.close();
  }
});
test("long lifetimes preserve revisions and distinguish omitted activity from a real return", () => {
  const all = Array.from({ length: 600 }, (_, i) =>
    line(1, i + 1 + (i >= 401 ? 23 : 0), "A recurring mention"),
  );
  all[84].text = "Please add orchard lighting";
  all[87].text = "Use a simpler orchard instead";
  all[111].text = "The orchard showed a regression";
  const l = lifetime(all, String, String);
  const alt = l.events.find((x) => x.stage === "Alternative")!;
  assert.equal(l.events[alt.fork].turn, 85);
  assert(l.events.some((e) => e.stage === "Regression cue"));
  assert.deepEqual(
    l.events.filter((e) => e.gap >= 14).map((e) => e.gap),
    [24],
  );
  assert.equal(
    l.events.reduce((s, e) => s + e.skipped + 1, 0),
    600,
  );
});
