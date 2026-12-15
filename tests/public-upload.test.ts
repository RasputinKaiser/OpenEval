import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDirectory } from "./temp-directory";

test("public upload checks include new files, respect ignored fixtures and keep private lines out of logs",
  { skip: process.platform === "win32" }, () => {
    const cwd = tempDirectory();
    const script = "scripts/public-upload-audit.sh";
    const code = readFileSync(join(__dirname, "..", script), "utf8");
    // Load the real rule so the fixture never commits the excluded identity.
    const hex = code.match(/blocked_identity=\$'([^']+)'/)![1];
    const identity = Buffer.from(hex.replaceAll("\\x", ""), "hex").toString().toUpperCase();
    assert.ok(identity.length > 2);
    mkdirSync(join(cwd, "scripts"));
    writeFileSync(join(cwd, script), code);
    const git = (...args:string[]) => execFileSync("git", args, {cwd, stdio:"pipe"});
    const run = (...args:string[]) => spawnSync("bash", [script,...args], {cwd, encoding:"utf8"});
    assert.notEqual(run("--all").status, 0, "missing checkout is a failed check");
    git("init", "-q");
    writeFileSync(join(cwd, ".gitignore"), "ignored.txt\n");
    writeFileSync(join(cwd, "ignored.txt"), identity);
    git("add", ".");
    assert.equal(run("--all").status, 0);
    const path = join(cwd, "draft with spaces.md");
    writeFileSync(path, identity + " private test line");
    assert.equal(run().status, 0);
    const rejected = run("--all");
    assert.equal(rejected.status, 1);
    assert.match(rejected.stdout, /draft with spaces\.md/);
    assert.doesNotMatch(rejected.stdout + rejected.stderr, /private test line/);
    git("add", ".");
    assert.equal(run().status, 1);
    writeFileSync(path, "Ready to review");
    assert.equal(run().status, 0);
    writeFileSync(join(cwd, "state.yaml"), "local: true");
    assert.equal(run("--all").status, 1);
  });
