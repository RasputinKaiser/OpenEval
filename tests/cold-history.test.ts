import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { blockProof, verifiedPrefix } from "../lib/live/prefix-proof";
import { scanSourceSessions } from "../lib/live/scan";
import { JUDGE_PROMPT_MARKER } from "../lib/insights/signals";
import { primeArchive, primeCoordinates } from "../lib/atlas/archive-warmup";
import { rankIndex, readAheadOnce } from "../lib/atlas/rank";

test("prefix checkpoints migrate old SHA digests and verify partial and complete blocks", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oe-block-"));
  try {
    const file = path.join(dir, "data");
    const input = Buffer.alloc(8 * 1024 ** 2 + 13, 97);
    input[input.length - 1] = 10;
    fs.writeFileSync(file, input);
    const old = createHash("sha256").update(input).digest("hex");
    const migrated = verifiedPrefix(file, input.length, old)!;
    const proof = blockProof();
    for (let i = 0; i < input.length; i += 33333)
      proof.update(input.subarray(i, i + 33333));
    assert.equal(migrated.value(), proof.value());
    assert.equal(
      verifiedPrefix(file, input.length, proof.value())?.value(),
      proof.value(),
    );
    const next = Buffer.from("added\n");
    migrated.update(next);
    fs.appendFileSync(file, next);
    assert.equal(
      verifiedPrefix(
        file,
        input.length + next.length,
        migrated.value(),
      )?.value(),
      migrated.value(),
    );
    input[4194306] = 98;
    fs.writeFileSync(file, input);
    fs.appendFileSync(file, next);
    assert.equal(
      verifiedPrefix(file, input.length + next.length, migrated.value()),
      undefined,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Codex instrumentation is counted separately from unrecognized records", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oe-judge-"));
  try {
    const file = path.join(dir, "judge.jsonl");
    const line = (text: string) =>
      JSON.stringify({
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text }],
        },
      });
    fs.writeFileSync(file, line(JUDGE_PROMPT_MARKER + " here") + "\n");
    const scan = () =>
      scanSourceSessions(
        { id: "codex", format: "codex-sessions", roots: [dir], label: "Codex" },
        100,
        {
          preCollected: {
            files: fs.readdirSync(dir).map((name) => {
              const file = path.join(dir, name),
                s = fs.statSync(file);
              return { file, size: s.size, mtime: s.mtimeMs, project: "x" };
            }),
            scanWarnings: [],
          },
        },
      );
    const a = scan();
    assert.equal(a.scanCoverage.judgeFiles, 1);
    assert.equal(a.scanCoverage.partial, false);
    fs.writeFileSync(path.join(dir, "other.jsonl"), '[1,2,3]\n');
    const b = scan();
    assert.equal(b.scanCoverage.judgeFiles, 1);
    assert.equal(b.scanCoverage.partial, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("broad search admits only complete scoped revisions, leaving gaps for the checked join", () => {
  const db = new Database(":memory:");
  try {
    db.exec("CREATE TABLE passage_scope(rev TEXT, seq INTEGER, coords BLOB)");
    const add = db.prepare("INSERT INTO passage_scope VALUES(?,?,?)");
    const one = Buffer.alloc(13, 1), two = Buffer.alloc(13, 2);
    for (const rev of ["complete", "excluded", "gap", "short", "incomplete", "extra"]) {
      add.run(rev, 0, one);
      if (rev !== "incomplete")
        add.run(rev, rev === "gap" ? 2 : 1, rev === "short" ? two.subarray(1) : two);
    }
    add.run("extra", 2, one);
    const keys = new Map(["gap", "complete", "short", "incomplete", "extra"].map((k, i) => [k, i]));
    const coverage = new Map([...keys.keys(), "excluded"].map(k => [k, { n: 2 }]));
    const index = rankIndex();
    primeCoordinates(db, index, keys, coverage);
    assert.deepEqual([...index.scopes.keys()], ["complete"]);
    assert.deepEqual(index.scopes.get("complete"), [one, two]);
    index.clear();
    primeCoordinates(db, index, new Map([["complete", 1]]), coverage);
    assert.equal(index.scopes.size, 0, "a narrow request does not scan the full coordinate table");
  } finally {
    db.close();
  }
});

test("an overview read hint is optional, closes its handle and runs once per reader", () => {
  const file = path.resolve("package.json");
  const opened: number[] = [];
  let inode: number | undefined;
  const prepare = readAheadOnce(fd => {
    opened.push(fd);
    inode = fs.fstatSync(fd).ino;
  });
  prepare("");
  prepare(":memory:");
  assert.equal(opened.length, 0);
  prepare(file);
  prepare(file);
  assert.equal(opened.length, 1);
  assert.equal(inode, fs.statSync(file).ino);
  assert.throws(() => fs.fstatSync(opened[0]), { code: "EBADF" });
  let attempts = 0;
  const unavailable = readAheadOnce(() => { attempts++; throw Error("unsupported"); });
  unavailable(file);
  unavailable(file);
  assert.equal(attempts, 1);
});

test("only a cold broad rank scan can request one disk read hint", () => {
  const file = path.resolve("package.json");
  const identity = fs.statSync(file).ino;
  const opened: number[] = [];
  let handle = -1;
  const index = rankIndex((fd) => {
    handle = fd;
    opened.push(fs.fstatSync(fd).ino);
    throw Error("optional accelerator unavailable");
  });
  index.prefetch(":memory:", 900, 900);
  index.prefetch(file, 20, 20);
  index.prefetch(file, 400, 1000);
  index.resize(0);
  index.prefetch(file, 900, 1000);
  assert.equal(opened.length, 0);
  index.resize(1024);
  index.prefetch(file, 900, 1000);
  index.clear();
  index.prefetch(file, 900, 1000);
  assert.deepEqual(opened, [identity]);
  assert.throws(() => fs.fstatSync(handle), { code: "EBADF" });
  const warmed = rankIndex(() => opened.push(-1));
  warmed.retain("existing", [Buffer.from("block")]);
  warmed.prefetch(file, 900, 1000);
  assert.deepEqual(opened, [identity]);
});

test("archive warmup preserves sequence order and refreshes both coordinate and vector caches", () => {
  const db = new Database(":memory:");
  try {
    db.exec(
      "CREATE TABLE word_blocks(rev TEXT,seq INTEGER,vectors BLOB); INSERT INTO word_blocks VALUES('x',2,x'02'),('x',1,x'01')",
    );
    const idx = rankIndex(),
      stmt = db
        .prepare("SELECT vectors FROM word_blocks WHERE rev=? ORDER BY seq")
        .pluck();
    primeArchive(db, idx);
    assert.equal(idx.size(), 1);
    assert.deepEqual(idx.read(stmt, "x"), Buffer.from([1, 2]));
    assert.equal(idx.coordinates(stmt, "x")?.length, 2);
    db.exec("DELETE FROM word_blocks WHERE seq=1");
    idx.clear();
    assert.equal(idx.coordinates(stmt, "x")?.length, 1);
    assert.deepEqual(idx.read(stmt, "x"), Buffer.from([2]));
  } finally {
    db.close();
  }
});
