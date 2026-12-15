import test from "node:test";
import assert from "node:assert/strict";
import type { LiveTranscriptTurn } from "../lib/live";
import { evidenceKey, toolView, readerMap, position, positionUrl, parseNotes } from "../components/transcript-reader";

const turn = (index: number): LiveTranscriptTurn => ({
  type: "message", severity: "info", label: "test", preview: "", record: { index, expansion: 0 }
});

test("map stays bounded and retains an isolated error and exact prompt offsets", () => {
  const turns = Array.from({ length: 2049 }, (_, i) => turn(i + 1));
  turns[2000].severity = "error";
  turns[1999].role = "user";
  const map = readerMap(turns);
  assert.ok(map.bins.length <= 64);
  assert.equal(map.bins.find(b => b.priority === 4)?.target, 2000);
  assert.deepEqual(map.prompts, [1999]);
  assert.equal(map.records.get("2001/0/"), 2000);
});

test("group only recorded identifiers even across interleaved events", () => {
  const turns = [1,2,3,4].map(turn);
  turns[0].tool = { phase: "call", name: "shell", callId: "x" };
  turns[1].tool = { phase: "call", name: "shell", callId: "y" };
  turns[2].tool = { phase: "result", name: "shell" };
  turns[3].tool = { phase: "result", name: "shell", callId: "x" };
  assert.deepEqual([...readerMap(turns).calls], [["x", [0,3]], ["y", [1]]]);
});

test("bookmark reconstructs the source, row and expansion without storing transcript text", () => {
  const key = position({ ...turn(7), record: { index: 7, expansion: 3, rowId: 56 } });
  assert.equal(positionUrl("s&1", "foo#2", key), "/collection/session?sourceId=s%261&sessionId=foo%232&record=7&expansion=3&row=56");
  assert.deepEqual(parseNotes(JSON.stringify({ [key]: "review", invalid: "x", "5/0/": 123 })), { [key]: "review" });
  assert.equal(positionUrl("s", "x", "1/2/3&foo"), null);
});

test("changed previews at identical coordinates fail bookmark verification", () => {
  const original = { ...turn(27), preview: "sensitive text" };
  const key = evidenceKey(original);
  assert.notEqual(key, evidenceKey({ ...original, preview: "new text" }));
  assert.equal(new URL(positionUrl("s", "x", key)!, "http://localhost").searchParams.get("readerCheck"), key);
  assert.deepEqual(parseNotes(JSON.stringify({ [key]: "ok" })), { [key]: "ok" });
  assert.ok(!key.includes("sensitive"));
});

test("tool previews identify commands, JSON, patches and truncated output", () => {
  const tool = { phase: "call" as const, name: "exec_command" };
  assert.deepEqual(toolView('{"cmd":"pwd","cwd":"x"}', tool), { kind: "Command", body: "pwd" });
  assert.equal(toolView('{"a":1}', undefined).kind, "JSON");
  assert.equal(toolView("--- old\n+++ new\n-a\n+b", undefined).kind, "Diff");
  assert.deepEqual(toolView('{"cut":', undefined), { kind: "Output", body: '{"cut":' });
});
