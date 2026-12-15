import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { reconstruction, delta, excerpt } from "../lib/atlas/revisions";
import { localEdges, splitName } from "../lib/atlas/source-index";
import { validSource } from "../lib/atlas/project-files";

test(
  "historical snapshots read exact local objects without touching dirty files",
  { skip: !fs.existsSync("/usr/bin/git") },
  () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "openeval-git-test-")),
    );
    let date = "2026-08-01T17:00:00Z";
    const git = (args: string[], input = "") =>
      execFileSync("/usr/bin/git", args, {
        cwd: root,
        encoding: "utf8",
        input,
        env: {
          NODE_ENV: "test",
          PATH: "/usr/bin:/bin",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_AUTHOR_NAME: "Ralto",
          GIT_COMMITTER_NAME: "Ralto",
          GIT_AUTHOR_EMAIL: "test@localhost",
          GIT_COMMITTER_EMAIL: "test@localhost",
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date,
        },
      }).trim();
    git(["init", "-q"]);
    function commit(content: string, parent?: string) {
      const blob = git(["hash-object", "-w", "--stdin"], content);
      const tree = git(
        ["mktree"],
        "100644 blob " +
          blob +
          "\tflow.ts\n120000 blob " +
          blob +
          "\tlink.ts\n100644 blob " +
          blob +
          "\tsecret.ts\n",
      );
      return git([
        "commit-tree",
        tree,
        ...(parent ? ["-p", parent] : []),
        "-m",
        "fixture",
      ]);
    }
    const first = commit("export function waterfall(){return 1;}\n");
    date = "2026-09-01T00:00:00Z";
    const second = commit("export function waterfall(){return 2;}\n", first);
    git(["update-ref", "HEAD", second]);
    const file = path.join(root, "flow.ts");
    fs.writeFileSync(file, "dirty in progress");
    const early = reconstruction(root, {
      asOf: "2026-08-31",
      fileRef: "flow.ts",
    });
    assert.equal(early.commit?.sha, first);
    assert.equal(
      reconstruction(root, { nextFrom: first, fileRef: "flow.ts" }).commit?.sha,
      second,
    );
    assert(
      reconstruction(root, { nextFrom: second, fileRef: "flow.ts" }).error,
    );
    assert(
      reconstruction(root, { nextFrom: "a".repeat(40), fileRef: "flow.ts" })
        .error,
    );
    assert.equal(
      reconstruction(root, { instant: Date.parse("2026-08-01T16:59:59Z") })
        .commit,
      undefined,
    );
    assert.equal(
      reconstruction(root, { instant: Date.parse("2026-08-01T17:00:00Z") })
        .commit?.sha,
      first,
    );
    assert.equal(
      reconstruction(root, { instant: Date.parse("2026-09-01T00:00:00Z") })
        .commit?.sha,
      second,
    );
    assert.deepEqual(early.items, ["flow.ts"]);
    assert.equal(
      early.preview?.lines[0],
      "export function waterfall(){return 1;}",
    );
    assert.equal(early.changes?.length, 1);
    assert(reconstruction(root, { asOf: "2026-08-31", rev: second }).error);
    assert(reconstruction(root, { asOf: "2026-06-01" }).error);
    assert.equal(
      reconstruction(root, { fileRef: "../flow.ts" }).preview,
      undefined,
    );
    const latest = reconstruction(root, { fileRef: "flow.ts" });
    assert.equal(latest.prior?.sha, first);
    assert.equal(latest.difference?.lines[0].a, 1);
    assert.equal(latest.difference?.lines[1].b, 1);
    assert.equal(fs.readFileSync(file, "utf8"), "dirty in progress");
    assert.equal(git(["rev-parse", "HEAD"]), second);
  },
);
test("source symbols, sensitive lines and line alignment", () => {
  const lines = [
    "export function openStream(){",
    "const password = 'not-visible'",
    "}",
  ];
  const p = excerpt(lines, 0, "openStream");
  assert.equal(p.line, 1);
  assert.equal(p.lines[1], "[redacted]");
  assert.equal(validSource("keys/secret.ts"), false);
  assert.equal(validSource(".env.ts"), false);
  assert.deepEqual(delta(["a"], ["a"]).lines, []);
  assert.deepEqual(delta(["a", "b"], ["a", "insert", "b"]).lines[1], {
    b: 2,
    text: "insert",
  });
  assert.equal(splitName("make_MapleDraft"), "make maple draft");
});
test("module links require resolved project files, deduplicate imports and support Godot paths", () => {
  const files = new Set(["src/a.ts", "src/b.ts", "game/sim.gd"]);
  assert.deepEqual(
    localEdges(
      "src/a.ts",
      'import {b} from "./b";\nimport "@/src/b";\nrequire("external")',
      files,
    ),
    ["src/b.ts"],
  );
  assert.deepEqual(
    localEdges(
      "game/main.gd",
      'const Sim = preload("res://game/sim.gd")',
      files,
    ),
    ["game/sim.gd"],
  );
});
