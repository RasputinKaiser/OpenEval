import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { savedMatches, savedWindow, searchTerms } from "../lib/live/reader-text";
import { recordScanner, recordSize } from "../lib/live/recorded-text";
import {
  parseTranscriptRecords,
  readTranscriptWindow,
} from "../lib/live/transcript";

test("empty phrase searches offer short literal alternatives without truncating long requests", () => {
  assert.deepEqual(searchTerms("  offline   maps*   offline "), ["offline", "maps"]);
  assert.deepEqual(searchTerms("map.ts π [title]"), ["map.ts", "π", "[title]"]);
  assert.deepEqual(searchTerms("one one"), []);
  assert.deepEqual(searchTerms("a b c d e f g"), []);
  assert.deepEqual(searchTerms(" *  "), []);
});

function read(
  records: unknown[],
  notes = true,
  query = "",
  target?: number,
  page = 0,
) {
  const probe = recordScanner(query, notes, target, page);
  parseTranscriptRecords(
    records.map((x) => JSON.stringify(x)),
    { visit: probe.scan },
  );
  return probe.result();
}
test("saved matches prefer the full phrase, then mark every alternative at its own position", () => {
  const repeated = "Night ferry" + " longer ".repeat(200) + "ferry only. Night ferry";
  const exact = savedMatches(repeated, "night ferry");
  assert.equal(exact.split, false);
  assert.deepEqual(exact.offsets, [0, 11, repeated.length - 11, repeated.length]);
  const separate = savedMatches("Ferry by day. Departures by night.", "night ferry");
  assert.equal(separate.split, true);
  assert.deepEqual(separate.offsets, [0, 5, 28, 33]);
  assert.deepEqual(savedMatches("Ferry by day", "ferr*").offsets, [0, 4]);
  assert.deepEqual(savedMatches("a+b and (a)", "a+b (a)").offsets, [0, 3, 8, 11]);
  assert.deepEqual(savedMatches("no visible match", "*").offsets, []);
  assert.deepEqual(savedMatches("x".repeat(32000), "x").offsets.slice(-2), [31999, 32000]);
});

test("navigation keeps a complete selected occurrence, including near emoji and section ends", () => {
  for (const length of [0, 1, 179, 180, 181, 1000, 31000]) {
    const text = "🌊".repeat(length) + "x" + "a".repeat(512) + "🌊".repeat(500);
    const at = text.indexOf("a"), end = at + 512;
    const { before, after } = savedWindow(text, at, end);
    assert.ok(0 <= before && before <= at && after >= end && after <= text.length);
    assert.ok(!/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(text.slice(before, after)));
    assert.equal(text.slice(0, before) + text.slice(before, after) + text.slice(after), text);
  }
});

test("recorded reasoning and prose retain their own addresses through long matches", () => {
  const records = [
    {
      type: "assistant",
      message: {
        content: [
          {
            type: "thinking",
            thinking: "abc ".repeat(recordSize / 2) + "distinctive",
          },
          { type: "text", text: "final answer" },
        ],
      },
    },
  ];
  const hit = read(records, true, "distinctive");
  assert.equal(hit.rows.length, 1);
  assert.equal(hit.rows[0].page, 2);
  assert.equal(read(records, true, "distinctive", 0, 2).detail, "distinctive");
  assert.equal(read(records, false).rows[1].excerpt, "final answer");
});
test("scratchpads, attached notes, commentary and planning calls are searchable without opaque content", () => {
  const records = [
    { type: "scratchpad", text: "outline" },
    {
      type: "user",
      message: { content: "question", notes: [{ text: "annotation" }] },
    },
    {
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        phase: "commentary",
        content: [{ type: "output_text", text: "progress" }],
      },
    },
    {
      type: "response_item",
      payload: {
        type: "function_call",
        name: "update_plan",
        call_id: "1",
        arguments: '{"plan":"next step"}',
      },
    },
    {
      type: "response_item",
      payload: { type: "reasoning", encrypted_content: "opaque", summary: [] },
    },
    {
      type: "response_item",
      payload: {
        type: "reasoning",
        encrypted_content: "opaque",
        summary: [{ type: "summary_text", text: "saved summary" }],
      },
    },
  ];
  const r = read(records);
  assert.deepEqual(
    r.rows.map((x) => x.excerpt),
    [
      "outline",
      "annotation",
      "progress",
      '{"plan":"next step"}',
      "saved summary",
    ],
  );
  assert.equal(r.unavailable, 1);
  assert.doesNotMatch(JSON.stringify(read(records, false)), /opaque/);
});
test("record scan continues with absolute turn numbers", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oe-records-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "source.jsonl");
  fs.writeFileSync(
    file,
    Array.from({ length: 242 }, (_, i) =>
      JSON.stringify({
        type: "user",
        message: { content: "<scratchpad> entry " + i },
      }),
    ).join("\n"),
  );
  const first = readTranscriptWindow(file, "claude-projects");
  assert.ok(first.nextState);
  const probe = recordScanner("entry 241", true);
  readTranscriptWindow(file, "claude-projects", {
    state: first.nextState,
    byteOffset: first.nextByteOffset,
    visit: probe.scan,
  });
  assert.deepEqual(
    probe.result().rows.map((x) => x.index),
    [241],
  );
});

import Database from "better-sqlite3";
test("Hermes full search looks beyond the short ledger projection", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oe-ledger-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "state.db");
  const db = new Database(file);
  db.exec(
    "CREATE TABLE messages(id INTEGER PRIMARY KEY,session_id TEXT,role TEXT,content TEXT,tool_calls TEXT,tool_call_id TEXT,tool_name TEXT,timestamp REAL,reasoning TEXT)",
  );
  db.prepare(
    "INSERT INTO messages(session_id,role,content,reasoning) VALUES(?,?,?,?)",
  ).run(
    "s",
    "assistant",
    "a ".repeat(6500) + "closing",
    "b ".repeat(6700) + "outline",
  );
  db.close();
  const probe = recordScanner("", false);
  const win = readTranscriptWindow(file, "hermes-sqlite", {
    sessionId: "s",
    visit: probe.scan,
  });
  assert.equal(win.turns.length, 2);
  assert.ok(win.turns.every((x) => x.preview.length < 8000));
  assert.equal(
    probe.result().rows.every((x) => x.more),
    true,
  );
  for (const q of ["closing", "outline"]) {
    const search = recordScanner(q, false);
    readTranscriptWindow(file, "hermes-sqlite", {
      sessionId: "s",
      visit: search.scan,
    });
    assert.ok(search.result().rows[0].excerpt.includes(q));
  }
});
