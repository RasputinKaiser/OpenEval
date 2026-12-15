import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { retainedDB } from "../lib/atlas/retained-index";
import { appendLog } from "../lib/atlas/tails";
import { unpack } from "../lib/atlas/depth";
import { fileJournal } from "../lib/collection/file-journal";
import type { LiveSession } from "../lib/live/types";
import { readItems, writeItems } from "../components/library-items";
const line = (text: string) =>
  JSON.stringify({
    type: "user",
    timestamp: "2026-04-01T10:00:00Z",
    message: { role: "user", content: text },
  }) + "\n";
test("cursor commits only full records and leaves the old capture readable after rewrite", () => {
  const root = mkdtempSync(path.join(tmpdir(), "oe-tail-")),
    file = path.join(root, "sample.jsonl");
  const db = retainedDB(path.join(root, "test.db"));
  try {
    const first = line("initial note");
    writeFileSync(file, first + line("second note").slice(0, -1));
    const run = () => appendLog(db, file, "claude-code", "sample", 100000);
    assert.equal(run().offset, Buffer.byteLength(first));
    assert.equal(run().parsed, 0);
    appendFileSync(file, "\n");
    const b = run();
    assert.equal(b.reused, true);
    assert.equal(b.parsed, Buffer.byteLength(line("second note")));
    const old = db.prepare("select rev from tails").pluck().get() as string;
    assert.equal(
      db.prepare("select n from coverage where rev=?").pluck().get(old),
      2,
    );
    assert.equal(run().parsed, 0);
    writeFileSync(
      file,
      line("changed note") + line("second note") + line("third note"),
    );
    assert.equal(run().reused, false);
    assert.notEqual(db.prepare("select rev from tails").pluck().get(), old);
    const bytes = db
      .prepare("select body from chunks where rev=? and seq=0")
      .pluck()
      .get(old) as Buffer;
    assert.equal(unpack(bytes, old + "/0")[0].text, "initial note");
  } finally {
    db.close();
    rmSync(root, { recursive: true });
  }
});
test("unchanged files survive other file updates, same tuple rewrites force a parse", () => {
  const key = crypto.randomUUID(),
    ids = new Map([
      ["one", "8:10:0:1:3"],
      ["two", "8:10:0:2:4"],
    ]);
  const stats = { fileHits: 0, fileReads: 0, fileWrites: 0 };
  const journal = () => fileJournal(key, ids, stats);
  const a = journal();
  for (const file of ids.keys())
    a.resolve(
      file,
      "root",
      false,
      () => ({ sessionId: file, lastEventAt: 100 }) as LiveSession,
    );
  a.flush();
  ids.set("two", "8:10:0:2:5");
  const b = journal();
  assert.equal(
    b.resolve("one", "root", false, () => assert.fail())?.sessionId,
    "one",
  );
  b.resolve("two", "root", false, (force) => {
    assert.equal(force, true);
    return null;
  });
  b.flush();
  assert.equal(stats.fileHits, 1);
  assert.equal(stats.fileReads, 3);
  assert.equal(
    journal().resolve("two", "root", false, () => null),
    null,
  );
});
test("existing notebook accepts saved searches and retained evidence but refuses external links", () => {
  let raw = "";
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
    w = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => raw,
      setItem: (_: string, v: string) => {
        raw = v;
      },
    },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: new EventTarget(),
  });
  try {
    const item = {
      href: "/passages#corpus=archive&q=river",
      at: 1,
      title: "River",
      note: "",
      folder: "Tests",
    };
    writeItems([
      item,
      { ...item, href: "/passages/read#rev=archive%3Ata_abc&turn=35" },
    ]);
    assert.equal(readItems().length, 2);
    assert.throws(() => writeItems([{ ...item, href: "//example.com" }]));
  } finally {
    for (const [k, d] of [
      ["window", w],
      ["localStorage", prev],
    ] as const)
      if (d) Object.defineProperty(globalThis, k, d);
      else Reflect.deleteProperty(globalThis, k);
  }
});

test("multi-block append checkpoints hash only completed records and advance without replay", () => {
  const root = mkdtempSync(path.join(tmpdir(), "oe-multiblock-")),
    file = path.join(root, "events.jsonl");
  const db = retainedDB(path.join(root, "test.db"));
  try {
    const first = line("α".repeat(600000)),
      second = line("third");
    writeFileSync(file, first + second.slice(0, -1));
    const indexed = appendLog(
      db,
      file,
      "claude-code",
      "example",
      2 * 1024 ** 2,
    );
    assert.equal(indexed.parsed, Buffer.byteLength(first));
    appendFileSync(file, "\n");
    const next = appendLog(db, file, "claude-code", "example", 2 * 1024 ** 2);
    assert.equal(next.reused, true);
    assert.equal(next.parsed, Buffer.byteLength(second));
    assert.equal(db.prepare("select count(*) from origins").pluck().get(), 1);
  } finally {
    db.close();
    rmSync(root, { recursive: true });
  }
});
