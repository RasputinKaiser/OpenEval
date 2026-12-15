import test from "node:test";
import assert from "node:assert/strict";
import { openMining } from "../lib/mining/store";
import { lab } from "../lib/mining/lab";

function fixture() {
  const db = openMining(":memory:", true);
  db.exec(`INSERT INTO tracks VALUES(1,'one','s','rev',1,1,1),(2,'two','s','rev2',1,1,1);
 INSERT INTO signals(track,turn,kind,tool,family,origin,prompt,callTurn,repeatOf) VALUES
 (1,1,'user',null,null,null,1,null,null),
 (1,2,'call','A',null,null,1,null,null),
 (1,3,'call','A',null,null,1,null,null),
 (1,4,'result','A','bad','recorded',1,2,null),
 (1,5,'result','A','bad','inferred',1,3,null),
 (1,6,'call','Tool',null,null,1,null,null),
 (1,7,'call','B',null,null,1,null,null),
 (1,8,'call','A',null,null,1,null,4),
 (1,9,'result','A','bad','inferred',1,8,4),
 (1,10,'compaction',null,null,null,1,null,null),
 (1,11,'user',null,null,null,11,null,null),
 (1,12,'result','B',null,'recorded',1,7,null),
 (1,13,'call','B',null,null,11,null,null),
 (2,1,'user',null,null,null,1,null,null);`);
  return db;
}
test("same prompt switch and late paired result retain revision and overall span", (t) => {
  const db = fixture();
  t.after(() => db.close());
  const params = {
    first: "recorded",
    second: "switch",
    third: "paired",
    span: "8",
  };
  const r = lab(db, ["one"], params);
  assert.equal(r.total, 1);
  assert.equal(r.rows[0].revision, "rev");
  assert.deepEqual(
    r.rows[0].events.map((e) => e.turn),
    [4, 7, 12],
  );
  assert.equal(lab(db, ["one"], { ...params, span: "7" }).total, 0);
  assert.equal(lab(db, ["one"], {}).total, 2);
});
test("repeated flags reject already pending calls and matching retries bind to original", (t) => {
  const db = fixture();
  t.after(() => db.close());
  const r = lab(db, ["one"], {
    first: "recorded",
    second: "again",
    third: "compaction",
    minErrors: "3",
    minCalls: "5",
    minCompactions: "1",
  });
  assert.equal(r.eligible, 1);
  assert.deepEqual(
    r.rows[0].events.map((e) => e.turn),
    [4, 9, 10],
  );
  assert.deepEqual(
    lab(db, ["one"], { second: "retry", third: "paired" }).rows[0].events.map(
      (e) => e.turn,
    ),
    [4, 8, 9],
  );
});
test("unregistered sources, tool restriction, and prompt-level thresholds", (t) => {
  const db = fixture();
  t.after(() => db.close());
  const params = { first: "user", second: "none" };
  assert.equal(lab(db, ["one"], { ...params, source: "two" }).total, 0);
  assert.equal(lab(db, ["one", "two"], params).total, 3);
  assert.equal(
    lab(db, ["one", "two"], { ...params, minCompactions: "1" }).total,
    1,
  );
  assert.equal(lab(db, ["one"], { tool: "B" }).total, 0);
});
