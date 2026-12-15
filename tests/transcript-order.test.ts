import test from "node:test";
import assert from "node:assert/strict";
import type { LiveTranscriptTurn as Turn } from "../lib/live";
import { readerMap } from "../components/transcript-reader";
import { transcriptOrder } from "../components/transcript-order";

function event(role: Turn["role"], type = "message"): Turn {
  return { type, role, severity: "info", label: "", preview: "" };
}
function tool(phase: "call" | "result", callId = "x", name = "shell"): Turn {
  return { ...event("tool"), tool: { phase, callId, name } };
}
function project(turns: Turn[]) { return transcriptOrder(turns, readerMap(turns).calls); }

test("interleaved early results retain exact immutable source identities", () => {
  const turns = [event("user"), tool("result"), tool("result", "y"), event("assistant"), tool("call", "y"), tool("call")]
    .map((t, i) => ({ ...t, record: { index: 10 + i, expansion: i }, at: 100 - i }));
  const original = structuredClone(turns);
  const { order, moved, after } = project(turns);
  assert.deepEqual(order, [0, 3, 4, 2, 5, 1]);
  assert.deepEqual([...moved], [[1,5], [2,4]]);
  assert.equal(after.get(4), 2);
  assert.deepEqual(order.map(i => turns[i].record.index), [10,13,14,12,15,11]);
  assert.deepEqual(turns, original);
});

test("later duplicates revoke reconstruction even if hidden by a filter", () => {
  const turns = [tool("result"), tool("call")];
  assert.deepEqual(project(turns).order, [1,0]);
  turns.push(tool("result"));
  const updated = project(turns);
  assert.deepEqual(updated.order, [0,1,2]);
  assert.equal(updated.issues.size, 3);
  assert.equal(updated.moved.size, 0);
});

test("no move across prompt, inherited, branch or session boundaries", () => {
  for (const boundary of [event("user"), event("meta", "session_meta"), event("meta", "thread.started"),
    event("meta", "branch.created"), event("meta", "turn.completed"), { ...event("assistant"), inherited: true }]) {
    const view = project([tool("result"), boundary, tool("call")]);
    assert.deepEqual(view.order, [0,1,2]);
    assert.match(view.issues.get(0)!, /context boundary/);
  }
});

test("name disagreement, absent IDs and ordinary pairs stay in recorded order", () => {
  assert.deepEqual(project([tool("result"), tool("call", "x", "read")]).order, [0,1]);
  assert.deepEqual(project([tool("result", ""), tool("call", "")]).order, [0,1]);
  assert.deepEqual(project([tool("call"), event("assistant"), tool("result")]).order, [0,1,2]);
  assert.deepEqual(project([tool("result", "x", "Tool"), tool("call")]).order, [1,0]);
});
