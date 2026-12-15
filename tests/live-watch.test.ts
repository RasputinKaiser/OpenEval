import test from "node:test";
import assert from "node:assert/strict";
import type { LiveSessionListItem } from "../lib/live";
import { watchSessions } from "../components/live/live-watch";

const parent = { sessionId: "a", lastEventAt: 10, isError: true, hookErrors: 2 } as LiveSessionListItem;
const child = { sessionId: "b", parentSessionId: "a", isSubagent: true, lastEventAt: 20, malformedLineCount: 1 } as LiveSessionListItem;

test("alerts opt in, group matching reasons and exclude archived sessions", () => {
  const list = [parent, child, { ...child, sessionId: "c", archived: true }];
  assert.deepEqual(watchSessions(list, []).alerts, []);
  assert.deepEqual(watchSessions(list, ["tools", "malformed", "failures"]).alerts, [
    {session: child, reasons: ["malformed"]}, {session: parent, reasons: ["tools", "failures"]},
  ]);
});

test("subagents use latest recorded event and unique explicit parent links", () => {
  const older = { ...child, sessionId: "c", lastEventAt: 12 };
  const result = watchSessions([older, parent, child], []);
  assert.deepEqual(result.children, [child, older]);
  assert.equal(result.parentOf(child), parent);
  assert.equal(watchSessions([parent, parent, child], []).parentOf(child), null);
  assert.equal(watchSessions([child], []).parentOf(child), undefined);
  assert.equal(result.parentOf({...child, parentSessionId: "b"}), undefined);
});
