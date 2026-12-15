import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { tempDirectory } from "./temp-directory";
import { openIndexedResult } from "../lib/collection/search";
import { _setCollectionSourceDefsForTest } from "../lib/collection/sources";
import { _setCacheDbForTest, ftsSearch, ftsUpsert, readFtsExcerpt, syncLedgerDocument } from "../lib/live-cache";
import { indexMessage, resultCopy, resultHref, searchSummary } from "../components/collection-results";
import { readerReturn, returnedResult } from "../components/history-destinations";

const file = "/home/reader/Old project/moving log.jsonl";
const sourceId = "codex";
const now = 1_800_000_000_000;
const doc = {
  file, sourceId, title: "Offline maps", project: "Nightjar", at: now,
  userText: "How should we cache map tiles?", assistantText: "Cache only the visible area.",
};

// Synthetic reports. Each case describes a reader's goal and an observable
// outcome. The inputs are disposable and never touch a personal archive.
test("I can read a result after the harness has pruned its original log", () => {
  const db = new Database(":memory:");
  _setCacheDbForTest(db);
  try {
    ftsUpsert(doc, now, 100, "first");
    // This is how pre-source-tag indexes on older archives are encountered.
    db.exec("UPDATE fts_meta SET source_id='', index_version=5");
    const [hit] = ftsSearch("map tiles");
    const url = new URL(resultHref(hit, "map tiles"), "http://local");
    assert.equal(url.searchParams.has("pathHint"), false, "a saved hit must not put a private path in the URL");
    const ref = url.searchParams.get("excerpt")!;
    assert.ok(ref);
    const saved = readFtsExcerpt(sourceId, ref, "map tiles");
    assert.equal(saved?.userText, doc.userText);
    assert.equal(saved?.assistantText, doc.assistantText);
    assert.equal(readFtsExcerpt("claude-code", ref, "map tiles"), undefined);
    assert.equal(readFtsExcerpt(sourceId, ref, "unrelated"), undefined);
    assert.equal(readFtsExcerpt(sourceId, ref + "0", "map tiles"), undefined);
    ftsUpsert({...doc, userText:"Replacement map tiles"}, now + 10, 101, "second");
    assert.equal(readFtsExcerpt(sourceId, ref, "map tiles"), undefined, "a reused row is a different record");
    const [fresh] = ftsSearch("map tiles");
    assert.equal(readFtsExcerpt(sourceId, fresh.excerpt!, "map tiles")?.userText, "Replacement map tiles");
  } finally {
    _setCacheDbForTest(null);
    db.close();
  }
});

test("Opening a pruned search hit never walks another session, even when an id survived", () => {
  const db = new Database(":memory:");
  const dir = tempDirectory();
  const log = path.join(dir, "moving.jsonl");
  const rows = [
    JSON.stringify({ type:"system", sessionId:"nightjar", timestamp:"2026-08-01T10:00:00.000Z" }),
    JSON.stringify({ type:"user", message:{content:[{type:"text",text: doc.userText}]} }),
  ].join("\n") + "\n";
  _setCacheDbForTest(db);
  _setCollectionSourceDefsForTest([{ id:sourceId, label:"Fixture", roots:[dir], format:"jsonl-dir", parseable:true }]);
  try {
    fs.writeFileSync(log, rows);
    fs.utimesSync(log, now/1000, now/1000);
    const stat = fs.statSync(log);
    const fingerprint = createHash("sha256").update(rows).digest("hex");
    ftsUpsert({...doc, file:log}, stat.mtimeMs, stat.size, fingerprint);
    const [hit] = ftsSearch("map tiles");
    const open = (id = "") => openIndexedResult(sourceId, hit.excerpt!, "map tiles", id);
    assert.equal(open()?.resolved?.sessionId, "nightjar");
    assert.equal(open("nightjar")?.resolved?.file, log);
    assert.equal(open("someone-else")?.resolved, undefined);
    fs.writeFileSync(log, rows.replace("tiles", "areas"));
    fs.utimesSync(log, now/1000, now/1000);
    assert.equal(open()?.entry?.userText, doc.userText, "same-size edits must not replace the matched text");
    assert.equal(open()?.resolved, undefined);

    fs.unlinkSync(log);
    const read = fs.readdirSync;
    let scans = 0;
    fs.readdirSync = ((...args: Parameters<typeof read>) => {
      if (args[0] === dir) scans++;
      return read(...args);
    }) as typeof read;
    try {
      for (const id of ["", "nightjar"]) {
        assert.equal(open(id)?.entry?.userText, doc.userText);
        assert.equal(open(id)?.resolved, undefined);
      }
      assert.equal(scans, 0);
    } finally {
      fs.readdirSync = read;
    }
    assert.equal(openIndexedResult(sourceId, hit.excerpt!, "unrelated", "nightjar"), undefined);
  } finally {
    _setCollectionSourceDefsForTest(null);
    _setCacheDbForTest(null);
    db.close();
  }
});

test("Reading a visible database-backed result does not require a usage rollup", () => {
  const db = new Database(":memory:");
  const dir = tempDirectory();
  const ledger = new Database(path.join(dir, "state.db"));
  const target = {id: "hermes", label: "Fixture", roots:[dir], format: "hermes-sqlite" as const, parseable:true};
  _setCacheDbForTest(db);
  _setCollectionSourceDefsForTest([target]);
  try {
    ledger.exec("CREATE TABLE sessions(id TEXT PRIMARY KEY, hidden INTEGER); INSERT INTO sessions VALUES ('room 4', 0)");
    // No usage tables or model statistics are needed for a transcript lookup.
    syncLedgerDocument({...doc, sourceId:target.id, file:'ledger:["hermes","room 4"]'}, {}, "v1");
    const [hit] = ftsSearch("map tiles");
    const open = (id: string) => openIndexedResult(target.id, hit.excerpt!, "map tiles", id);
    const active = open("room 4");
    assert.equal(active?.resolved?.sessionId, "room 4");
    assert.equal(active?.resolved?.session, null);
    assert.equal(open("room 5"), undefined);
    ledger.exec("UPDATE sessions SET hidden=1");
    assert.equal(open("room 4"), undefined);
  } finally {
    _setCollectionSourceDefsForTest(null);
    _setCacheDbForTest(null);
    ledger.close();
    db.close();
  }
});

test("A damaged ledger row cannot hide my file results or open another conversation", () => {
  const db = new Database(":memory:");
  _setCacheDbForTest(db);
  try {
    ftsUpsert(doc, now, 100);
    syncLedgerDocument({...doc, sourceId:"hermes", file:'ledger:["hermes","room 4"]'}, {}, "v1");
    db.exec("INSERT INTO ledger_search VALUES ('ledger:{', '{}', 1), ('ledger:[]', '{}', 2)");
    const hits = ftsSearch("tiles");
    assert.deepEqual(hits.map(h=>h.sourceId).sort(), ["codex","hermes"]);
    assert.equal(hits.find(h=>h.sourceId==="hermes")?.sessionId, "room 4");
  } finally {
    _setCacheDbForTest(null);
    db.close();
  }
});

test("I can move between turns and return to the exact query on this tab", () => {
  for (const term of ["map tiles", "C++ & UI", "意図 🪶", "notes #45", "a/b?x=1", "100%+*", "x".repeat(512)]) {
    const sessionId = "room #42 / " + term.slice(0, 9);
    const from = "/collection?" + new URLSearchParams({legacy:"1", q:term, section:"sessions"}) + "#sessions";
    const to = resultHref({file, sourceId, sessionId}, term);
    const params = new URL(to, "https://local.invalid").searchParams;
    assert.equal(params.get("sessionId"), sessionId);
    assert.equal(params.get("find"), term);
    assert.equal(params.get("inspect"), "all");
    assert.equal(params.has("pathHint"), false);
    const reader = "/collection/session?" + new URLSearchParams({sessionId,sourceId,seek:"72"});
    const route = {from,to,at:now-1};
    assert.deepEqual(readerReturn(route, reader, now), {href:from,label:"search results"});
    for (const wrong of [reader.replace("codex","hermes"), reader.replace("room","other")])
      assert.equal(readerReturn(route, wrong, now), undefined);
  }
});

test("The reader forgets unrelated and expired return links", () => {
  const from = "/collection?q=notes";
  const to = resultHref({file, sourceId, sessionId:"session"}, "notes");
  for (const invalid of [null, true, {}, {from,to,at:NaN}, {from,to,at:now+1}, {from,to,at:now-43200001},
    ...["//othersite/", "/unknown", "https://external.invalid", "/\\collection", "/collection?" + "x".repeat(4096)].map(from=>({from,to,at:now}))]) {
    assert.equal(readerReturn(invalid, to, now), undefined);
  }
  const route = {from, to:resultHref({file, sourceId}, "notes"),at:now};
  assert.equal(readerReturn(route,to,now+50)?.href, from);
  assert.equal(readerReturn(route,to,now+61000), undefined);
  assert.equal(readerReturn(route,to.replace("notes","other"),now+400), undefined);
  const saved = {...route, to:resultHref({file, sourceId, excerpt:"123.abc"}, "notes")};
  assert.equal(readerReturn(saved, to, now + 100), undefined);
  const known = {...saved, resolvedSessionId:"session"};
  assert.equal(readerReturn(known, saved.to, now + 100)?.href, from);
  const jump = "/collection/session?sourceId=codex&sessionId=session&seek=4";
  assert.equal(readerReturn(known, jump, now + 120000)?.href, from);
  assert.equal(readerReturn(known, jump.replace("=session", "=other"), now + 100), undefined);
});

test("Back returns to the same evidence even when results reorder, and never to a replacement", () => {
  const from = "/collection?section=sessions&q=offline+maps#sessions";
  const to = resultHref({file, sourceId, sessionId: "a", excerpt:"27.rev1"}, "offline maps");
  const differentRevision = to.replace("27.rev1","27.rev2");
  const otherSource = to.replace("codex","hemlock");
  const route = { from, to, at: now };
  assert.equal(returnedResult(route, from, [otherSource, differentRevision, to], now), 2);
  assert.equal(returnedResult(route, from, [to, otherSource], now), 0);
  assert.equal(returnedResult(route, from, [otherSource, differentRevision], now), undefined);
  assert.equal(returnedResult(route, from, [to, to], now), undefined);
  assert.equal(returnedResult(route, from, [to], now + 43200001), undefined);
  assert.equal(returnedResult(route, from.replace("maps", "trails"), [to], now), undefined);
  assert.equal(returnedResult(route, from.replace("q=", "legacy=1&q="), [to], now), undefined);
  const savedText = { ...route, to: resultHref({file, sourceId, excerpt:"27.abc"}, "offline maps") };
  assert.equal(returnedResult(savedText, from, [savedText.to], now), 0);
});

test("I can tell an exact count from a cutoff, and a paused index from no hits", () => {
  for (const [count, message] of [
    [0, "No matching excerpts"], [1, "1 matching session"], [49, "49 matching sessions"],
    [50, "50 matching sessions"], [51, "First 50 matching sessions"],
  ] as const) assert.equal(searchSummary(count, 50), message);
  assert.match(indexMessage("low-space"), /2 GiB/);
  assert.match(indexMessage("stopped"), /incomplete/);
  for (const state of ["failed","partial"]) assert.match(indexMessage(state), /retry/);
  for (const state of ["running","idle","complete"]) assert.equal(indexMessage(state), "");
});

test("Show me a match once, with its surrounding text when that adds information", () => {
  assert.deepEqual(resultCopy("Show the map tiles in Nightjar", "Show the «map» «tiles» …"),
    {headline:"Show the «map» «tiles» in Nightjar", detail:"", highlighted:true});
  assert.equal(resultCopy("Read the map\n  tiles on disk", " … «tiles» on disk").detail, "");
  assert.equal(resultCopy("Nightjar", "A different «map»").detail, "A different «map»");
  assert.deepEqual(resultCopy("Works offline?", "Works «offline»? Show «maps» on the device …"),
    {headline:"Works «offline»?", detail:"Show «maps» on the device …", highlighted:true});
  assert.equal(resultCopy("Old map", "Old «map tiles» changed.").detail, "Old «map tiles» changed.");
  assert.equal(resultCopy("Old map", "Old «maps» changed.").detail, "Old «maps» changed.");
  assert.equal(resultCopy("", "A different «map»").headline, "A different «map»");
});
