import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  searchReplayEvents,
  parseHistoryQuery,
  searchHistory,
  InvalidHistoryQuery,
} from "../lib/collection/history-search";
import { POST } from "../app/api/search/route";

function fixture() {
  const db = new Database(":memory:");
  db.exec(`CREATE VIRTUAL TABLE session_fts USING fts5(user_text,assistant_text,title,project UNINDEXED,source_id UNINDEXED,file UNINDEXED,at UNINDEXED);
    CREATE TABLE session_cache(file TEXT PRIMARY KEY,mtime_ms REAL,session_json TEXT);`);
  const insert = db.prepare("INSERT INTO session_fts VALUES (?,?,?,?,?,?,?)");
  const at = Date.parse("2026-01-02T00:00:00Z");
  for (let i = 0; i < 55; i++)
    insert.run("fix the test", "timeout", "fix", "project alpha", i ? "other" : "codex", String(i), at + i);
  const summary = JSON.stringify({ model: "example", sessionId: "abc", toolErrors: 1, isError: false });
  db.prepare("INSERT INTO session_cache VALUES (?,?,?)").run("0", at, summary);
  db.prepare("INSERT INTO session_cache VALUES (?,?,?)").run("1", at, summary);
  return db;
}

test("history filters before paging, joins matching summaries and highlights both fields", () => {
  const db = fixture();
  const result = searchHistory(
    db,
    'user:"fix the" assistant:time* project:"project alpha" model:exam has:error after:2026-01-02 before:2026-01-03',
  );
  assert.equal(result.total, 1);
  assert.equal(result.hits[0].sessionId, "abc");
  assert.match(result.hits[0].user, /«fix the»/);
  assert.match(result.hits[0].assistant, /«timeout»/);
  assert.equal(searchHistory(db, "source:codex").total, 1);
  assert.equal(searchHistory(db, "before:2026-01-02").total, 0);
  assert.equal(searchHistory(db, "assistant:fix").total, 0);
  db.close();
});

test("metadata only search pages consistently and preserves unknown summaries", () => {
  const db = fixture();
  const first = searchHistory(db, "project:alpha");
  const last = searchHistory(db, "project:alpha", 50);
  assert.equal(first.total, 55);
  assert.equal(first.hits.length, 50);
  assert.equal(last.hits.length, 5);
  assert.equal(new Set([...first.hits, ...last.hits].map((h) => h.rowId)).size, 55);
  assert.equal(last.hits[3].errors, null);
  assert.equal(last.hits[4].errors, 1);
  db.close();
});

test("malformed filters and unbounded input fail explicitly", async () => {
  for (const q of [
    "",
    "before:2026-02-30",
    "a".repeat(513),
    '"unclosed',
    "has:missing",
    "source:",
    "unknown:foo",
  ])
    assert.throws(() => parseHistoryQuery(q), InvalidHistoryQuery);
  const response = await POST(new Request("http://localhost/api/search", { method: "POST", body: "{}" }));
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});

test("replay search pages current generations and preserves exact event references", () => {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE replay_sessions(source,session,body);
 CREATE TABLE replay_events(source,session,generation,sequence,id,label,preview,at);
 INSERT INTO replay_sessions VALUES('x','a/b','{"generation":"current","done":false}');
 INSERT INTO replay_events VALUES('x','a/b','old',1,'obsolete','test','test',999);`);
  const insert = db.prepare(
    "INSERT INTO replay_events VALUES('x','a/b','current',?,?, 'tool', 'middle Test evidence',?)",
  );
  for (let i = 0; i < 26; i++) insert.run(i, "event:" + i, i);
  const page = searchReplayEvents(db, "test", 25);
  assert.equal(page.total, 26);
  assert.equal(page.hits.length, 1);
  assert.equal(page.coverage.complete, 0);
  const url = new URL(page.hits[0].href, "http://localhost");
  assert.equal(url.searchParams.get("event"), "event:0");
  assert.equal(url.searchParams.get("sessionId"), "a/b");
  db.close();
});

test("timeline uses matching starts, filters before pagination, and hides only legacy ncode", () => {
  const db = fixture();
  db.prepare(
    "UPDATE session_cache SET session_json=json_set(session_json,'$.startedAt',?) WHERE file='0'",
  ).run(Date.parse("2025-05-01T12:00:00Z"));
  const insert = db.prepare("INSERT INTO session_fts VALUES ('fix','test','test','alpha',?,?,?)");
  for (const source of ["ncode", "opencode"]) insert.run(source, source, Date.parse("2026-02-01T00:00:00Z"));
  const first = searchHistory(db, "fix", 0, { sort: "earliest" });
  assert.equal(first.hits[0].source, "codex");
  assert.equal(first.total, 56);
  assert.deepEqual(
    first.timeline.map((x) => x.n),
    [1, 54, 1],
  );
  assert.equal(first.timeline[0].starts, 1);
  assert.equal(searchHistory(db, "fix", 0, { sort: "recent", month: "2026-02" }).hits[0].source, "opencode");
  assert.equal(searchHistory(db, "source:ncode").total, 1);
  assert.equal(searchHistory(db, "fix", 0, { legacy: true }).total, 57);
  db.close();
});

test("replay coverage and hits honor legacy opt-in and chronological order", () => {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE replay_sessions(source,session,body);
 CREATE TABLE replay_events(source,session,generation,sequence,id,label,preview,at);
 INSERT INTO replay_sessions VALUES('ncode','a','{"generation":"g","done":true}'),('x','a','{"generation":"g","done":true}');
 INSERT INTO replay_events VALUES('ncode','a','g',1,'legacy','test','test',2),('x','a','g',1,'regular','test','test',3);`);
  assert.equal(searchReplayEvents(db, "test").coverage.sessions, 1);
  assert.equal(searchReplayEvents(db, "test").total, 1);
  assert.equal(searchReplayEvents(db, "test", 0, { legacy: true, sort: "earliest" }).hits[0].id, "legacy");
  db.close();
});

test("ledger search binds source, model and timestamp without mixing superseded loose files",()=>{
  const db=fixture();
  try{
    db.exec("CREATE TABLE ledger_search(file TEXT PRIMARY KEY, session_json TEXT, mtime_ms INTEGER)");
    const file='ledger:["hermes","s"]',at=Date.UTC(2026,0,23);
    const insert=db.prepare("INSERT INTO session_fts VALUES (?,?,?,?,?,?,?)");
    insert.run("hello","ok","first","alpha","hermes",file,at);
    insert.run("hello","ok","old","alpha","hermes","obsolete",at);
    db.prepare("INSERT INTO ledger_search VALUES(?,?,?)").run(file,JSON.stringify({model:"fresh",sessionId:"s",startedAt:at}),at);
    const r=searchHistory(db,"source:hermes user:hello");
    assert.equal(r.total,1);
    assert.equal(r.hits[0].sessionId,"s");
    assert.equal(searchHistory(db,"source:hermes model:fresh").total,1);
    db.prepare("UPDATE ledger_search SET mtime_ms=?").run(at+1);
    assert.equal(searchHistory(db,"source:hermes").total,0);
  }finally{db.close();}
});
