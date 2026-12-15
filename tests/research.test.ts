import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { pack } from "../lib/atlas/depth";
import { maintainTurns, turnReader, seekPage } from "../lib/atlas/turn-index";
import { study } from "../lib/atlas/study";
import { summarizeFile } from "../lib/atlas/project-files";
import type { Trace } from "../lib/atlas/genealogy";
import { randomBytes } from "node:crypto";

test("turn lookup preserves substrings, vector-only candidates, repair and authenticated fallback", () => {
  const db = new Database(":memory:");
  try {
    db.exec(
      "CREATE TABLE chunks(rev TEXT,seq INTEGER,body BLOB,PRIMARY KEY(rev,seq))",
    );
    const rows = Array.from({ length: 45 }, (_, i) => ({
      turn: i * 30 + 1,
      at: Date.now(),
      role: "user",
      text:
        randomBytes(240).toString("hex") + (i === 2 ? " ORCHARD 水の庭" : ""),
      automatic: false,
    }));
    const body = pack(rows, "rev/1");
    db.prepare("INSERT INTO chunks VALUES ('rev',1,?)").run(body);
    assert.equal(maintainTurns(db), 1);
    assert.equal(maintainTurns(db), 0);
    const lookup = turnReader(db)!;
    const items = lookup("rev", 1, body, ["orchard"], [rows[5].turn])!;
    assert.deepEqual(
      items.filter(
        (r) =>
          r.text.toLowerCase().includes("orchard") || r.turn === rows[5].turn,
      ),
      [rows[2], rows[5]],
    );
    assert.ok(items.length < rows.length);
    assert.deepEqual(seekPage(db, "rev", 61), rows[2]);
    assert.equal(seekPage(db, "wrong", 61), undefined);
    assert.equal(seekPage(db, "rev", 62), undefined);
    db.prepare("UPDATE turn_pages SET body=? WHERE turn=61").run(
      Buffer.alloc(64),
    );
    assert.equal(lookup("rev", 1, body, ["orchard"], []), undefined);
    assert.equal(seekPage(db, "rev", 61), undefined);
    db.prepare("UPDATE chunks SET body=?").run(pack(rows, "rev/1"));
    assert.equal(
      db.prepare("SELECT count(*) FROM turn_pages").pluck().get(),
      0,
    );
  } finally {
    db.close();
  }
});
const prompt = (track: number, day: string, text: string): Trace => ({
  text,
  track,
  turn: 1,
  at: Date.parse(day),
  project: "p" + track,
  href: "/turn/" + track,
  source: "codex",
  role: "user",
  model: "m",
  tags: "",
});
test("cutoff excludes later topics, projects, tool events and live previews before analysis", () => {
  const rows = [
    prompt(
      1,
      "2026-09-30T23:59:59.999Z",
      "Prototype orchard rendering using grove.ts",
    ),
    prompt(2, "2026-10-01T00:00:00Z", "Futurewaterfall implementation"),
  ];
  const d = study(
    rows,
    String,
    String,
    { room: "graph", until: "2026-09-30" },
    () => [
      {
        at: rows[1].at,
        turn: 2,
        event: "future-op",
        issue: null,
        origin: "recorded",
        href: "/tool",
      },
    ],
  );
  assert.equal(d.projects.length, 1);
  assert.equal(d.count, 1);
  assert.doesNotMatch(JSON.stringify(d), /future/i);
  assert.equal(d.graph.find((n) => n.type === "File")?.name, "grove.ts");
  assert.equal(
    d.graph.find((n) => n.type === "Experiment")?.links[0].example.href,
    "/turn/1",
  );
  assert.equal(
    study(rows, String, String, {
      room: "files",
      group: "1",
      until: "2026-09-30",
    }).live,
    undefined,
  );
});
test("project traits use individual prompt denominators and annual totals reconcile", () => {
  const rows = Array.from({ length: 14 }, (_, i) =>
    prompt(
      (i % 2) + 1,
      i < 10 ? "2026-09-01" : "2026-10-01",
      i % 2 ? "Check layout design" : "Test performance speed",
    ),
  );
  const d = study(rows, String, String, { group: "1", room: "dna" });
  assert.equal(d.n, 7);
  assert.equal(d.traits.find((x) => x.name === "Performance")?.n, 7);
  assert.equal(d.related[0].id, "2");
  assert.equal(
    d.months.reduce((a, b) => a + b.n, 0),
    7,
  );
  assert.equal(
    study(rows, String, String, { since: "2026-10-01", until: "2026-10-31" }).n,
    4,
  );
});
test("source summaries are bounded, source only, and disallow traversal and hidden names", () => {
  assert.equal(summarizeFile(process.cwd(), "../outside.ts"), undefined);
  assert.equal(summarizeFile(process.cwd(), ".env"), undefined);
  assert.equal(summarizeFile(process.cwd(), "package.json"), undefined);
  const info = summarizeFile(process.cwd(), "lib/atlas/study.ts")!;
  assert(info.symbols.length);
  assert(info.snippet.split("\n").length <= 12);
});
