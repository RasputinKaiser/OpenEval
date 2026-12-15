import { sourceMentions } from "../lib/atlas/dig";
import { realpathSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, renameSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { development, matcher } from "../lib/atlas/development";
import { codeVectors } from "../lib/atlas/code-vectors";
import { encrypt } from "../lib/atlas/capture";
import { commits, blobs } from "../lib/atlas/history-index";
const dir = () => mkdtempSync(join(tmpdir(), "oe-changes-"));
test("commit evidence respects boundaries, scope, aliases and direction", () => {
  const at = 1790000000000;
  const msg = (text: string, n: number) => ({
    track: 1,
    turn: n,
    href: "turn" + n,
    at: at + n * 1000,
    role: "user",
    source: "Hemlock",
    model: "",
    tags: "",
    project: "",
    text,
  });
  const f = {
    sha: "ad391df" + "5".repeat(33),
    title: "",
    at,
    parent: "",
    files: [
      {
        file: "lib/design.ts",
        former: "lib/design.ts",
        old: "",
        oid: "",
        kind: "M",
      },
    ],
  };
  const extended = {
    ...msg("start", -1),
    sourceMentions: sourceMentions("x".repeat(6000) + " lib/design.ts:43"),
  };
  const beyond = matcher([extended])(f);
  assert.equal(beyond[0].beyond, true);
  assert.deepEqual(beyond[0].why, ["lib/design.ts"]);
  const find = matcher([
    msg("lib/design.ts", -1),
    msg("ad391df", 2),
    msg("redesign.ts", -2),
    msg("design.ts", -800000),
    msg("makeSignal", -9),
  ]);
  assert.deepEqual(
    find(f).map((x) => x.turn),
    [2, -1],
  );
  assert.deepEqual(
    find(f, f.files, ["makeSignal"], true).map((x) => x.turn),
    [-1, -9],
  );
});
test("historical reconstruction follows moves and distinguishes retired code from restored files", () => {
  const root = realpathSync(dir());
  const git = (...args: string[]) =>
    execFileSync(
      "/usr/bin/git",
      [
        "-C",
        root,
        "-c",
        "user.name=Ralto",
        "-c",
        "user.email=fixture@localhost",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { encoding: "utf8" },
    );
  git("init", "-q");
  const save = (title: string) => {
    git("add", ".");
    git("commit", "-qm", title);
  };
  const put = (file: string, text: string) =>
    writeFileSync(join(root, file), text);
  const old = "export function priorName(){ return 'é水' }\n";
  put("old.ts", old);
  put("helper.ts", "export function retired(){return 5}\n");
  put("again.ts", "export function alive(){return 8}\n");
  save("start");
  renameSync(join(root, "old.ts"), join(root, "new.ts"));
  git("rm", "again.ts");
  save("move");
  put("new.ts", old.replace("priorName", "newName"));
  put("helper.ts", "export function other(){return 44}\n");
  save("rename");
  put("again.ts", "export function alive(){return 8}\n");
  put("main.ts", "import {other} from './helper'\n");
  save("restore");
  const list = commits(root);
  assert.equal(list.length, 4);
  const id = list[3].files.find((x) => x.file === "old.ts")!.oid;
  assert.equal(blobs(root, [id]).get(id), old);
  const results = development(root, { lens: "lost" }, []).lost!;
  assert.deepEqual(
    results.items.map((x) => x.name),
    ["retired"],
  );
  const refresh = development(root, { lens: "lost" }, [
    {
      track: 1,
      turn: 2,
      role: "user",
      source: "Hemlock",
      project: "",
      model: "",
      href: "mention",
      at: list[1].at,
      text: "helper.ts",
      tags: "",
    },
  ]).lost!;
  assert.equal(refresh.items[0].links[0].href, "mention");
  assert.equal(results.items[0].links.length, 0);
  const events = development(
    root,
    { lens: "evolution", fileRef: "new.ts", symbol: "newName" },
    [],
  ).evolution!;
  assert.deepEqual(
    events.changes.map((x) => x.kind),
    ["Possible rename", "Moved", "Introduced"],
  );
  assert.equal(
    development(root, { lens: "compare" }, []).compare!.edgeChanges,
    1,
  );
  put("helper.ts", "export function retired(){return 5}\n");
  save("return");
  assert(
    !development(root, { lens: "lost" }, []).lost!.items.some(
      (x) => x.name === "retired",
    ),
  );
  assert.throws(
    () => development(root, { rev: "f".repeat(40) }, []),
    /Unknown revision/,
  );
  assert.equal(
    development(root, { lens: "replay" }, []).replay[0].sha,
    list[3].sha,
  );
});
test("encrypted section cache shares unchanged bodies and re-encodes edits", () => {
  encrypt("test", "warm");
  const file = join(dir(), "vectors");
  const encode = (texts: string[]) =>
    texts.map((x) => Buffer.alloc(300, x.length));
  const a = codeVectors(
    "hello",
    ["retiredFunction", "retiredFunction"],
    encode,
    file,
  );
  assert.equal(a.stored, 1);
  const b = codeVectors(
    "again",
    ["retiredFunction", "anotherFunction"],
    encode,
    file,
  );
  assert.equal(b.reused, 1);
  assert.equal(b.stored, 1);
  assert.equal(readFileSync(file).includes("retiredFunction"), false);
});
