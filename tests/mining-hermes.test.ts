import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { _setCollectionSourceDefsForTest } from "../lib/collection/sources";
import { openMining } from "../lib/mining/store";
import { hermesEvidenceHref, indexHermes, matchesHermesRevision, seekHermes } from "../lib/mining/hermes";

test("Hermes mines visible Collection turns, reuses stable projections and rejects stale evidence", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mine-hermes-"));
  const file = path.join(dir, "state.db");
  const ledger = new Database(file);
  const db = openMining(":memory:", true);
  t.after(() => {
    _setCollectionSourceDefsForTest(null);
    ledger.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  _setCollectionSourceDefsForTest([{ id: "fixture", label: "Ledger", format: "hermes-sqlite", parseable: true, roots: [dir] }]);
  ledger.exec(`
    CREATE TABLE sessions(id TEXT, hidden INTEGER);
    INSERT INTO sessions VALUES ('a&b',0),('private',1),('empty',0);
    CREATE TABLE messages(id INTEGER PRIMARY KEY,session_id TEXT,role TEXT,content TEXT,tool_calls TEXT,tool_call_id TEXT,tool_name TEXT,timestamp REAL,active INTEGER);
    INSERT INTO messages VALUES
      (1,'a&b','assistant','answer','[{"id":"call","function":{"name":"ls","arguments":"{}"}}]',NULL,NULL,2,1),
      (2,'a&b','user','question',NULL,NULL,NULL,1,1),
      (3,'a&b','tool','Error: no such file or directory',NULL,'call','ls',3,1),
      (4,'a&b','user','inactive',NULL,NULL,NULL,4,0),
      (5,'private','user','hidden',NULL,NULL,NULL,5,1),
      (6,'a&b','system','ignored',NULL,NULL,NULL,6,1);
  `);
  const before = fs.readFileSync(file);
  const first = indexHermes(db);
  assert.equal(first.indexed, 1);
  assert.equal(first.unavailable, 1);
  assert.equal(indexHermes(db).reused, 1);
  assert.deepEqual(fs.readFileSync(file), before);
  const row = db.prepare("SELECT source,session,revision FROM tracks").get() as {source:string;session:string;revision:string};
  assert.equal(row.session, "a&b");
  const href = new URL(hermesEvidenceHref(row, 4), "https://example.test");
  assert.equal(href.searchParams.get("sessionId"), row.session);
  assert.equal(href.searchParams.get("hermesRevision"), row.revision);
  assert.equal(matchesHermesRevision(file, row.session, row.revision), true);
  const page = seekHermes(file, row.session, row.revision, 4);
  assert.equal(page?.count, 4);
  assert.equal(page?.turns[0].record?.rowId, 2);
  assert.equal(page?.turns[page.target].record?.rowId, 3);
  assert.equal(db.prepare("SELECT callTurn FROM signals WHERE turn=4").pluck().get(), 3);
  assert.equal(seekHermes(file, row.session, row.revision, 5), null);
  ledger.exec("UPDATE messages SET content='modified' WHERE id=2");
  assert.equal(seekHermes(file, row.session, row.revision, 4), null);
  assert.equal(indexHermes(db).indexed, 1);
  assert.equal(db.prepare("SELECT count(*) FROM signals").pluck().get(), 4);
  const latest = db.prepare("SELECT revision FROM tracks").pluck().get() as string;
  ledger.exec("UPDATE sessions SET hidden=1");
  assert.equal(seekHermes(file, row.session, latest, 1), null);
  assert.equal(indexHermes(db).removed, 1);
  assert.equal(db.prepare("SELECT count(*) FROM signals").pluck().get(), 0);
});
