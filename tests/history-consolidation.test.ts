import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { archiveRevision, revision } from "../lib/collection/source-revision";
import { RefreshWindow } from "../lib/collection/refresh-window";
import {
  retainedLocation,
  transcriptHref,
  sessionEvidenceHref,
} from "../lib/transcript-location";
import { countTurns, initialCounts } from "../components/transcript-page";
import type { LiveTranscriptTurn } from "../lib/live";

test("Hemlock registry edits and restored pruned files invalidate source views independently of log bytes", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oe-revision-"));
  try {
    const folder = path.join(root, "Hemlock", "threads", "conversations");
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, "a.jsonl");
    const changes = { epoch: "a", rows: [{ file, token: "1" }] };
    const digest = () => archiveRevision(changes, [root + path.sep], new Map());
    const missing = digest();
    fs.writeFileSync(file, "abc");
    assert.notEqual(missing, digest());
    const before = revision(file, false);
    fs.writeFileSync(path.join(folder, "..", "registry.json"), "{}");
    assert.notEqual(revision(file, false).identity, before.identity);
    const files = new Map([[file, before]]);
    const live = archiveRevision(changes, [root + path.sep], files);
    const archived = digest();
    changes.rows[0].token = "2";
    assert.equal(archiveRevision(changes, [root + path.sep], files), live);
    assert.notEqual(digest(), archived);
  } finally {
    fs.rmSync(root, { recursive: true });
  }
});

test("landing readers decrypt once during a shared job while a fresh-only subscriber waits", async () => {
  const cache = new RefreshWindow<number>(30000);
  let finish!: (n: number) => void,
    reads = 0;
  const job = () =>
    new Promise<number>((r) => {
      finish = r;
    });
  const saved = () => {
    reads++;
    return 7;
  };
  for (let n = 0; n < 10; n++)
    assert.deepEqual(await cache.get("same", job, saved, false, true), {
      value: 7,
      refreshing: true,
      failed: false,
    });
  assert.equal(reads, 1);
  const pending = cache.get("same", job, () => undefined);
  finish(8);
  assert.equal((await pending).value, 8);
  assert.equal((await cache.get("same", job, saved, false, true)).value, 8);
  assert.equal(reads, 1);
});

test("indexed evidence preserves ledger, file, archive and growing-log coordinates", () => {
  for (const revision of ["hermes:abc", "opencode:def", "file:ghi"]) {
    const url = new URL(
      sessionEvidenceHref({ source: "a&b", session: "id/2", revision }, 31),
      "https://local.invalid",
    );
    const ledger = !revision.startsWith("file:");
    assert.equal(url.searchParams.get(ledger ? "turn" : "seek"), "31");
    assert.equal(
      url.searchParams.get(ledger ? "hermesRevision" : "revision"),
      revision,
    );
    assert.equal(url.searchParams.get("sourceId"), "a&b");
  }
  for (const rev of [
    "archive:ta_" + "a".repeat(40),
    "tail:eb26bff3-1409-4e36-827b-1551527e6cdb",
  ]) {
    const location = { rev, turn: 999, offset: 24000 };
    const href = transcriptHref({ kind: "retained", ...location });
    assert.deepEqual(
      retainedLocation.parse(
        Object.fromEntries(new URLSearchParams(href.split("#")[1])),
      ),
      location,
    );
    assert.equal(
      retainedLocation.safeParse({ ...location, turn: 0 }).success,
      false,
    );
  }
  assert.equal(
    retainedLocation.safeParse({ rev: "live", turn: 3 }).success,
    false,
  );
});

test("turn counts include overlapping error and chat filters without double-counting tools", () => {
  const turns = [
    { role: "tool", severity: "error" },
    { role: "assistant", severity: "error" },
    { role: "user", severity: "info" },
  ] as LiveTranscriptTurn[];
  assert.deepEqual(countTurns(turns), { all: 3, chat: 2, tools: 2, errors: 2 });
  assert.deepEqual(initialCounts(turns, 99, { tools: 5, chat: NaN }), {
    all: 99,
    chat: 2,
    tools: 5,
    errors: 2,
  });
});
