import test from "node:test";
import assert from "node:assert/strict";
import { RefreshWindow } from "../lib/collection/refresh-window";
import {
  transcriptLink,
  readerLink,
  recent,
  library,
  writeLibrary,
} from "../components/reading-library";
import { ideaNeighbors } from "../lib/atlas/inventions";
test("refresh subscribers share one job while saved evidence remains marked stale", async () => {
  const cache = new RefreshWindow<number>(30000);
  let finish!: (value: number) => void;
  let calls = 0;
  const refresh = () => {
    calls++;
    return new Promise<number>((r) => {
      finish = r;
    });
  };
  const saved = () => 2;
  const a = await cache.get("all", refresh, saved);
  const b = await cache.get("all", refresh, saved, true);
  assert.deepEqual(a, { value: 2, refreshing: true, failed: false });
  assert.deepEqual(b, a);
  assert.equal(calls, 1);
  const current = cache.get("all", refresh, () => undefined);
  finish(3);
  assert.equal((await current).value, 3);
  assert.deepEqual(await cache.get("all", refresh, saved), {
    value: 3,
    refreshing: false,
    failed: false,
  });
  assert.equal(
    (
      await cache.get(
        "other",
        async () => 9,
        () => undefined,
      )
    ).value,
    9,
  );
});
test("background failures preserve the prior result and permit an explicit retry", async () => {
  const cache = new RefreshWindow<number>(30000);
  await cache.get(
    "a",
    async () => 1,
    () => undefined,
  );
  await cache.get(
    "a",
    async () => {
      throw Error("unavailable");
    },
    () => undefined,
    true,
  );
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(
    await cache.get(
      "a",
      async () => 3,
      () => undefined,
    ),
    { value: 1, refreshing: false, failed: true },
  );
  await cache.get(
    "a",
    async () => 4,
    () => undefined,
    true,
  );
  await new Promise((r) => setImmediate(r));
  assert.equal(
    (
      await cache.get(
        "a",
        async () => 0,
        () => undefined,
      )
    ).value,
    4,
  );
});
test("investigation accepts only internal session links and preserves revision coordinates", () => {
  for (const r of [
    "https://example.com",
    "//example.com",
    "/api/collection",
    "/collection/session?sourceId=foo",
  ])
    assert.equal(transcriptLink(r), undefined);
  const link = readerLink("hermes", "a & b", "", 101, "hermes:abc");
  assert.equal(transcriptLink(link + "&desk=1&find=private"), link);
  assert(link.includes("turn=101"));
  assert(readerLink("codex", "a", "", 101, "rev").includes("seek=101"));
});
test("reading position updates preserve annotations and partition identical session names by harness", () => {
  const local = new Map();
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const win = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (k: string) => local.get(k),
        setItem: (k: string, v: string) => local.set(k, v),
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, "window", {
      value: new EventTarget(),
      configurable: true,
    });
    const visit = (source: string, turn: number) =>
      recent(
        source,
        "same",
        readerLink(source, "same", "", turn, "hash"),
        turn,
      );
    visit("codex", 1);
    writeLibrary([
      {
        ...library()[0],
        title: "Primer",
        folder: "Design",
        note: "read more",
        pinned: true,
      },
    ]);
    visit("other", 1);
    visit("codex", 3);
    const rows = library();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].turn, 3);
    assert.equal(rows[0].note, "read more");
    assert(rows[0].pinned);
  } finally {
    for (const [k, d] of [
      ["localStorage", old],
      ["window", win],
    ] as const)
      if (d) Object.defineProperty(globalThis, k, d);
      else Reflect.deleteProperty(globalThis, k);
  }
});
test("semantic suggestions keep exact matches separate and deduplicate chats", () => {
  const row = (track: number, text: string) => ({
    track,
    text,
    source: "test",
    model: "",
    project: "",
    role: "user",
    tags: "",
    turn: 1,
    href: "/turn/" + track,
    at: 123,
  });
  const result = ideaNeighbors(
    [
      row(1, "terrain generation example"),
      row(2, "Build a height field"),
      row(2, "Simulate river basins"),
    ],
    "terrain generation",
    () => "p",
    new Map([["p", "Project"]]),
    undefined,
    () => ({
      vectors: [Buffer.from([1]), Buffer.from([1]), Buffer.from([1])],
      reused: 0,
      stored: 0,
    }),
  );
  assert.equal(result.compared, 2);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].hit.href, "/turn/2");
});

import { researchUrl, parseResearch } from "../components/research-routes";
test("Research links round-trip checkout, Unicode query, exact file and source line", () => {
  const p = {
    lens: "git",
    group: "Kin & Timber",
    repoId: "a",
    fileRef: "résumé#1.ts",
    feature: "A+B?",
    line: 300,
    rev: "1234",
  };
  const link = researchUrl(p, "lab");
  assert.deepEqual(
    parseResearch(link.slice(link.indexOf("#")), { git: true }, "git"),
    p,
  );
  assert.deepEqual(
    parseResearch(
      "#constructor?line=-2&instant=NaN&unknown=a",
      { git: true },
      "git",
    ),
    { lens: "git" },
  );
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MessageBody from "../components/MessageBody";
test("formatted turns keep raw HTML inert and label unfinished code previews", () => {
  const text =
    "# Attempts\n| X | Y |\n| --- | --- |\n| A | B |\n**result**\n<img src='x'>\n```diff\n+changed";
  const markup = renderToStaticMarkup(createElement(MessageBody, { text }));
  for (const part of [
    "<table>",
    "<strong>result</strong>",
    "&lt;img",
    'data-diff="+"',
    "continued beyond preview",
    "Plain text",
  ])
    assert.ok(markup.includes(part), part);
  assert.ok(!markup.includes("<img"));
});
