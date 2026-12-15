import test from "node:test";
import assert from "node:assert/strict";
import type { LiveTranscriptTurn as Turn } from "../lib/live";
import { eventTime, pairing, readerContext } from "../components/turn-forensics";

function tool(phase: "call" | "result", at?: number, id = "a"): Turn {
  return { type: "tool", severity: "info", role: "tool", label: "", preview: "", at,
    tool: { phase, callId: id, name: "shell" } };
}

test("same ID alone cannot establish a pair across duplicates or context boundaries", () => {
  const call = tool("call", 0), result = tool("result", 20);
  assert.equal(pairing([call, result], 1, [0, 1]).elapsed, "20 ms between timestamps");
  assert.equal(pairing([call, call, result], 2, [0, 1, 2]).certain, false);
  assert.equal(pairing([call, result, result], 0, [0, 1, 2]).certain, false);
  assert.match(pairing([result, call], 1, [0, 1]).message, /precedes/);
  assert.match(pairing([{ ...call, inherited: true }, result], 1, [0, 1]).message, /inherited/);
  assert.match(pairing([call, { ...result, tool: { ...result.tool!, name: "read" } }], 0, [0, 1]).message, /names differ/);
});

test("orphaned, absent and whitespace IDs have explicit evidence limits", () => {
  assert.match(pairing([tool("result")], 0, [0]).message, /No call loaded/);
  assert.match(pairing([tool("call")], 0, [0]).message, /No result loaded/);
  assert.match(pairing([tool("result", 0, "  ")], 0, []).message, /No call ID/);
});

test("missing, invalid or reversed time never fabricates elapsed duration", () => {
  assert.equal(eventTime({ ...tool("call", 1), timing: "missing" }), undefined);
  assert.equal(eventTime(tool("call", Infinity)), undefined);
  assert.match(pairing([tool("call"), tool("result", 99)], 0, [0, 1]).elapsed!, /unavailable/);
  assert.match(pairing([tool("call", 5), tool("result", 2)], 0, [0, 1]).elapsed!, /reversed/);
});

test("loaded context preserves source order and removes duplicate adjacent prompt links", () => {
  const prompt: Turn = { ...tool("call"), role: "user", tool: undefined };
  const turns = [prompt, tool("call"), tool("result"), tool("call"), prompt];
  assert.deepEqual(readerContext(turns, 2, [0,4]), [["Prior prompt", 0], ["Before", 1], ["After", 3], ["Next prompt", 4]]);
  assert.deepEqual(readerContext(turns, 1, [0,4]), [["Prior prompt", 0], ["After", 2], ["Next prompt", 4]]);
  assert.deepEqual(readerContext([prompt], 0, [0]), []);
});
