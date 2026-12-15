import { indexedWindow } from "../lib/atlas/window";
import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { pack } from "../lib/atlas/depth";
import { maintainFilters, candidates } from "../lib/atlas/prefilter";
import { inspectActions, trailBuilder } from "../lib/atlas/trail";
import { openMining } from "../lib/mining/store";
import type { Trace } from "../lib/atlas/genealogy";

test("encrypted filters reject irrelevant chunks, honor semantic candidates and survive repairs", () => {
  const db = new Database(":memory:");
  try {
    db.exec(
      "CREATE TABLE chunks(rev TEXT,seq INTEGER,body BLOB,PRIMARY KEY(rev,seq))",
    );
    const rows = [
      {
        turn: 552,
        at: 3333,
        text: "orchard filters",
        role: "user",
        automatic: false,
      },
    ];
    const body = pack(rows, "a/1");
    db.prepare("INSERT INTO chunks VALUES ('a',1,?)").run(body);
    assert.equal(maintainFilters(db), 1);
    assert.equal(maintainFilters(db), 0);
    const read = () =>
      db.prepare("SELECT payload FROM gram_filters").pluck().get() as Buffer;
    const payload = read();
    assert.equal(payload.includes("orchard"), false);
    const fresh = pack(rows, "b/1");
    assert.deepEqual(
      candidates(fresh, "b/1", ["orchard"], [], Buffer.alloc(32)),
      rows,
    );
    assert.deepEqual(
      candidates(body, "a/1", ["xxxxxxxxxxxx"], [], payload),
      [],
    );
    assert.deepEqual(
      candidates(body, "a/1", ["xxxxxxxxxxxx"], [552], payload),
      rows,
    );
    assert.deepEqual(candidates(body, "a/1", ["orchard"], [], payload), rows);
    const edit = pack([{ ...rows[0], text: "waterfalls" }], "a/1");
    db.prepare("UPDATE chunks SET body=?").run(edit);
    assert.equal(read(), undefined);
    assert.equal(maintainFilters(db), 1);
    assert.equal(
      candidates(edit, "a/1", ["waterfalls"], [], read())[0].text,
      "waterfalls",
    );
  } finally {
    db.close();
  }
});
test("a change, failed test and later verification retain separate evidence and prompt ownership", () => {
  const db = openMining(":memory:", true);
  try {
    db.exec("INSERT INTO tracks VALUES(1,'codex','test','rev',0,0,0)");
    const tracks = new Map([
      [1, { source: "codex", session: "test", revision: "rev" }],
    ]);
    const inspect = inspectActions(db, tracks);
    const add = db.prepare(
      "INSERT INTO signals(track,turn,kind,prompt,callTurn,tool,family,origin) VALUES(1,?,?,?,?,?,?,'recorded')",
    );
    add.run(3, "result", 1, 2, "apply_patch", null);
    add.run(4, "assistant", 1, null, null, null);
    add.run(6, "result", 1, 5, "exec_command", "Test failure");
    add.run(7, "assistant", 2, null, null, null);
    add.run(10, "assistant", 9, null, null, null);
    add.run(11, "assistant", 9, null, null, null);
    const line = (turn: number, text: string, role = "assistant"): Trace => ({
      turn,
      text,
      at: 1000 * turn,
      role,
      track: 1,
      href: "/turn/" + turn,
      source: "codex",
      tags: "",
      project: "one",
      model: "test",
    });
    const a = line(1, "Add orchard shading", "user"),
      b = line(9, "Verify orchard shading", "user");
    const r = trailBuilder(
      [
        a,
        line(4, "Implemented orchard shading."),
        line(7, "Orchard tests passed."),
        b,
        line(10, "Orchard tests passed."),
        line(11, "Orchard could be fixed later."),
      ],
      inspect,
    )("orchard", [a, b]);
    assert.deepEqual(
      r.events[0].actions.map((x) => x.issue ?? x.event),
      ["Edit file", "Test failure"],
    );
    assert.deepEqual(
      r.events[0].reports.map((x) => x.stage),
      ["Change reported"],
    );
    assert.deepEqual(
      r.events[1].reports.map((x) => x.stage),
      ["Verification reported"],
    );
    assert.match(r.events[0].actions[1].href, /seek=6/);
    const tool = indexedWindow(db, "codex", "test", "rev", 6)!.turns[0];
    assert.equal(tool.num, 6);
    assert.match(tool.text, /metadata only/);
    assert.match(tool.text, /Test failure/);
    assert.equal(indexedWindow(db, "codex", "test", "wrong", 6), undefined);
  } finally {
    db.close();
  }
});
