import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { collectSourceFiles } from "../lib/live/scan";

test("native Hermes discovery keeps every named profile and excludes runtime fixture ledgers", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hermes-discovery-"));
  const root = path.join(dir, ".hermes");
  const names = ["state.db", "profiles/local/state.db", "profiles/cache/state.db", "cache/state.db", "node/lib/node_modules/mock/state.db", "sandboxes/project/state.db"];
  for (const name of names) { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "ledger fixture"); }
  try {
    const result = collectSourceFiles({ id: "hermes", label: "Hermes", roots: [root], format: "hermes-sqlite" });
    assert.deepEqual(result.files.map(file => path.relative(root, file.file)).sort(), ["profiles/cache/state.db", "profiles/local/state.db", "state.db"]);
    assert.deepEqual(result.scanWarnings, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("explicit Hermes import roots retain nested ledgers without collecting dependency fixtures", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hermes-import-"));
  for (const name of ["migrated/team/state.db", "node_modules/mock/state.db", ".venv/library/state.db"]) { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "ledger fixture"); }
  try {
    const result = collectSourceFiles({ id: "imported", label: "Imported Hermes", roots: [root], format: "hermes-sqlite" });
    assert.deepEqual(result.files.map(file => path.relative(root, file.file)), ["migrated/team/state.db"]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("native Hermes discovery refuses symlink ledgers outside its trusted inventory", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hermes-discovery-link-"));
  const root = path.join(dir, ".hermes");
  fs.mkdirSync(root);
  const outside = path.join(dir, "outside.db");
  fs.writeFileSync(outside, "outside ledger");
  fs.symlinkSync(outside, path.join(root, "state.db"));
  try {
    const result = collectSourceFiles({ id: "hermes", label: "Hermes", roots: [root], format: "hermes-sqlite" });
    assert.deepEqual(result.files, []);
    assert.deepEqual(result.scanWarnings, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
