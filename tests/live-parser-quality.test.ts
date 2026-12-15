import test, { after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getErroringTurns, parseSessionTranscript } from "../lib/live";
import { parseTranscriptRecords, scanSessionTurns } from "../lib/live/transcript";
import { extractSearchText, SEARCH_TEXT_CAP_PER_SIDE } from "../lib/collection/search";
import { _setCacheDbForTest } from "../lib/live-cache";

const cache = new Database(":memory:");
_setCacheDbForTest(cache);
after(() => { _setCacheDbForTest(null); cache.close(); });

function fixture(records: unknown[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openeval-live-parser-quality-"));
  const file = path.join(dir, "session.jsonl");
  fs.writeFileSync(file, records.map((record) => JSON.stringify(record)).join("\n"), "utf8");
  return file;
}

test("normalizes wrapped, flat, redacted, and compound reasoning without dropping adjacent evidence", () => {
  const file = fixture([
    { type: "response_item", timestamp: "2026-08-01T10:00:00.000Z", payload: { type: "reasoning", summary: { content: [{ type: "summary_text", text: "Compare the measured evidence." }] } } },
    { type: "agent_reasoning", timestamp: "2026-08-01T10:00:01.000Z", content: [{ type: "summary_text", text: "Check the source boundary." }] },
    { type: "response_item", timestamp: "2026-08-01T10:00:02.000Z", payload: { type: "redacted_thinking", encrypted_content: "sealed" } },
    { type: "assistant", timestamp: "2026-08-01T10:00:03.000Z", message: { content: [
      { type: "thinking", thinking: "Plan the safe change." },
      { type: "text", text: "I will make the change." },
      { type: "tool_use", id: "call-1", name: "Read", input: { file_path: "lib/live/transcript.ts" } },
    ] } },
  ]);
  try {
    const parsed = parseSessionTranscript(file, "jsonl-dir");
    assert.equal(parsed.error, undefined);
    const reasoning = parsed.turns.filter((turn) => turn.reasoning);
    assert.equal(reasoning.length, 4);
    assert.deepEqual(reasoning.map((turn) => turn.reasoning?.kind), ["summary", "summary", "encrypted", "thinking"]);
    assert.deepEqual(reasoning.map((turn) => turn.reasoning?.source), ["codex", "generic", "codex", "claude"]);
    assert.match(reasoning[0].preview, /Compare the measured evidence/);
    assert.match(reasoning[1].preview, /Check the source boundary/);
    assert.equal(reasoning[2].preview, "(encrypted reasoning)");
    assert.match(reasoning[3].preview, /Plan the safe change/);
    assert.ok(parsed.turns.some((turn) => turn.label === "Assistant"));
    assert.ok(parsed.turns.some((turn) => turn.tool?.name === "Read"));
  } finally {
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }
});

test("tolerates object-wrapped text and preserves a bounded unavailable marker", () => {
  const long = "reasoning ".repeat(10_000);
  const file = fixture([
    { type: "item.completed", item: { type: "agent_reasoning", summary: { text: long } } },
    { type: "item.completed", item: { type: "redacted_thinking", redacted_content: "sealed" } },
  ]);
  try {
    const parsed = parseSessionTranscript(file, "jsonl-dir");
    assert.equal(parsed.turns.length, 2);
    assert.equal(parsed.turns[0].reasoning?.kind, "summary");
    assert.equal(parsed.turns[0].preview, long, "The reader must preserve recorded reasoning within the raw-record byte limit.");
    const visited: number[] = [];
    const indexed = parseSessionTranscript(file, "jsonl-dir", undefined, (_turn, _record, index) => visited.push(index));
    assert.deepEqual(visited, [0, 1]);
    assert.equal(indexed.turns.length, 2);
    assert.equal(indexed.turns[0].preview, long.slice(0, 420) + "...");
    assert.ok(indexed.turns[0].preview.length <= 423);
    assert.equal(indexed.turns[1].preview, "(encrypted reasoning)");
    assert.equal(parsed.turns[1].reasoning?.kind, "encrypted");
    assert.equal(parsed.turns[1].preview, "(encrypted reasoning)");
  } finally {
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }
});

test("streamed turns preserve both ends of recorded text without retaining a session", () => {
  const long = "start-here " + "detail ".repeat(10_000) + " end-here";
  const file = fixture([
    { type: "item.completed", item: { type: "agent_reasoning", summary: { text: long } } },
    { type: "item.completed", item: { type: "redacted_thinking", redacted_content: "sealed" } },
  ]);
  try {
    const observed: number[] = [];
    const result = scanSessionTurns(file, (turn) => observed.push(turn.preview.length));
    assert.equal(result.error, undefined);
    assert.deepEqual(observed, [long.length, "(encrypted reasoning)".length]);
    assert.deepEqual(result.turns, []);
    const text = extractSearchText(file).assistantText;
    assert.equal(text.length, SEARCH_TEXT_CAP_PER_SIDE);
    assert.ok(text.startsWith("[Reasoning] start-here "));
    assert.ok(text.endsWith("end-here"));
    assert.ok(!text.includes("sealed"));
  } finally {
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }
});

test("a streaming projection keeps the same compound turn cap and resume position", () => {
  const items = ["one", "two", "three"].map((text) => ({ type: "text", text }));
  const lines = [JSON.stringify({ type: "assistant", message: { content: items } })];
  const standard = parseTranscriptRecords(lines, { maxTurns: 2 });
  const observed: string[] = [];
  const scanned = parseTranscriptRecords(lines, { maxTurns: 2, consume: (t) => observed.push(t.preview) });
  assert.deepEqual(observed, ["one", "two"]);
  assert.deepEqual(scanned.turns, []);
  assert.deepEqual(scanned.resume, standard.resume);
  assert.equal(scanned.resume?.expandedOffset, 2);
  assert.deepEqual(scanned.normalization, standard.normalization);
});

test("Live keeps recent recorded notes and each incident neighbor once, in source order", () => {
  const note = (text: string) => ({ type: "item.completed", item: { type: "agent_reasoning", summary: text } });
  const prose = (text: string) => ({ type: "user", message: { content: text } });
  const file = fixture([]);
  fs.writeFileSync(file, [
    JSON.stringify(prose("before")), JSON.stringify(note("note one")),
    "{", "{", JSON.stringify(prose("after")), JSON.stringify(prose("skip")), JSON.stringify(note("last note")),
  ].join("\n"));
  try {
    const include = (turn: { label: string }) => turn.label === "Reasoning";
    const result = getErroringTurns(file, "jsonl-dir", undefined, { include, limit: 12 });
    assert.deepEqual(result.turns.map(t => t.record?.index), [2, 3, 4, 5, 7]);
    assert.equal(result.truncated, false);
    const small = getErroringTurns(file, "jsonl-dir", undefined, { include, limit: 2 });
    assert.deepEqual(small.turns.map(t => t.record?.index), [5, 7]);
    assert.equal(small.truncated, true);
  } finally {
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }
});

test("a few very long notes cannot turn Live context into a whole transcript", () => {
  const file = fixture(Array.from({ length: 13 }, (_, i) => ({
    type: "item.completed", item: { type: "agent_reasoning", summary: "note-" + i + " " + "x".repeat(700_000) },
  })));
  try {
    const result = getErroringTurns(file, "jsonl-dir", undefined, { include: () => true });
    assert.equal(result.truncated, true);
    assert.ok(result.turns.length > 0 && result.turns.length < 13);
    assert.ok(Buffer.byteLength(JSON.stringify(result.turns)) <= 8 * 1024 ** 2);
    assert.match(result.turns.at(-1)!.preview, /^note-12 /);
  } finally {
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }
});
