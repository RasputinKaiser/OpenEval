import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root } from "./isolated-data-root";
import { randomUUID, createHash } from "node:crypto";
import Database from "better-sqlite3";
import { seekTranscript, advanceReplay, replayEvents, replayDetail, replayTree } from "../lib/replay/service";
import { replayDb, closeReplayDb } from "../lib/replay/store";
import { playbackDelay } from "../lib/replay/types";
import { readTranscriptWindow, transcriptEventContent } from "../lib/live/transcript";
import { _setCollectionSourceDefsForTest, type CollectionSourceDef } from "../lib/collection/sources";
import { GET as eventsRoute } from "../app/api/collection/replay/events/route";


const session = () => `replay-${randomUUID()}`;
const at = (s: number) => new Date(Date.UTC(2026, 8, 27, 10, 0, s)).toISOString();
const message = (text: string, seconds = 1) => ({ type: "user", timestamp: at(seconds), message: { content: text } });
function fixture(records: unknown[], format: CollectionSourceDef["format"] = "jsonl-dir") {
  const id = session(); const dir = path.join(root, id); fs.mkdirSync(dir);
  const file = path.join(dir, "session.jsonl");
  const source = { id, label: "Replay fixture", roots: [dir], format, parseable: true };
  _setCollectionSourceDefsForTest([source]);
  fs.writeFileSync(file, [{ type: "system", sessionId: id, timestamp: at(0) }, ...records].map(r => JSON.stringify(r)).join("\n") + "\n");
  return { id, file, source };
}
function page(id: string, generation: string) { return replayEvents(id, id, generation); }
const digest = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
after(() => { _setCollectionSourceDefsForTest(null); closeReplayDb(); fs.rmSync(root, { recursive: true, force: true }); });

test("replay tests use a disposable database beside the fixtures", () => {
  assert.equal(replayDb().name, path.join(root, "data", "replay.db"));
});

test("compound records resume without losing events and preserve stable positions", () => {
  const f = fixture([...Array.from({ length: 238 }, (_, i) => message(`line ${i}`)), { type: "assistant", timestamp: at(2), message: { content: [
    { type: "text", text: "Starting tools" }, { type: "tool_use", id: "one", name: "read", input: { path: "a" } }, { type: "tool_use", id: "two", name: "write", input: { path: "b" } },
  ] } }, { type: "user", timestamp: at(3), message: { content: [{ type: "tool_result", tool_use_id: "two", content: "done" }] } }]);
  const before = digest(f.file);
  const a = readTranscriptWindow(f.file, "jsonl-dir");
  const b = readTranscriptWindow(f.file, "jsonl-dir", { byteOffset: a.nextByteOffset, state: a.nextState });
  assert.equal(a.turns.length, 240); assert.equal(b.turns.length, 3);
  assert.equal(b.turns[0].tool?.name, "read"); assert.equal(b.turns[1].tool?.name, "write"); assert.equal(b.turns[2].tool?.name, "write");
  assert.equal(b.turns[0].record?.index, a.turns.at(-1)?.record?.index);
  assert.equal(b.turns[0].record?.expansion, 1); assert.equal(digest(f.file), before);
});

test("index survives restart, bounds pages, supports deep search and invalidates stale cursors", () => {
  const f = fixture(Array.from({ length: 720 }, (_, i) => message(`entry ${i}`, 1)));
  let m = advanceReplay(f.id, f.id); assert.equal(m.count, 240); assert.equal(m.status, "indexing");
  const first = page(f.id, m.generation); assert.equal(first.events.length, 240);
  closeReplayDb(); m = advanceReplay(f.id, f.id); assert.equal(m.count, 480);
  while (m.status === "indexing") m = advanceReplay(f.id, f.id);
  assert.equal(m.count, 721); assert.equal(page(f.id, m.generation).coverage, "complete");
  const found = replayEvents(f.id, f.id, m.generation, { q: "entry 719" }); assert.equal(found.total, 1);
  assert.equal(found.events[0].sequence, 720);
  const seek = replayEvents(f.id, f.id, m.generation, { eventId: found.events[0].id }); assert.equal(seek.offset, 714); assert.equal(seek.events[6].id, found.events[0].id);
  const cursor = page(f.id, m.generation).nextCursor!;
  assert.throws(() => replayEvents(f.id, f.id, m.generation, { cursor, q: "different" }), /cursor/);
  assert.throws(() => replayEvents(f.id, f.id, "wrong"), /generation/);
});

test("live append retains incomplete bytes and pairs results across polls, including repeated IDs", () => {
  const call = { type: "response_item", timestamp: at(1), payload: { type: "function_call", call_id: "shared", name: "shell", arguments: "echo hi" } };
  const f = fixture([call]);
  const a = advanceReplay(f.id, f.id); const callId = page(f.id, a.generation).events[1].id;
  fs.appendFileSync(f.file, '{"type":"response_item",');
  const partial = advanceReplay(f.id, f.id); assert.equal(partial.count, 2); assert.equal(partial.generation, a.generation);
  fs.appendFileSync(f.file, `"timestamp":"${at(2)}","payload":{"type":"function_call_output","call_id":"shared","output":"Exit code: 0"}}\n`);
  const b = advanceReplay(f.id, f.id); let events = page(f.id, b.generation).events;
  assert.equal(events.length, 3); assert.equal(events[2].pairId, callId); assert.equal(events[2].tool?.durationMs, 1000);
  fs.appendFileSync(f.file, JSON.stringify(call) + "\n" + JSON.stringify({ type: "response_item", timestamp: at(3), payload: { type: "function_call_output", call_id: "shared", output: "Exit code: 1" } }) + "\n");
  const c = advanceReplay(f.id, f.id); events = page(f.id, c.generation).events;
  assert.equal(events[4].pairId, events[3].id); assert.notEqual(events[4].pairId, callId); assert.equal(events[4].kind, "errors");
});

test("source edits, truncation, replacement and raw loss never silently replace evidence", () => {
  const f = fixture([message("original")]); const originalContents = fs.readFileSync(f.file); const a = advanceReplay(f.id, f.id);
  fs.writeFileSync(f.file, fs.readFileSync(f.file, "utf8").replace("original", "modified"));
  const changed = advanceReplay(f.id, f.id); assert.equal(changed.status, "source_changed"); assert.equal(changed.generation, a.generation);
  const retained = page(f.id, a.generation).events[1]; assert.match(retained.preview, /original/);
  assert.equal(replayDetail(f.id, f.id, a.generation, retained.id).rawAvailable, false);
  const refreshed = advanceReplay(f.id, f.id, { refresh: true }); assert.notEqual(refreshed.generation, a.generation);
  fs.truncateSync(f.file, 1); assert.equal(advanceReplay(f.id, f.id).status, "source_changed");
  const contents = originalContents;
  fs.unlinkSync(f.file); assert.equal(advanceReplay(f.id, f.id).status, "unavailable");
  fs.writeFileSync(f.file, contents); advanceReplay(f.id, f.id, { refresh: true });
  fs.renameSync(f.file, `${f.file}.old`); fs.writeFileSync(f.file, contents);
  assert.equal(advanceReplay(f.id, f.id).status, "source_changed", "same-path replacement with a new inode is a new generation");
});

test("missing and regressing timing remains event-paced; synthetic speed never changes recorded timing", () => {
  const f = fixture([message("late", 4), message("early", 1), { type: "assistant", message: { content: "no clock" } }]);
  const m = advanceReplay(f.id, f.id); assert.equal(m.timing, "event-paced");
  const events = page(f.id, m.generation).events;
  assert.equal(events[3].at, undefined);
  assert.equal(playbackDelay(events[0], events[1], "recorded", 1, true), 2000);
  assert.equal(playbackDelay(events[0], events[1], "recorded", 2, false), 2000);
  assert.equal(playbackDelay(events[2], events[3], "event-paced", 2, true), 500);
});

test("mirrors are suppressed across windows while genuine repeats remain", () => {
  const f = fixture([...Array.from({ length: 238 }, (_, i) => message(String(i))),
    { type: "event_msg", payload: { type: "agent_message", message: "answer" } },
    { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "answer" }] } },
    { type: "event_msg", payload: { type: "agent_message", message: "answer" } }]);
  let m = advanceReplay(f.id, f.id); m = advanceReplay(f.id, f.id);
  const found = replayEvents(f.id, f.id, m.generation, { q: "answer" }); assert.equal(found.total, 2);
});

test("generic descriptor field mappings contribute replay tool evidence", () => {
  const f = fixture([{ payload: { tool: "custom", id: "a", input: "hello" } }, { payload: { id: "a", output: "good" } }]);
  _setCollectionSourceDefsForTest([{ ...f.source, fields: { toolCallName: "payload.tool", toolCallId: "payload.id", toolCallInput: "payload.input", toolCallOutput: "payload.output" } }]);
  const m = advanceReplay(f.id, f.id); const e = page(f.id, m.generation).events;
  assert.equal(e[1].tool?.name, "custom"); assert.equal(e[2].pairId, e[1].id);
});

test("Hermes JSON snapshot appends keep event identities, earlier edits require refresh", () => {
  const id = session(), dir = path.join(root, id); fs.mkdirSync(dir);
  const file = path.join(dir, "session_replay.json");
  _setCollectionSourceDefsForTest([{ id, label: "Hermes fixture", roots: [dir], format: "hermes-json", parseable: true }]);
  const doc = { session_id: id, session_start: at(0), last_updated: at(5), messages: [{ role: "user", content: "before" }] };
  fs.writeFileSync(file, JSON.stringify(doc)); const a = advanceReplay(id, id);
  doc.messages.push({ role: "assistant", content: "after" }); doc.last_updated = at(8); fs.writeFileSync(file, JSON.stringify(doc));
  const b = advanceReplay(id, id); assert.equal(b.generation, a.generation); assert.equal(b.status, "ready"); assert.equal(b.count, a.count + 1);
  doc.messages[0].content = "rewrite"; fs.writeFileSync(file, JSON.stringify(doc)); assert.equal(advanceReplay(id, id).status, "source_changed");
});

test("Hermes WAL-only changes, row IDs and session scoping are retained", async () => {
  const id = session(), dir = path.join(root, id); fs.mkdirSync(dir); const file = path.join(dir, "state.db");
  const db = new Database(file); db.pragma("journal_mode=WAL"); db.pragma("wal_autocheckpoint=0");
  db.exec(`CREATE TABLE sessions(id TEXT PRIMARY KEY,source TEXT,model TEXT,parent_session_id TEXT,started_at REAL,ended_at REAL,message_count INTEGER,tool_call_count INTEGER,cwd TEXT,title TEXT,archived INTEGER DEFAULT 0,hidden INTEGER DEFAULT 0,last_activity_at REAL,display_name TEXT);
    CREATE TABLE session_model_usage(session_id TEXT,model TEXT,input_tokens INTEGER,output_tokens INTEGER,cache_read_tokens INTEGER,cache_write_tokens INTEGER);
    CREATE TABLE messages(id INTEGER PRIMARY KEY AUTOINCREMENT,session_id TEXT,role TEXT,content TEXT,tool_call_id TEXT,tool_calls TEXT,tool_name TEXT,timestamp REAL);`);
  db.prepare("INSERT INTO sessions(id,source,model,started_at,message_count,tool_call_count,title) VALUES(?,'cli','local',1788000000,1,0,'Hermes replay')").run(id);
  const insert = db.prepare("INSERT INTO messages(session_id,role,content,timestamp) VALUES(?,'user',?,1788000001)"); insert.run(id, "first"); insert.run("other", "private other session");
  _setCollectionSourceDefsForTest([{ id, label: "DB fixture", roots: [dir], format: "hermes-sqlite", parseable: true }]);
  try {
    const { parseHermesDbSessions } = await import("../lib/live/parse-hermes-db");
    db.prepare("INSERT INTO sessions(id,source,started_at,message_count,tool_call_count) VALUES('other','cli',1788000000,1,0)").run();
    const single = parseHermesDbSessions(file, 0, undefined, id);
    assert.deepEqual(single.map(s => s.sessionId), [id]);
    const all = parseHermesDbSessions(file, 0);
    assert.equal(all.length, 2);
    assert.equal(single[0].lastPromptPreview, all.find(s => s.sessionId === id)?.lastPromptPreview);
    assert.deepEqual(parseHermesDbSessions(file, 0, undefined, "absent"), []);
    // Same message count and activity timestamp. A content-only WAL edit
    // still has to invalidate the persistent tool counts after a restart.
    db.exec("UPDATE sessions SET tool_call_count=1 WHERE id='other'; UPDATE messages SET role='tool', tool_name='read', content='done' WHERE id=2");
    const { clearHermesDbMemoForTests } = await import("../lib/live/parse-hermes-db");
    const errors = () => parseHermesDbSessions(file, 0).find(s => s.sessionId === "other")?.toolSummaries[0]?.errors;
    assert.equal(errors(), 0);
    clearHermesDbMemoForTests();
    assert.equal(errors(), 0);
    db.exec("UPDATE messages SET content='error' WHERE id=2");
    clearHermesDbMemoForTests();
    assert.equal(errors(), 1);
    const a = advanceReplay(id, id); assert.equal(a.count, 1); assert.equal(page(id, a.generation).events[0].record?.rowId, 1);
    const stat = fs.statSync(file); insert.run(id, "x".repeat(8500) + "original"); assert.equal(fs.statSync(file).mtimeMs, stat.mtimeMs);
    const b = advanceReplay(id, id); assert.equal(b.count, 2); assert.equal(b.generation, a.generation); assert.equal(page(id, b.generation).events.some(e => e.preview.includes("private")), false);
    db.prepare("UPDATE messages SET content=? WHERE id=3").run("x".repeat(8500) + "modified");
    assert.equal(advanceReplay(id, id).status, "source_changed", "edits beyond the bounded preview must invalidate continuity");
    advanceReplay(id, id, { refresh: true });
    db.prepare("UPDATE messages SET content='edited' WHERE id=1").run(); assert.equal(advanceReplay(id, id).status, "source_changed");
  } finally { db.close(); }
});

test("source-qualified identities reject escaping input and API pages are bounded", async () => {
  const f = fixture([message("safe")]); const m = advanceReplay(f.id, f.id);
  assert.throws(() => advanceReplay("detect-only", f.id), /source/i);
  const res = await eventsRoute(new Request(`http://localhost/api/collection/replay/events?sourceId=${f.id}&sessionId=${f.id}&generation=${m.generation}&offset=-1`));
  assert.equal(res.status, 400); assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.throws(() => replayDetail(f.id, "../../other", m.generation, "anything"));
});

test("recorded child relationships are source scoped and missing parents remain visible", () => {
  const id = session(), dir = path.join(root, id); fs.mkdirSync(dir);
  const records = (child: string, parent?: string) => [{ type: "session_meta", timestamp: at(0), payload: { id: child, cwd: "/tmp/replay", ...(parent ? { source: { subagent: { thread_spawn: { parent_thread_id: parent, agent_nickname: child } } } } : {}) } }, message("task")];
  fs.writeFileSync(path.join(dir, "root.jsonl"), records("root").map(r => JSON.stringify(r)).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "child.jsonl"), records("child", "root").map(r => JSON.stringify(r)).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "grandchild.jsonl"), records("grandchild", "child").map(r => JSON.stringify(r)).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "root-copy.jsonl"), records("root").map(r => JSON.stringify(r)).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "orphan.jsonl"), records("orphan", "missing").map(r => JSON.stringify(r)).join("\n") + "\n");
  _setCollectionSourceDefsForTest([{ id, label: "Codex fixture", roots: [dir], format: "codex-sessions", parseable: true }]);
  const tree = replayTree(id, "root"); assert.deepEqual(tree.tracks.map(t => t.sessionId).sort(), ["child", "grandchild", "root"]);
  assert.equal(tree.tracks.find(t => t.sessionId === "grandchild")?.depth, 2);
  assert.equal(tree.tracks.find(t => t.sessionId === "root")?.ambiguous, true);
  assert.equal(replayTree(id, "orphan").tracks.find(t => t.sessionId === "missing")?.available, false);
});


test("rewriting a partly expanded compound record invalidates the generation", () => {
  const f = fixture([{ type: "assistant", timestamp: at(1), message: { content: Array.from({ length: 300 }, (_, i) => ({ type: "text", text: `part ${i}` })) } }]);
  const a = advanceReplay(f.id, f.id); assert.equal(a.count, 240); assert.equal(a.status, "indexing");
  closeReplayDb(); // Integrity must survive loss of process-local hash state.
  fs.writeFileSync(f.file, fs.readFileSync(f.file, "utf8").replace("part 0", "edit 0"));
  const b = advanceReplay(f.id, f.id); assert.equal(b.status, "source_changed"); assert.equal(b.count, 240);
  assert.equal(page(f.id, a.generation).events[1].preview, "part 0");
});

test("unchanged compound expansion resumes indexing with every stable event identity", () => {
  const f = fixture([{ type: "assistant", timestamp: at(1), message: { content: Array.from({ length: 500 }, (_, i) => ({ type: "text", text: `part ${i}` })) } }]);
  let m = advanceReplay(f.id, f.id); closeReplayDb();
  fs.appendFileSync(f.file, JSON.stringify(message("after compound", 2)) + "\n");
  while (m.status === "indexing") m = advanceReplay(f.id, f.id);
  assert.equal(m.count, 502);
  const last = replayEvents(f.id, f.id, m.generation, { offset: 498 });
  assert.deepEqual(last.events.slice(0, 3).map(e => e.record?.expansion), [497, 498, 499]);
  assert.equal(last.events[3].preview, "after compound");
  assert.ok(last.events.every(e => e.id.startsWith(`${f.id}:${f.id}:`)));
});

test("ambiguous repeated outstanding tool identities remain unpaired with unknown duration", () => {
  const call = (seconds: number) => ({ type: "response_item", timestamp: at(seconds), payload: { type: "function_call", call_id: "duplicate", name: "shell", arguments: "true" } });
  const f = fixture([call(1), call(2), { type: "response_item", timestamp: at(3), payload: { type: "function_call_output", call_id: "duplicate", output: "Exit code: 0" } }]);
  const m = advanceReplay(f.id, f.id); const events = page(f.id, m.generation).events;
  assert.equal(events[3].pairId, undefined); assert.equal(events[3].tool?.durationMs, undefined);
  assert.equal(events[1].pairId, undefined); assert.equal(events[2].pairId, undefined);
});

test("recorded and inferred failure provenance, inherited context, malformed records and raw caps are explicit", () => {
  const f = fixture([
    { ...message("inherited prompt"), inherited: true },
    { type: "response_item", payload: { type: "function_call_output", call_id: "missing", output: "Exit code: 1" } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "missing2", content: "failed", is_error: true }] } },
    message("x".repeat(100000)),
  ]);
  fs.appendFileSync(f.file, "{malformed\n");
  const before = digest(f.file), m = advanceReplay(f.id, f.id), events = page(f.id, m.generation).events;
  assert.equal(events[1].inherited, true);
  assert.equal(events[2].tool?.statusSource, "inferred"); assert.equal(events[3].tool?.statusSource, "recorded");
  assert.equal(events[2].tool?.durationMs, undefined);
  assert.equal(events[5].type, "malformed");
  const detail = replayDetail(f.id, f.id, m.generation, events[4].id);
  assert.equal(detail.truncated, true); assert.equal(detail.content?.length, 64 * 1024);
  assert.equal(digest(f.file), before);
  assert.equal(replayEvents(f.id, f.id, m.generation, { kind: "errors", afterSequence: 2 }).events[0].id, events[3].id);
});


test("Hermes snapshot compound checkpoints detect edits before continuation", () => {
  const id = session(), dir = path.join(root, id); fs.mkdirSync(dir);
  const file = path.join(dir, "session_partial.json");
  const doc = { session_id: id, session_start: at(0), messages: [{ role: "assistant", timestamp: at(1), content: "before", tool_calls: Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, function: { name: "read", arguments: "{}" } })) }] };
  fs.writeFileSync(file, JSON.stringify(doc));
  _setCollectionSourceDefsForTest([{ id, label: "Hermes compound", roots: [dir], format: "hermes-json", parseable: true }]);
  const a = advanceReplay(id, id); assert.equal(a.count, 240); assert.equal(a.timing, "recorded");
  doc.messages[0].content = "edited"; fs.writeFileSync(file, JSON.stringify(doc)); closeReplayDb();
  assert.equal(advanceReplay(id, id).status, "source_changed");
});

test("same session ID in distinct sources never shares indexed events", () => {
  const id = session(), a = path.join(root, `${id}-a`), b = path.join(root, `${id}-b`); fs.mkdirSync(a); fs.mkdirSync(b);
  for (const [dir, text] of [[a, "alpha"], [b, "beta"]]) fs.writeFileSync(path.join(dir, "session.jsonl"), [JSON.stringify({ type: "system", sessionId: id }), JSON.stringify(message(text))].join("\n") + "\n");
  _setCollectionSourceDefsForTest([{ id: `${id}-a`, label: "A", roots: [a], format: "jsonl-dir", parseable: true }, { id: `${id}-b`, label: "B", roots: [b], format: "jsonl-dir", parseable: true }]);
  const ma = advanceReplay(`${id}-a`, id), mb = advanceReplay(`${id}-b`, id);
  const ea = replayEvents(`${id}-a`, id, ma.generation).events[1], eb = replayEvents(`${id}-b`, id, mb.generation).events[1];
  assert.equal(ea.preview, "alpha"); assert.equal(eb.preview, "beta"); assert.notEqual(ea.id, eb.id);
  assert.throws(() => replayEvents(`${id}-b`, id, ma.generation), /generation/);
});

test("oversized records remain bounded explicit evidence and do not hide subsequent events", () => {
  const f = fixture([message("x".repeat(4 * 1024 * 1024 + 1)), message("after oversize")]);
  const m = advanceReplay(f.id, f.id); const events = page(f.id, m.generation).events;
  assert.equal(events[1].type, "truncated"); assert.ok(events[1].preview.length < 1000);
  assert.equal(events[2].preview, "after oversize"); assert.equal(m.count, 3);
});


test("recorded Codex fork boundary labels inherited context across windows", () => {
  const f = fixture([{ type: "session_meta", payload: { id: "parent" } }, ...Array.from({ length: 240 }, (_, i) => message(`inherited ${i}`)), { type: "session_meta", payload: { id: "child", source: { subagent: { thread_spawn: { parent_thread_id: "parent" } } } } }, message("new child activity")]);
  const a = readTranscriptWindow(f.file, "codex-sessions", { sessionId: "child" });
  const b = readTranscriptWindow(f.file, "codex-sessions", { sessionId: "child", byteOffset: a.nextByteOffset, state: a.nextState });
  assert.equal(a.turns.at(-1)?.inherited, true); assert.equal(b.turns[0].inherited, true);
  assert.equal(b.turns.at(-1)?.inherited, undefined); assert.equal(b.turns.at(-1)?.preview, "new child activity");
});


test("refresh re-resolves session identity instead of adopting a replacement at the cached path", () => {
  const f = fixture([message("original session evidence")]); const a = advanceReplay(f.id, f.id);
  fs.writeFileSync(f.file, [JSON.stringify({ type: "system", sessionId: "different-session" }), JSON.stringify(message("replacement evidence"))].join("\n") + "\n");
  assert.equal(advanceReplay(f.id, f.id).status, "source_changed");
  const refreshed = advanceReplay(f.id, f.id, { refresh: true });
  assert.equal(refreshed.status, "unavailable"); assert.equal(refreshed.generation, a.generation);
  assert.equal(page(f.id, a.generation).events[1].preview, "original session evidence");
});

test("deep event navigation keeps preceding context and cursor pages remain lossless", () => {
  const f = fixture(Array.from({ length: 510 }, (_, i) => message(`context ${i}`)));
  let m = advanceReplay(f.id, f.id); while (m.status === "indexing") m = advanceReplay(f.id, f.id);
  const target = replayEvents(f.id, f.id, m.generation, { offset: 250 }).events[0];
  const around = replayEvents(f.id, f.id, m.generation, { eventId: target.id });
  assert.equal(around.offset, 244); assert.equal(around.events.length, 240);
  assert.equal(around.events[6].id, target.id);
  const next = replayEvents(f.id, f.id, m.generation, { cursor: around.nextCursor! });
  assert.equal(next.events[0].sequence, around.events.at(-1)!.sequence + 1);
  const filtered = replayEvents(f.id, f.id, m.generation, { kind: "activity" });
  assert.equal(filtered.total, 510); assert.ok(filtered.events.every(e => e.kind !== "meta"));
});

test("expanded evidence selects a compound block and preserves its paired projection", () => {
  const output = "first line\n" + "recorded output\n".repeat(80);
  const f = fixture([{ type: "assistant", timestamp: at(1), message: { content: [
    { type: "image", source: { data: "not textual evidence" } },
    { type: "text", text: "Before call" },
    { type: "tool_use", id: "expand", name: "shell", input: { cmd: "npm test" } },
    { type: "text", text: "After call" },
  ] } }, { type: "user", timestamp: at(4), message: { content: [{ type: "tool_result", tool_use_id: "expand", content: output, is_error: true }] } }]);
  const m = advanceReplay(f.id, f.id), events = page(f.id, m.generation).events;
  const call = events.find(e => e.tool?.phase === "call")!;
  const result = events.find(e => e.tool?.phase === "result")!;
  const input = replayDetail(f.id, f.id, m.generation, call.id);
  assert.equal(input.eventContent?.text, '{\n  "cmd": "npm test"\n}');
  assert.equal(input.eventContent?.label, "Recorded input");
  assert.ok(!input.eventContent?.text.includes("Before call"));
  assert.equal(input.pairedEvent?.id, result.id);
  const detail = replayDetail(f.id, f.id, m.generation, result.id);
  assert.equal(detail.eventContent?.text, output); assert.equal(detail.pairedEvent?.id, call.id);
  assert.equal(detail.event.tool?.statusSource, "recorded");
  fs.renameSync(f.file, `${f.file}.gone`);
  const retained = replayDetail(f.id, f.id, m.generation, result.id);
  assert.equal(retained.rawAvailable, false); assert.equal(retained.eventContent, undefined);
  assert.equal(retained.pairedEvent?.id, call.id);
});

test("expanded content supports Codex envelopes, Hermes records, mappings and byte bounds", () => {
  const read = (record: unknown, expansion = 0) => transcriptEventContent(JSON.stringify(record), expansion);
  assert.equal(read({ type: "event_msg", payload: { type: "agent_message", message: "full\nmessage" } })?.text, "full\nmessage");
  assert.equal(read({ type: "item.completed", item: { type: "function_call", arguments: "echo hello" } })?.text, "echo hello");
  assert.equal(read({ type: "response_item", payload: { type: "function_call_output", output: [{ type: "text", text: "result" }] } })?.text, "result");
  assert.equal(read({ type: "assistant", message: { content: [{ type: "text", text: "Hermes" }] }, __replayRowId: 37 })?.text, "Hermes");
  const mapped = transcriptEventContent(JSON.stringify({ data: { input: "echo mapped", name: "shell" } }), 0, { toolCallName: "data.name", toolCallInput: "data.input" });
  assert.equal(mapped?.text, "echo mapped");
  const bounded = read({ type: "response_item", payload: { type: "function_call_output", output: "測".repeat(100_000) } })!;
  assert.equal(bounded.truncated, true); assert.ok(Buffer.byteLength(bounded.text) <= 64 * 1024); assert.ok(!bounded.text.includes("�"));
  assert.equal(read({ type: "response_item", payload: { type: "reasoning", encrypted_content: "secret" } }), undefined);
  assert.equal(transcriptEventContent("malformed", 0), undefined);
  assert.equal(read({ type: "assistant", message: { content: "one event" } }, 1), undefined);
});

test("investigation finds late events, keeps context bounded and ranks only reciprocal timed results", async () => {
  const { GET } = await import("../app/api/collection/replay/investigate/route");
  const call = (id:string,t:number) => ({type:"response_item",timestamp:at(t),payload:{type:"function_call",name:"shell",call_id:id,arguments:"command"}});
  const result = (id:string,t:number) => ({type:"response_item",timestamp:at(t),payload:{type:"function_call_output",call_id:id,output:"Exit code: 1"}});
  const f=fixture([...Array.from({length:241},(_,i)=>message("entry "+i)),message("late evidence"),
    call("dup",1), call("dup",2), result("dup",9), call("zero",2), result("zero",2),
    call("reversed",6),result("reversed",5),call("timed",7),result("timed",12)]);
  const initial=advanceReplay(f.id,f.id);
  const query=(params:Record<string,string>)=>GET(new Request("http://localhost/api/collection/replay/investigate?"+new URLSearchParams({
    sourceId:f.id,sessionId:f.id,generation:initial.generation,...params,
  })));
  const partial=await query({q:"late evidence"}).json();
  assert.equal(partial.total,0);
  assert.equal(partial.complete,false);
  const next=advanceReplay(f.id,f.id);
  assert.equal(next.coverage,"complete");
  const match=await query({q:"late evidence"}).json();
  assert.equal(match.total,1);
  assert.equal(match.hits[0].sequence,242);
  assert.equal(match.context.length,7);
  const timed=await query({mode:"slow",tool:"shell"}).json();
  assert.deepEqual(timed.hits.map((h:{elapsed:number})=>h.elapsed),[5000,0]);
  const focused=await query({mode:"slow",tool:"shell",focus:timed.hits[1].id}).json();
  assert.equal(focused.target,timed.hits[1].id);
  assert.equal((await query({mode:"errors"}).json()).total,4);
  assert.equal((await query({mode:"prompts",page:"2"}).json()).hits.length,12);
  assert.equal(query({mode:"wrong"}).status,400);
  assert.equal(query({page:"-1"}).status,400);
  assert.equal(query({generation:"old"}).status,409);
  fs.appendFileSync(f.file,JSON.stringify(message("late evidence too"))+"\n");
  advanceReplay(f.id,f.id);
  assert.equal((await query({q:"late evidence"}).json()).total,2);
  advanceReplay(f.id,f.id,{refresh:true});
  assert.equal(query({q:"late evidence"}).status,409);
});

test("Collection finds terms across messages without weakening exact reader searches", async () => {
  const { GET } = await import("../app/api/collection/replay/investigate/route");
  const f = fixture([
    message("Can the trail map work offline?"), message("Keep the saved maps on the device."),
    message("Only this one has the exact phrase."), message("A different exact result."),
    ...Array.from({length: 14}, (_, n) => message("another route " + n)),
    {type: "assistant", message: {content: [{type: "thinking", thinking: "offline hiddenword"}]}},
  ]);
  const { generation } = advanceReplay(f.id, f.id);
  const read = (q: string, extra: Record<string, string> = {}) => GET(new Request(
    "http://localhost/api/collection/replay/investigate?" + new URLSearchParams({
      sourceId: f.id, sessionId: f.id, generation, q, ...extra,
    }))).json();
  const expand = { fallback: "terms" };
  assert.equal((await read("offline maps")).total, 0);
  const split = await read("offline maps", expand);
  assert.deepEqual(split.terms, ["offline", "maps"]);
  assert.deepEqual(split.hits.map((h: { sequence: number }) => h.sequence), [1, 2]);
  assert.ok(!JSON.stringify(split).includes("hiddenword"));
  assert.equal((await read("offline maps")).total, 0, "fallback cannot contaminate literal searches");
  assert.equal((await read("offline maps", { ...expand, mode: "tools" })).total, 0);
  assert.equal((await read("offline maps", { ...expand, tool: "custom" })).total, 0);
  const literal = await read("exact phrase", expand);
  assert.equal(literal.total, 1);
  assert.equal(literal.terms, undefined);
  const second = await read("offline route", { ...expand, page: "2" });
  assert.equal(second.total, 15);
  assert.equal(second.hits.length, 3);
  assert.equal((await read("offline A B C D E F", expand)).total, 0);
  assert.equal((await read("offline .*+[]", expand)).total, 1);
});

test("indexed seek selects a bounded late window and refuses mismatched evidence",()=>{
  const {id,file}=fixture(Array.from({length:720},(_,i)=>message("turn "+i)));
  const {generation}=advanceReplay(id,id);
  for(let i=0;i<3;i++) advanceReplay(id,id,{generation});
  const event=replayEvents(id,id,generation,{offset:670}).events[0];
  const detail=replayDetail(id,id,generation,event.id);
  const hint=Object.fromEntries(new URL(detail.transcriptHref!,"http://localhost").searchParams);
  const hit=seekTranscript(id,id,hint);
  assert.ok(hit);
  assert.equal(hit.start,600);
  assert.equal(hit.turns[hit.target-hit.start].id,event.id);
  assert.ok(hit.turns.length<=120);
  assert.equal(seekTranscript(id,id,{record:hint.record,expansion:hint.expansion})?.target,670);
  assert.equal(seekTranscript(id,id,{...hint,turn:"672"}),null);
  assert.equal(seekTranscript(id,id,{...hint,generation:"stale"}),null);
  fs.appendFileSync(file,"{}\n");
  assert.equal(seekTranscript(id,id,hint),null);
});

test("sparse transcript seek resumes beyond Replay and invalidates on rewrite",async()=>{
  const {sparseSeek}=await import("../lib/collection/sparse-transcript");
  const {resolveCollectionSession}=await import("../lib/collection/resolver");
  const {id,file}=fixture(Array.from({length:1220},(_,i)=>message("turn "+i)));
  const {generation}=advanceReplay(id,id);
  const source=resolveCollectionSession({sourceId:id,sessionId:id});
  assert.ok(source && "file" in source);
  const first=await sparseSeek(source,1205);
  assert.ok(first && !("pending" in first));
  assert.equal(first.initial,240);
  let reference=readTranscriptWindow(file,source.spec.format,{sessionId:id,completeOnly:true});
  while (!reference.done && reference.offset+reference.turns.length<1205) {
    reference=readTranscriptWindow(file,source.spec.format,{sessionId:id,completeOnly:true,
      state:reference.nextState,byteOffset:reference.nextByteOffset});
  }
  assert.deepEqual(first.turns[1204-first.start],reference.turns[1204-reference.offset]);
  const next=await sparseSeek(source,1205,first.generation);
  assert.ok(next && !("pending" in next));
  assert.equal(next.windows,1);
  assert.deepEqual(next.turns,first.turns);
  assert.equal(replayEvents(id,id,generation).total,240);
  assert.equal(await sparseSeek(source,1222),null);
  fs.appendFileSync(file,"{}\n");
  assert.equal(await sparseSeek(source,1205,first.generation),null);
});
