import test from "node:test";
import assert from "node:assert/strict";
import {
  historyDestinations,
  originLabel,
} from "../components/history-destinations";
import { ideas } from "../lib/atlas/inventions";

test("return routes preserve the named history view and reject arbitrary origins", () => {
  for (const [href, label] of historyDestinations)
    assert.equal(originLabel(href), label);
  assert.equal(
    originLabel("/inventions#bridges?feature=water&peerId=example"),
    "Implementation lineage",
  );
  assert.equal(
    originLabel("/collection?view=library&history=model"),
    "Session library",
  );
  for (const url of [
    "https://example.test",
    "//example.test",
    "/\\example.test",
    "/api/atlas",
    "/unknown",
    "/collection/session?turn=4",
  ])
    assert.equal(originLabel(url), undefined);
});
test("the two sides of the longest gap remain reachable when the idea sample is capped", () => {
  const day = 86400000;
  const rows = Array.from({ length: 20 }, (_, i) => ({
    track: i,
    turn: i,
    at: day * (1 + i + (i >= 15 ? 80 : 0)),
    text: "terrain generation " + i,
    source: "Hemlock",
    role: "user",
    project: "demo",
    href: "turn-" + i,
    model: "",
    tags: "",
  }));
  const a = ideas(
    rows.reverse(),
    () => "demo",
    new Map([["demo", "Demo"]]),
    "",
  );
  const item = a.items.find((x) => x.name === "terrain generation")!;
  assert.equal(item.gap, 81);
  assert.equal(item.samples.length, 8);
  for (const time of [item.first, item.gapStart, item.gapEnd, item.last])
    assert(item.samples.some((x) => x.at === time));
});

import { retainedTurn } from "../lib/atlas/retained-turn";
import { openMining } from "../lib/mining/store";
import { encrypt } from "../lib/atlas/capture";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
test("a stale transcript link only recovers the exact encrypted historical turn", () => {
  const file = join(mkdtempSync(join(tmpdir(), "oe-evidence-")), "cache");
  const db = openMining(file, true);
  db.prepare("INSERT INTO tracks VALUES(1,'codex','A','old',12,2,0)").run();
  db.prepare("INSERT INTO atlas_turns VALUES(1,7,'user','',?,NULL)").run(
    encrypt("hello", "1/7"),
  );
  db.close();
  assert.equal(retainedTurn("codex", "A", "old", 7, file)?.text, "hello");
  assert.equal(retainedTurn("codex", "A", "changed", 7, file), undefined);
  assert.equal(retainedTurn("codex", "B", "old", 7, file), undefined);
  assert.equal(retainedTurn("other", "A", "old", 7, file), undefined);
  assert.equal(retainedTurn("codex", "A", "old", 8, file), undefined);
});
