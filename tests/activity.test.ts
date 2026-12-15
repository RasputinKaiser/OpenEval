import test from "node:test";
import assert from "node:assert/strict";
import type { ReplayEvent } from "../lib/replay/types";
import { activityReport } from "../lib/activity/report";

function event(at: number, overrides: Partial<ReplayEvent> = {}): ReplayEvent {
  return {
    at,
    id: "evt#" + at,
    sourceId: "s&",
    sessionId: "a",
    type: "event_msg",
    generation: "g",
    sequence: at,
    kind: "meta",
    severity: "info",
    label: "",
    preview: "",
    provenance: {
      timing: "recorded",
      content: "derived-projection",
      parserVersion: 1,
    },
    ...overrides,
  };
}
function usage(at: number, total: number) {
  return event(at, {
    subtype: "token_count",
    preview: JSON.stringify({ total_tokens: total }),
  });
}
test("source-order counter changes ignore resets and duplicates, separate sessions, and preserve zero", () => {
  const r = activityReport(
    [
      [
        event(1, {
          type: "turn_context",
          preview: '{"payload":{"model":"model-A"}}',
        }),
        usage(2, 100),
        usage(3, 100),
        usage(60000, 120),
        usage(60001, 3),
        usage(60002, 5),
      ],
      [usage(100, 900)],
    ],
    "minute",
  );
  assert.equal(r.tokens, 22);
  assert.equal(r.models.get("model-A")?.tokens, 22);
  assert.deepEqual(
    r.bins.map((x) => x.tokens),
    [22, 0],
  );
  assert.equal(activityReport([[usage(0, 123)]], "day").tokens, null);
});
test("active time unions overlaps, excludes long gaps, inherited and untimed events", () => {
  const r = activityReport(
    [
      [
        event(60000),
        event(0),
        event(500000),
        event(70000, { inherited: true }),
        event(80000, { at: undefined }),
      ],
      [event(50000), event(90000)],
    ],
    "hour",
  );
  assert.equal(r.activeMs, 90000);
  assert.equal(r.intervals, 1);
  assert.equal(r.timed, 5);
  assert.equal(r.inherited, 1);
});
test("result errors use recorded timestamps, retain status provenance and exact replay target", () => {
  const r = activityReport(
    [
      [
        event(0, { kind: "errors" }),
        event(1, {
          kind: "errors",
          tool: { phase: "result", name: "tool", statusSource: "inferred" },
        }),
        event(60000, {
          kind: "errors",
          tool: { phase: "result", name: "tool", statusSource: "recorded" },
        }),
      ],
    ],
    "minute",
  );
  assert.deepEqual([r.recorded, r.inferred, r.results], [1, 1, 2]);
  const url = new URL(r.bins[0].errors[0].href, "http://localhost");
  assert.equal(url.searchParams.get("sourceId"), "s&");
  assert.equal(url.searchParams.get("event"), "evt#60000");
});
test("overlap counts distinct sessions, excludes touching spans and links typed markers", () => {
  const b = (at: number) => event(at, { sessionId: "b", id: "b" + at });
  const r = activityReport(
    [
      [
        event(0, { type: "turn_context" }),
        event(90000, { subtype: "context_compacted" }),
      ],
      [b(60000), b(120000)],
    ],
    "minute",
  );
  assert.equal(r.peak, 2);
  assert.equal(r.overlapMs, 30000);
  assert.equal(r.peakAt, 60000);
  assert.equal(r.witnesses.length, 2);
  assert.equal(r.compactions, 1);
  assert.equal(r.markers.length, 2);
  assert.equal(r.heat[3 * 24].count, 4);
  assert.equal(
    activityReport(
      [
        [event(0), event(1)],
        [b(1), b(2)],
      ],
      "day",
    ).peak,
    1,
  );
});
