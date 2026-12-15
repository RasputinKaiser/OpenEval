import test from "node:test";
import assert from "node:assert/strict";
import { openMining } from "../lib/mining/store";
import { forensics } from "../lib/mining/forensics";

function fixture() {
  const db = openMining(":memory:", true);
  db.exec(
    `INSERT INTO tracks VALUES (1,'a','same','r1',1,1,0),(2,'b','same','r2',1,1,0)`,
  );
  const insert = db.prepare(
    `INSERT INTO signals(track,turn,at,kind,tool,prompt,bytes,family,origin,repeatOf) VALUES(?,?,?,?,?,?,?,?,?,?)`,
  );
  function add(
    turn: number,
    kind: string,
    tool: string | null = null,
    prompt = 1,
    track = 1,
    origin: string | null = null,
    repeat: number | null = null,
  ) {
    insert.run(
      track,
      turn,
      turn * 10,
      kind,
      tool,
      prompt,
      5,
      origin ? "failure" : null,
      origin,
      repeat,
    );
  }
  return { db, add };
}
test("prompt ownership, 10-position error bursts and missing assistant are distinct", (t) => {
  const { db, add } = fixture();
  t.after(() => db.close());
  add(1, "user");
  add(2, "result", "A", 1, 1, "recorded");
  add(3, "call", "A", 1, 1, null, 2);
  add(5, "assistant");
  add(7, "assistant");
  add(11, "result", "A", 1, 1, "inferred");
  add(12, "user", null, 12);
  add(13, "result", "A", 1, 1, "unknown");
  add(1, "user", null, 1, 2);
  const r = forensics(db, ["a"]);
  assert.equal(r.prompts, 2);
  assert.deepEqual(r.hotspots[0], {
    source: "a",
    session: "same",
    revision: "r1",
    turn: 1,
    at: 10,
    calls: 1,
    failures: 3,
    recorded: 1,
    burst: 2,
    repeats: 1,
    assistant: 5,
    beforeAssistant: 3,
  });
  assert.equal(r.hotspots[1].beforeAssistant, null);
  assert.equal(forensics(db, []).prompts, 0);
});
test("switches use next call only, keep separate tracks and select one coherent revision", (t) => {
  const { db, add } = fixture();
  t.after(() => db.close());
  for (const id of [1, 2]) {
    add(1, "user", null, 1, id);
    add(2, "call", "B", 1, id);
    add(3, "result", "A", 1, id, id === 1 ? "recorded" : "inferred");
    add(4, "result", "B", 1, id);
    add(5, "call", "B", 1, id);
  }
  add(6, "result", "A", 1, 1, "recorded");
  add(7, "call", "Tool");
  add(8, "call", "B");
  add(9, "result", "A", 1, 1, "recorded");
  add(10, "call", "A");
  add(11, "call", "B");
  add(12, "result", "A", 1, 1, "recorded");
  add(63, "call", "B");
  add(64, "result", "A", 1, 1, "recorded");
  add(65, "user", null, 65);
  add(66, "call", "B", 65);
  const r = forensics(db, ["a", "b"]);
  assert.deepEqual(r.motifs, [
    {
      source: "a",
      session: "same",
      revision: "r1",
      turn: 3,
      at: 30,
      nextTurn: 5,
      fromTool: "A",
      toTool: "B",
      n: 2,
      sessions: 2,
      recorded: 1,
    },
  ]);
  assert.equal(forensics(db, ["b"]).motifs[0].revision, "r2");
});
test("pressure window respects previous marker, boundary and adjacent markers", (t) => {
  const { db, add } = fixture();
  t.after(() => db.close());
  add(1, "user");
  add(2, "call", "A");
  add(3, "call", "A");
  add(52, "result", "A", 1, 1, "recorded");
  add(53, "compaction");
  add(54, "compaction");
  add(55, "meta");
  add(56, "compaction");
  const r = forensics(db, ["a"]);
  assert.equal(r.compactions, 3);
  assert.deepEqual(
    r.pressure.map((x) => [x.turn, x.prior, x.bytes, x.calls, x.failures]),
    [
      [53, null, 10, 1, 1],
      [56, 54, 5, 0, 0],
      [54, 53, 0, 0, 0],
    ],
  );
});
