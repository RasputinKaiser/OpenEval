import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { benchmarkPack, extractPack, packFile, verifyPack } from "../lib/seekable-pack";

function fixture(t: TestContext, bytes: Buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oepack-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, "source");
  const packed = path.join(dir, "packed");
  const dest = path.join(dir, "dest");
  fs.writeFileSync(source, bytes);
  const report = packFile(source, packed);
  return { source, packed, dest, report };
}

test("round trips binary data, checks an independent source, and refuses overwrite", t => {
  const bytes = randomBytes(530000);
  const { source, packed, dest, report } = fixture(t, bytes);
  assert.equal(report.physicalSavingsBytes, null);
  assert.equal(verifyPack(packed, source).comparedSource, true);
  assert.equal(extractPack(packed, dest).blocksRead, 3);
  assert.deepEqual(fs.readFileSync(dest), bytes);
  assert.throws(() => packFile(source, packed), /EEXIST/);
  assert.throws(() => extractPack(packed, source), /EEXIST/);
  assert.deepEqual(fs.readFileSync(source), bytes);
  fs.writeFileSync(dest, Buffer.alloc(bytes.length));
  assert.throws(() => verifyPack(packed, dest), /Source checksum/);
});

test("range verifies touched blocks only, including a boundary crossing", t => {
  const bytes = randomBytes(530000);
  const { packed, dest } = fixture(t, bytes);
  const data = fs.readFileSync(packed);
  data[0] ^= 1;
  fs.writeFileSync(packed, data);
  assert.throws(() => extractPack(packed, dest), /Block checksum/);
  assert.equal(fs.existsSync(dest), false);
  assert.throws(() => extractPack(packed, dest, bytes.length, 1), /Invalid range/);
  const offset = 524280;
  const result = extractPack(packed, dest, offset, 29);
  assert.equal(result.full, false);
  assert.equal(result.blocksRead, 2);
  assert.deepEqual(fs.readFileSync(dest), bytes.subarray(offset, offset + 29));
});

test("empty files, corrupt index and truncated footer", t => {
  const { source, packed, dest } = fixture(t, Buffer.alloc(0));
  assert.equal(benchmarkPack(source).roundTripVerified, true);
  assert.equal(extractPack(packed, dest).length, 0);
  const data = fs.readFileSync(packed);
  data[0] ^= 1;
  fs.writeFileSync(packed, data);
  assert.throws(() => verifyPack(packed), /Index checksum/);
  fs.truncateSync(packed, 12);
  assert.throws(() => verifyPack(packed), /Truncated/);
});

test("benchmark uses an 8 MiB prefix and creates no files", t => {
  const { source } = fixture(t, Buffer.alloc(9 * 1024 * 1024, 42));
  const before = fs.readdirSync(path.dirname(source));
  const result = benchmarkPack(source);
  assert.equal(result.prefixBytes, 8 * 1024 * 1024);
  assert.equal(result.seekBlocks, 1);
  assert.ok(result.logicalReductionBytes > 0);
  assert.deepEqual(fs.readdirSync(path.dirname(source)), before);
});
