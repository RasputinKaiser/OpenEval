import test from "node:test";
import assert from "node:assert/strict";
import { parseBoundedInt } from "../components/newRunValidation";
import { ArtifactFetchError, fetchArtifact } from "../components/run-detail/artifact-utils";
import { isValidModelId } from "../lib/models";
import { parseRunCount, sanitizeRunDefaults } from "../lib/run-defaults";

function seededRandom(seed: number) {
  let state = seed;
  return (limit: number) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % limit;
  };
}

test("run counts agree across the form, API parser and persisted settings under seeded variations", () => {
  const random = seededRandom(0x9262573f);
  for (let index = 0; index < 512; index++) {
    const valid = 1 + random(8);
    const digits = "0".repeat(random(10)) + valid;
    const raw = " ".repeat(random(4)) + digits + "\t".repeat(random(4));
    assert.equal(parseRunCount(raw), valid);
    assert.equal(parseBoundedInt(raw).value, valid);
    assert.equal(sanitizeRunDefaults({ defaultParallel: raw, defaultSamples: valid }).defaultParallel, valid);

    const invalid = [`+${digits}`, `-${digits}`, `${digits}.0`, `${digits}e0`, `0x${digits}`, `${digits} ${valid}`, `${digits}⁰`, String(9 + random(99))][random(8)];
    assert.equal(parseRunCount(invalid), null, invalid);
    assert.equal(parseBoundedInt(invalid).value, null, invalid);
    assert.equal(sanitizeRunDefaults({ defaultSamples: invalid }).defaultSamples, 1);
  }
  for (const raw of [undefined, null, [], [2], {}, true, 1.25, NaN, Infinity, Symbol("count"), "9".repeat(400)]) {
    assert.equal(parseRunCount(raw), null);
    assert.equal(sanitizeRunDefaults({ defaultParallel: raw }).defaultParallel, 1);
  }
});

test("model IDs retain provider and variant punctuation while rejecting raw control characters", () => {
  const random = seededRandom(0x14136cab);
  const controls = Array.from({ length: 32 }, (_, index) => String.fromCharCode(index)).concat("\x7f");
  for (let index = 0; index < 300; index++) {
    const id = `provider/model-${random(10000)}[1m]:free`;
    const control = controls[random(controls.length)];
    const at = random(id.length + 1);
    assert.equal(isValidModelId(`  ${id}  `), true);
    assert.equal(isValidModelId(id.slice(0, at) + control + id.slice(at)), false);
    assert.equal(isValidModelId(control + id), false);
    assert.equal(isValidModelId(id + control), false);
  }
  assert.equal(isValidModelId("x".repeat(200)), true);
  assert.equal(isValidModelId("x".repeat(201)), false);
  assert.equal(isValidModelId({ id: "valid/id" }), false);
});

test("artifact previews reject malformed receipts and preserve response status under seeded variations", async (t) => {
  const random = seededRandom(0x2af7d819);
  const path = "report/summary + evidence.html";
  const receipt = { path, content: "", bytes: 0, sha256: "a".repeat(64), modifiedAtMs: 1796900000000 };
  let response: Response;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(new URL(url, "http://localhost").searchParams.get("path"), path);
    return response;
  });
  for (let i = 0; i < 160; i++) {
    const bad = [
      { path: `other-${random(5000)}.html` },
      { content: [random(5000)] },
      { bytes: -1 - random(5000) },
      { bytes: random(5000) + 0.25 },
      { sha256: "g".repeat(64) },
      { sha256: "a".repeat(random(64)) },
      { modifiedAtMs: String(random(5000)) },
    ][i % 7];
    response = Response.json({ ...receipt, ...bad });
    await assert.rejects(fetchArtifact("run-1", "case-1", path), /invalid artifact receipt/);
  }
  for (const status of [404, 429, 503]) {
    response = new Response(null, { status });
    await assert.rejects(fetchArtifact("run-1", "case-1", path), (error) => error instanceof ArtifactFetchError && error.status === status);
  }
  response = Response.json(receipt);
  assert.deepEqual(await fetchArtifact("run-1", "case-1", path), receipt);
});
