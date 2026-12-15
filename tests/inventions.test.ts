import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { encrypt } from "../lib/atlas/capture";
import { historyStore } from "../lib/atlas/git-store";
import { ideas, reconstruct } from "../lib/atlas/inventions";
import { typeGraph } from "../lib/atlas/type-graph";
import type { Frame } from "../lib/atlas/history-index";
const frame = (sha: string): Frame => ({
  sha,
  at: 12345,
  title: "confidential source title",
  parent: "",
  files: [],
});
test("Git history cache reopens, appends only new first-parent commits, handles divergent heads and hides source metadata", () => {
  encrypt("seed", "test");
  const file = join(mkdtempSync(join(tmpdir(), "oe-cache-")), "db");
  const sizes: number[] = [];
  const read = (chain: string[]) =>
    historyStore(
      "project",
      chain,
      (n) => {
        sizes.push(n);
        return chain.slice(0, n).map(frame);
      },
      file,
    ).map((f) => f.sha);
  assert.deepEqual(read(["b", "a"]), ["b", "a"]);
  assert.deepEqual(read(["b", "a"]), ["b", "a"]);
  assert.deepEqual(read(["d", "c", "b", "a"]), ["d", "c", "b", "a"]);
  assert.deepEqual(read(["z", "a"]), ["z", "a"]);
  assert.deepEqual(sizes, [2, 2, 2]);
  assert.equal(readFileSync(file).includes("confidential source title"), false);
});
const turn = (track: number, at: number, text: string) => ({
  track,
  turn: 1,
  at,
  role: "user",
  source: "Hemlock",
  text,
  href: "t" + track,
  model: "",
  project: "",
  tags: "",
});
test("inventions connect distinct days and project groups with direct evidence", () => {
  const input = [
    turn(1, 100, "add terrain generation"),
    turn(2, 864000100, "improve terrain generation"),
    { ...turn(3, 999999999, "terrain generation"), role: "assistant" },
  ];
  const found = ideas(
    input,
    String,
    new Map([
      ["1", "First"],
      ["2", "Second"],
      ["3", "Third"],
    ]),
    "",
  );
  const item = found.items.find((x) => x.name === "terrain generation")!;
  assert.equal(item.gap, 10);
  assert.equal(item.projects.length, 2);
  assert.equal(item.samples[1].href, "t2");
  assert.equal(
    ideas([input[0], input[0]], String, new Map([["1", "First"]]), "").total,
    0,
  );
});
test("feature fallback connects unique paths named in a matching turn and excludes unrelated files", () => {
  const f = frame("id");
  f.files = ["core/stream.ts", "core/other.ts"].map((file) => ({
    file,
    former: file,
    kind: "M",
    old: "",
    oid: "",
  }));
  const story = reconstruct(
    "",
    [f],
    [turn(1, 12345, "add terrain generation in core/stream.ts")],
    { feature: "terrain generation" },
  );
  assert.equal(story.viaCitation, true);
  assert.equal(story.events[0].file, "core/stream.ts");
  assert.equal(
    story.paths.find((x) => x.file === "core/other.ts")?.direct,
    false,
  );
});
test("static graph joins namespace-qualified C#, splits partial types and resolves scene paths", () => {
  const source = new Map([
    ["a.cs", "namespace N; public partial class Water {}"],
    ["b.cs", "namespace N; public partial class Water {}"],
    ["c.cs", "namespace Q; public class Water {}"],
    ["d.cs", "using N; class Model { Water pool; }"],
    ["e.cs", "using N; using Q; class Ambiguous { Water pool; }"],
    ["f.cs", "using N; class Empty { /* Water */ }"],
    ["scene.tscn", '[ext_resource path="res://a.cs"]'],
  ]);
  const g = typeGraph(source, "", "a.cs");
  assert.equal(g.ambiguous, 1);
  assert.deepEqual(g.links.map((x) => x.kind).sort(), [
    "Partial class",
    "Resource",
    "Type reference",
  ]);
  assert.equal(g.links.find((x) => x.kind === "Type reference")?.from, "d.cs");
});
test("file-specific reconstruction excludes topic and companion matches", () => {
  const f = frame("test");
  f.files = ["water/solver.ts", "tools/companion.ts"].map((file) => ({
    file,
    former: file,
    kind: "M",
    old: "",
    oid: "",
  }));
  const story = reconstruct(
    "",
    [f],
    [
      turn(1, 1, "water design"),
      turn(2, 2, "tools/companion.ts"),
      turn(3, 3, "water/solver.ts"),
    ],
    { fileRef: "water/solver.ts", feature: "water" },
  );
  assert.deepEqual(
    story.quotes.map((x) => x.href),
    ["t3"],
  );
});
