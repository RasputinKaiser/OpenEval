import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import Database from "better-sqlite3";
import {
  ArchiveError,
  INPUT_SCHEMA,
  PROVIDERS,
  createTranscriptArchive as nativeArchive,
  type ArchiveInputFile,
  type ProviderId,
} from "../lib/transcript-archive";

// Exercise all catalog, integrity, mutation and export assertions on Linux.
// The fixture adapter never ships in the importer. Native capture is also
// exercised without injection on the macOS runner.
function createTranscriptArchive(options: Parameters<typeof nativeArchive>[0]) {
  return nativeArchive({
    ...(process.platform === "darwin" ? {} : { cloneFile: fs.copyFile }),
    ...options,
  });
}

type Fixture = { base: string; home: string; archive: string };
async function fixture(): Promise<Fixture> {
  const tempBase = await fs.realpath(os.tmpdir());
  const base = await fs.mkdtemp(path.join(tempBase, "openeval-archive-fixture-"));
  const home = path.join(base, "home");
  const archive = path.join(base, "archive", "v1");
  await fs.mkdir(home, { recursive: true });
  return { base, home, archive };
}
function providerRoot(home: string, provider: ProviderId): string {
  return path.resolve(home, ...PROVIDERS[provider].root.split("/"));
}
function manifest(provider: ProviderId, root: string, files: ArchiveInputFile[], extras: Record<string, unknown> = {}) {
  return { schema: INPUT_SCHEMA, provider, root, files, ...extras };
}
async function collect(stream: AsyncIterable<Buffer | Uint8Array | string>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}
function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}
type CatalogRecordFixture = {
  id: string;
  sourcePath: string;
  revision: number;
  status: string;
  previousHash: string;
  catalogHash: string;
  archiveSha256: string;
  components: Array<{ archivePath: string; sizeBytes: number; sourceSha256: string; archiveSha256: string }>;
};
async function assertCompleteBatch(
  archive: ReturnType<typeof createTranscriptArchive>,
  archiveRoot: string,
  expectedBySource: Map<string, Buffer>,
): Promise<CatalogRecordFixture[]> {
  const catalog = await fs.readFile(path.join(archiveRoot, "catalog.jsonl"));
  const lines = catalog.toString("utf8").trimEnd().split("\n");
  assert.equal(lines.length, expectedBySource.size);
  let previousHash = "";
  const seenIds = new Set<string>();
  const records: CatalogRecordFixture[] = [];
  for (const line of lines) {
    const record = JSON.parse(line) as CatalogRecordFixture;
    assert.equal(record.previousHash, previousHash);
    assert.equal(record.status, "complete");
    assert.equal(record.revision, 1);
    assert.ok(!seenIds.has(record.id), `duplicate catalog id ${record.id}`);
    seenIds.add(record.id);
    previousHash = record.catalogHash;
    records.push(record);

    const expected = expectedBySource.get(record.sourcePath);
    assert.ok(expected, `unexpected source path ${record.sourcePath}`);
    assert.equal(record.components.length, 1);
    const component = record.components[0];
    const object = await fs.readFile(path.join(archiveRoot, component.archivePath));
    assert.deepEqual(object, expected);
    assert.equal(component.sizeBytes, expected.length);
    assert.equal(component.sourceSha256, sha256(expected));
    assert.equal(component.archiveSha256, sha256(object));
    assert.equal(record.archiveSha256, sha256(component.archiveSha256));
  }
  assert.deepEqual(new Set(records.map((record) => record.sourcePath)), new Set(expectedBySource.keys()));
  assert.deepEqual((await fs.readdir(path.join(archiveRoot, "objects"))).sort(), [...seenIds].sort());
  assert.deepEqual(await fs.readdir(path.join(archiveRoot, ".staging")), []);
  assert.deepEqual(await archive.verifyArchive(), { ok: true, checked: expectedBySource.size, invalid: [], nonComplete: 0 });
  return records;
}
async function removeFixture(base: string): Promise<void> {
  const prepare = async (target: string): Promise<void> => {
    const stat = await fs.lstat(target).catch(() => null);
    if (!stat) return;
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
      for (const entry of await fs.readdir(target)) await prepare(path.join(target, entry));
      await fs.chmod(target, 0o700);
      return;
    }
    await fs.chmod(target, 0o600);
  };
  await prepare(base);
  await fs.rm(base, { recursive: true, force: true });
}

test("raw capture is dry-run by default, idempotent, content-qualified, and survives source removal", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "codex-cli-sessions";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  const original = Buffer.from("{\"type\":\"message\",\"text\":\"snowman ☃\"}\r\n\n", "utf8");
  const source = path.join(root, "2026", "session.jsonl");
  await fs.mkdir(path.dirname(source), { recursive: true });
  await fs.writeFile(source, original);
  const input = manifest(provider, root, [{ path: "2026/session.jsonl", format: "jsonl" }]);
  const archive = createTranscriptArchive({ homeRoot: f.home, archiveRoot: f.archive });

  const dryRun = await archive.importManifest(input);
  assert.equal(dryRun.mode, "dry-run");
  assert.equal(dryRun.records[0].status, "complete");
  await assert.rejects(fs.lstat(f.archive));

  const first = await archive.importManifest(input, { write: true });
  assert.equal(first.mode, "written");
  assert.equal(first.records[0].status, "complete");
  const id = first.records[0].id;
  const second = await archive.importManifest(input, { write: true });
  assert.equal(second.records[0].id, id);
  const catalog = await fs.readFile(path.join(f.archive, "catalog.jsonl"), "utf8");
  assert.equal(catalog.trim().split("\n").length, 1);

  const ranged = await archive.readArchiveRange({ id, start: 2, length: 12 });
  assert.deepEqual(await collect(ranged.stream), original.subarray(2, 14));
  const verified = await archive.verifyArchive();
  assert.deepEqual(verified, { ok: true, checked: 1, invalid: [], nonComplete: 0 });

  await fs.appendFile(source, Buffer.from("{\"type\":\"event\"}\n"));
  const changed = await archive.importManifest(input, { write: true });
  assert.equal(changed.records[0].status, "complete");
  assert.notEqual(changed.records[0].id, id);
  const page = await archive.listArchive({ limit: 10 });
  assert.equal(page.records.length, 2);
  assert.deepEqual(page.records.map((record) => record.revision), [1, 2]);

  await fs.unlink(source);
  const exported = await archive.verifiedStream(id);
  assert.deepEqual(await collect(exported.stream), original);
  assert.equal(exported.record.coverage, "raw");
});

test("source traversal and symlinks are refused without following external targets", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "codex-cli-sessions";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  const external = path.join(f.base, "outside.jsonl");
  await fs.writeFile(external, "private fixture\n");
  const archive = createTranscriptArchive({ homeRoot: f.home, archiveRoot: f.archive });

  await assert.rejects(
    archive.importManifest(manifest(provider, root, [{ path: "../outside.jsonl", format: "jsonl" }])),
    (error: unknown) => error instanceof ArchiveError && error.code === "unsafe_source_path",
  );
  await fs.symlink(external, path.join(root, "linked.jsonl"));
  await assert.rejects(
    archive.importManifest(manifest(provider, root, [{ path: "linked.jsonl", format: "jsonl" }])),
    (error: unknown) => error instanceof ArchiveError && error.code === "unsafe_path",
  );
  await assert.rejects(fs.lstat(f.archive));
});

test("opaque entries require evidence and remain labeled unparsed", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "chatgpt-conversations";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  const bytes = Buffer.from([0, 255, 10, 65, 0, 13]);
  await fs.writeFile(path.join(root, "conversation.data"), bytes);
  const archive = createTranscriptArchive({ homeRoot: f.home, archiveRoot: f.archive });

  await assert.rejects(
    archive.importManifest(manifest(provider, root, [{ path: "conversation.data", format: "opaque" }])),
    (error: unknown) => error instanceof ArchiveError && error.code === "opaque_classification_required",
  );
  const result = await archive.importManifest(manifest(provider, root, [{
    path: "conversation.data", format: "opaque", classificationEvidence: "Inventory identified an opaque conversation data entry.",
  }]), { write: true });
  const record = await archive.verifiedStream(result.records[0].id);
  assert.equal(record.record.coverage, "opaque/unparsed");
  assert.deepEqual(await collect(record.stream), bytes);
});

test("Devin ACP transcript coverage stays opaque and unparsed", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "devin-acp-messages";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "session.jsonl"), "fixture bytes only\n");
  const archive = createTranscriptArchive({ homeRoot: f.home, archiveRoot: f.archive });
  const result = await archive.importManifest(manifest(provider, root, [{ path: "session.jsonl", format: "jsonl" }]), { write: true });
  const record = (await archive.listArchive()).records[0];
  assert.equal(record.id, result.records[0].id);
  assert.equal(record.coverage, "opaque/unparsed");
});

test("Hermes SQLite selectors accept only root and profile state databases", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "hermes-state-profile-databases";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(path.join(root, "profiles", "local"), { recursive: true });
  const archive = createTranscriptArchive({ homeRoot: f.home, archiveRoot: f.archive });
  const accepted = await archive.importManifest(manifest(provider, root, [
    { path: "state.db", format: "sqlite-bundle" },
    { path: "profiles/local/state.db", format: "sqlite-bundle" },
  ]));
  assert.deepEqual(accepted.records.map((record) => record.status), ["unavailable", "unavailable"]);
  for (const candidate of ["state-snapshots/current/state.db", "profiles/local/config.json", "profiles/local/session.db"]) {
    await assert.rejects(
      archive.importManifest(manifest(provider, root, [{ path: candidate, format: "sqlite-bundle" }])),
      (error: unknown) => error instanceof ArchiveError && error.code === "hermes_database_selector_required",
    );
  }
});

test("inventory exclusions are counted separately from captured files", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "claude-local-agent-mode";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(path.join(root, "sessions"), { recursive: true });
  await fs.mkdir(path.join(root, "skills"), { recursive: true });
  await fs.writeFile(path.join(root, "sessions", "candidate.jsonl"), "{\"type\":\"user\"}\n");
  await fs.writeFile(path.join(root, "skills", "tool.md"), "not a transcript\n");
  const archive = createTranscriptArchive({ homeRoot: f.home, archiveRoot: f.archive });

  const result = await archive.importManifest(manifest(provider, root, [{
    path: "sessions/candidate.jsonl", format: "jsonl", classificationEvidence: "Session event rows were observed during inventory.",
  }], {
    expectedInventoryCount: 2,
    exclusions: [{ path: "skills/tool.md", type: "file", reason: "not a conversation event stream", evidence: "Tool content is an instruction artifact." }],
  }), { write: true });
  assert.equal(result.inventoryCount, 2);
  assert.equal(result.excludedCount, 1);
});

test("clone failure remains explicit and never falls back to a byte copy", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "codex-cli-sessions";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "one.jsonl"), "fixture-only\n");
  let cloneCalls = 0;
  const archive = createTranscriptArchive({
    homeRoot: f.home,
    archiveRoot: f.archive,
    cloneFile: async () => {
      cloneCalls += 1;
      throw new ArchiveError("clone_failed");
    },
  });
  const result = await archive.importManifest(manifest(provider, root, [{ path: "one.jsonl", format: "jsonl" }]), { write: true });
  assert.equal(cloneCalls, 1);
  assert.equal(result.records[0].status, "unsupported");
  assert.equal(result.records[0].reason, "clone_failed");
  const verified = await archive.verifyArchive();
  assert.deepEqual(verified, { ok: true, checked: 0, invalid: [], nonComplete: 1 });
});

test("source mutation during clone is catalogued as unstable and cannot export staged bytes", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "claude-code-projects";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  const source = path.join(root, "project.jsonl");
  await fs.writeFile(source, "before\n");
  const archive = createTranscriptArchive({
    homeRoot: f.home,
    archiveRoot: f.archive,
    afterClone: async (file) => fs.appendFile(file, "after\n"),
  });
  const result = await archive.importManifest(manifest(provider, root, [{ path: "project.jsonl", format: "jsonl" }]), { write: true });
  assert.equal(result.records[0].status, "unstable");
  assert.equal((await archive.verifyArchive()).nonComplete, 1);
  await assert.rejects(archive.verifiedStream(result.records[0].id), (error: unknown) =>
    error instanceof ArchiveError && error.code === "archive_record_not_found",
  );
  assert.equal(await fs.readFile(source, "utf8"), "before\nafter\n");
});

test("32-file batches and identical re-imports preserve every object and catalog chain", async (t) => {
  const modes = process.platform === "darwin" ? ["injected-copyFile", "native-cp-c"] : ["injected-copyFile"];
  for (const mode of modes) {
    const f = await fixture();
    t.after(() => removeFixture(f.base));
    assert.equal((await fs.stat(f.home)).dev, (await fs.stat(f.base)).dev, "fixture source and archive must share a volume");
    const provider = "codex-cli-sessions";
    const root = providerRoot(f.home, provider);
    await fs.mkdir(root, { recursive: true });
    const expectedBySource = new Map<string, Buffer>();
    const files: ArchiveInputFile[] = [];
    for (let index = 0; index < 40; index += 1) {
      const relative = `batch/session-${String(index).padStart(2, "0")}.jsonl`;
      const contents = Buffer.from(JSON.stringify({ fixture: true, index, text: `batch row ${index}` }) + "\n");
      await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
      await fs.writeFile(path.join(root, relative), contents);
      files.push({ path: relative, format: "jsonl" });
      expectedBySource.set(relative, contents);
    }
    const options = mode === "injected-copyFile"
      ? { homeRoot: f.home, archiveRoot: f.archive, cloneFile: async (source: string, destination: string) => fs.copyFile(source, destination) }
      : { homeRoot: f.home, archiveRoot: f.archive };
    const archive = createTranscriptArchive(options);
    const input = manifest(provider, root, files);
    const first = await archive.importManifest(input, { write: true });
    assert.equal(first.records.length, 40, mode);
    assert.deepEqual(first.records.map((record) => record.status), Array(40).fill("complete"), mode);
    const catalogBeforeReimport = await fs.readFile(path.join(f.archive, "catalog.jsonl"));
    const records = await assertCompleteBatch(archive, f.archive, expectedBySource);
    assert.deepEqual(first.records.map((record) => record.id), records.map((record) => record.id));

    const second = await archive.importManifest(input, { write: true });
    assert.deepEqual(second.records.map((record) => record.status), Array(40).fill("complete"), mode);
    assert.deepEqual(second.records.map((record) => record.id), first.records.map((record) => record.id));
    assert.deepEqual(await fs.readFile(path.join(f.archive, "catalog.jsonl")), catalogBeforeReimport);
    assert.deepEqual(await assertCompleteBatch(archive, f.archive, expectedBySource), records);
  }
});

test("a batch interrupted after three records resumes idempotently with its exact prefix and objects", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "codex-cli-sessions";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  const expectedBySource = new Map<string, Buffer>();
  const files: ArchiveInputFile[] = [];
  for (let index = 0; index < 12; index += 1) {
    const relative = `resume/session-${String(index).padStart(2, "0")}.jsonl`;
    const contents = Buffer.from(`resume fixture ${index}\n`);
    await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await fs.writeFile(path.join(root, relative), contents);
    files.push({ path: relative, format: "jsonl" });
    expectedBySource.set(relative, contents);
  }
  let cloneCount = 0;
  const interruptedArchive = createTranscriptArchive({
    homeRoot: f.home,
    archiveRoot: f.archive,
    afterClone: async () => {
      cloneCount += 1;
      if (cloneCount === 4) throw new Error("fixture interruption after three committed records");
    },
  });
  const input = manifest(provider, root, files);
  await assert.rejects(
    interruptedArchive.importManifest(input, { write: true }),
    /fixture interruption after three committed records/,
  );
  assert.equal(cloneCount, 4);
  const catalogPath = path.join(f.archive, "catalog.jsonl");
  const prefix = await fs.readFile(catalogPath);
  const prefixRecords = prefix.toString("utf8").trimEnd().split("\n").map((line) => JSON.parse(line) as CatalogRecordFixture);
  assert.equal(prefixRecords.length, 3);
  const preservedObjects = new Map<string, Buffer>();
  for (const record of prefixRecords) {
    const component = record.components[0];
    preservedObjects.set(record.id, await fs.readFile(path.join(f.archive, component.archivePath)));
  }
  assert.deepEqual(await fs.readdir(path.join(f.archive, ".staging")), []);
  assert.deepEqual((await fs.readdir(path.join(f.archive, "objects"))).sort(), prefixRecords.map((record) => record.id).sort());

  const resumedArchive = createTranscriptArchive({ homeRoot: f.home, archiveRoot: f.archive });
  const resumed = await resumedArchive.importManifest(input, { write: true });
  assert.equal(resumed.records.length, 12);
  assert.deepEqual(resumed.records.map((record) => record.status), Array(12).fill("complete"));
  assert.deepEqual(await fs.readFile(catalogPath).then((bytes) => bytes.subarray(0, prefix.length)), prefix);
  const records = await assertCompleteBatch(resumedArchive, f.archive, expectedBySource);
  assert.equal(records.length, 12);
  assert.deepEqual(records.slice(0, 3).map((record) => record.id), prefixRecords.map((record) => record.id));
  for (const record of records.slice(0, 3)) {
    const component = record.components[0];
    assert.deepEqual(await fs.readFile(path.join(f.archive, component.archivePath)), preservedObjects.get(record.id));
  }
});

test("catalog replacement before append fails closed with safe predicate details and preserves the replacement", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "codex-cli-sessions";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  const firstSource = path.join(root, "prefix.jsonl");
  const nextSource = path.join(root, "next.jsonl");
  await fs.writeFile(firstSource, "preserved prefix object\n");
  await fs.writeFile(nextSource, "new fixture object\n");
  const archive = createTranscriptArchive({ homeRoot: f.home, archiveRoot: f.archive });
  const firstInput = manifest(provider, root, [{ path: "prefix.jsonl", format: "jsonl" }]);
  const first = await archive.importManifest(firstInput, { write: true });
  const catalogPath = path.join(f.archive, "catalog.jsonl");
  const originalPrefix = await fs.readFile(catalogPath);
  const prefixRecord = JSON.parse(originalPrefix.toString("utf8").trim()) as CatalogRecordFixture;
  const prefixObject = await fs.readFile(path.join(f.archive, prefixRecord.components[0].archivePath));
  const externalMutation = Buffer.concat([originalPrefix, Buffer.from("external fixture mutation retained\n")]);
  let mutationApplied = false;
  const racingArchive = createTranscriptArchive({
    homeRoot: f.home,
    archiveRoot: f.archive,
    afterClone: async () => {
      if (mutationApplied) return;
      mutationApplied = true;
      const replacementPath = path.join(f.base, "catalog-replacement.fixture");
      await fs.writeFile(replacementPath, externalMutation, { mode: 0o600, flag: "wx" });
      await fs.rename(replacementPath, catalogPath);
    },
  });
  await assert.rejects(
    racingArchive.importManifest(manifest(provider, root, [{ path: "next.jsonl", format: "jsonl" }]), { write: true }),
    (error: unknown) => {
      assert.ok(error instanceof ArchiveError);
      assert.equal(error.code, "catalog_changed");
      assert.equal(error.details?.predicate, "catalog_writer_snapshot");
      const comparison = error.details?.comparison;
      assert.ok(comparison);
      assert.equal(comparison.pathMatchesHandle, false);
      assert.equal(typeof comparison.handleMatchesOpenSnapshot, "boolean");
      assert.equal(typeof comparison.sizeMatchesExpected, "boolean");
      assert.equal(typeof comparison.expectedBytes, "number");
      assert.equal(typeof comparison.actualBytes, "number");
      assert.deepEqual(Object.values(comparison).every((value) => typeof value === "boolean" || typeof value === "number"), true);
      const serialized = JSON.stringify(error.details);
      for (const sensitive of [f.home, root, catalogPath, "prefix.jsonl", "next.jsonl", "external fixture mutation retained"]) {
        assert.equal(serialized.includes(sensitive), false);
      }
      return true;
    },
  );
  assert.equal(mutationApplied, true);
  assert.deepEqual(await fs.readFile(catalogPath), externalMutation);
  assert.deepEqual(externalMutation.subarray(0, originalPrefix.length), originalPrefix);
  assert.deepEqual(await fs.readFile(path.join(f.archive, prefixRecord.components[0].archivePath)), prefixObject);
  assert.deepEqual(await fs.readdir(path.join(f.archive, "objects")), [first.records[0].id]);
  assert.deepEqual(await fs.readdir(path.join(f.archive, ".staging")), []);
});

test("SQLite main and WAL are captured together and probed from disposable archive clones", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "devin-acp-messages";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  const source = path.join(root, "messages.sqlite");
  const writer = new Database(source);
  writer.pragma("journal_mode = WAL");
  writer.pragma("wal_autocheckpoint = 0");
  writer.exec("CREATE TABLE events (id INTEGER PRIMARY KEY, value TEXT)");
  const reader = new Database(source, { readonly: true });
  reader.exec("BEGIN");
  reader.prepare("SELECT COUNT(*) AS count FROM events").get();
  writer.prepare("INSERT INTO events(value) VALUES (?)").run("wal-only-row");
  assert.ok((await fs.stat(source + "-wal")).size > 0);
  writer.close();

  const archive = createTranscriptArchive({
    homeRoot: f.home,
    archiveRoot: f.archive,
    quiescenceProbe: async (paths) => paths.includes(source) && paths.includes(source + "-wal"),
  });
  const input = manifest(provider, root, [{
    path: "messages.sqlite", format: "sqlite-bundle", walPath: "messages.sqlite-wal",
    shmPath: "messages.sqlite-shm", tables: ["events"],
  }]);
  const missingAck = await archive.importManifest(input, { write: true });
  assert.equal(missingAck.records[0].reason, "sqlite_quiescence_required");
  const unchangedHash = await fs.readFile(source + "-wal").then((value) => value.toString("hex"));
  const result = await archive.importManifest(input, { write: true, quiescentAcknowledged: true });
  assert.equal(result.records[0].status, "complete");
  reader.close();

  const record = (await archive.listArchive()).records[0];
  assert.equal(record.format, "sqlite-bundle");
  assert.equal(record.walPresent, true);
  assert.deepEqual(record.sqliteTables, ["events"]);
  assert.deepEqual(record.sqliteTableCounts, { events: 1 });
  assert.equal("sourcePath" in record, false);
  assert.equal("sourceStat" in record.components[0], false);
  assert.deepEqual(await archive.verifyArchive(), { ok: true, checked: 1, invalid: [], nonComplete: 0 });
  assert.equal(await fs.readFile(source + "-wal").then((value) => value.toString("hex")), unchangedHash);
  const rows = await fs.readdir(path.join(f.archive, "objects", result.records[0].id));
  assert.deepEqual(rows.sort(), ["main.sqlite", "wal.sqlite"]);
  const catalogRecord = JSON.parse((await fs.readFile(path.join(f.archive, "catalog.jsonl"), "utf8")).trim());
  assert.equal(catalogRecord.sourcePath, "messages.sqlite");
  assert.equal(catalogRecord.components[0].sourcePath, "messages.sqlite");
  assert.equal(typeof catalogRecord.components[0].sourceStat.device, "string");
  assert.equal(typeof catalogRecord.components[0].sourceStat.inode, "string");
  assert.equal(catalogRecord.components[0].sourceStat.sizeBytes, (await fs.stat(source)).size);
  const probe = path.join(f.base, "independent-sqlite-probe");
  await fs.mkdir(probe);
  const probeMain = path.join(probe, "main.sqlite");
  await fs.copyFile(path.join(f.archive, catalogRecord.components.find((item: { role: string }) => item.role === "main").archivePath), probeMain);
  await fs.copyFile(path.join(f.archive, catalogRecord.components.find((item: { role: string }) => item.role === "wal").archivePath), probeMain + "-wal");
  const archiveDb = new Database(probeMain, { readonly: true, fileMustExist: true });
  try {
    archiveDb.pragma("query_only = ON");
    assert.equal((archiveDb.prepare("SELECT value FROM events").get() as { value: string }).value, "wal-only-row");
  } finally {
    archiveDb.close();
  }
  assert.equal((await archive.verifyArchive()).ok, true);
});

test("SQLite default counts include sorted non-internal quoted tables and a WAL-only row", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "devin-acp-messages";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  const source = path.join(root, "messages.sqlite");
  const writer = new Database(source);
  writer.pragma("journal_mode = WAL");
  writer.pragma("wal_autocheckpoint = 0");
  writer.exec("CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, value TEXT)");
  writer.exec('CREATE TABLE "odd ""events" (id INTEGER PRIMARY KEY, value TEXT)');
  const reader = new Database(source, { readonly: true });
  reader.exec("BEGIN");
  reader.prepare("SELECT COUNT(*) AS count FROM events").get();
  writer.prepare("INSERT INTO events(value) VALUES (?)").run("committed in WAL only");
  writer.prepare('INSERT INTO "odd ""events"(value) VALUES (?)').run("quoted table row");
  const wal = source + "-wal";
  assert.ok((await fs.stat(wal)).size > 0);
  writer.close();
  const beforeMainHash = sha256(await fs.readFile(source));
  const beforeWalHash = sha256(await fs.readFile(wal));
  const archive = createTranscriptArchive({
    homeRoot: f.home,
    archiveRoot: f.archive,
    quiescenceProbe: async () => true,
  });
  const input = manifest(provider, root, [{ path: "messages.sqlite", format: "sqlite-bundle", walPath: "messages.sqlite-wal", shmPath: "messages.sqlite-shm" }]);
  const result = await archive.importManifest(input, { write: true, quiescentAcknowledged: true });
  assert.equal(result.records[0].status, "complete");
  reader.close();
  const record = (await archive.listArchive()).records[0];
  assert.deepEqual(record.sqliteTableCounts, { events: 1, 'odd "events': 1 });
  assert.equal(await fs.readFile(source).then((bytes) => sha256(bytes)), beforeMainHash);
  assert.equal(await fs.readFile(wal).then((bytes) => sha256(bytes)), beforeWalHash);
  assert.deepEqual(await archive.verifyArchive(), { ok: true, checked: 1, invalid: [], nonComplete: 0 });
  const strictSource = path.join(root, "strict.sqlite");
  const strictWriter = new Database(strictSource);
  strictWriter.exec("CREATE TABLE existing_table (id INTEGER PRIMARY KEY)");
  strictWriter.close();
  const invalidSelection = manifest(provider, root, [{
    path: "strict.sqlite", format: "sqlite-bundle", walPath: "strict.sqlite-wal", shmPath: "strict.sqlite-shm", tables: ["missing"],
  }]);
  const strict = await archive.importManifest(invalidSelection, { write: true, quiescentAcknowledged: true });
  assert.equal(strict.records[0].status, "unsupported");
  assert.equal(strict.records[0].reason, "sqlite_table_missing");
  assert.deepEqual(await archive.verifyArchive(), { ok: true, checked: 1, invalid: [], nonComplete: 1 });
});

test("archive object corruption is reported and blocks verified reads", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "codex-cli-archived-sessions";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "one.jsonl"), "archive fixture\n");
  const archive = createTranscriptArchive({ homeRoot: f.home, archiveRoot: f.archive });
  const result = await archive.importManifest(manifest(provider, root, [{ path: "one.jsonl", format: "jsonl" }]), { write: true });
  const catalogRecord = JSON.parse((await fs.readFile(path.join(f.archive, "catalog.jsonl"), "utf8")).trim());
  const object = path.join(f.archive, catalogRecord.components[0].archivePath);
  await fs.chmod(object, 0o644);
  await fs.writeFile(object, "tampered fixture\n");
  await fs.chmod(object, 0o444);
  const verification = await archive.verifyArchive();
  assert.equal(verification.ok, false);
  assert.equal(verification.invalid[0].id, result.records[0].id);
  await assert.rejects(archive.verifiedStream(result.records[0].id), (error: unknown) =>
    error instanceof ArchiveError && error.code === "archive_hash_mismatch",
  );
});

test("exclusive export preserves a destination created while bytes are streaming", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "codex-cli-sessions";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "one.jsonl"), "verified fixture bytes\n");
  const output = path.join(f.base, "export.jsonl");
  const sentinel = Buffer.from("another writer won\n");
  let created = false;
  const archive = createTranscriptArchive({
    homeRoot: f.home,
    archiveRoot: f.archive,
    afterExportChunk: async (outputPath) => {
      if (created) return;
      created = true;
      await fs.writeFile(outputPath, sentinel, { flag: "wx" });
    },
  });
  const imported = await archive.importManifest(manifest(provider, root, [{ path: "one.jsonl", format: "jsonl" }]), { write: true });
  await assert.rejects(
    archive.exportArchiveToPath({ id: imported.records[0].id, output }),
    (error: unknown) => error instanceof ArchiveError && error.code === "export_output_exists",
  );
  assert.deepEqual(await fs.readFile(output), sentinel);
  assert.deepEqual((await fs.readdir(f.base)).filter((name) => name.endsWith(".partial")), []);
});

test("catalog hash-chain tampering blocks listing and reads", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "claude-desktop-code-sessions";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "session.json"), "{\"messages\":[]}");
  const archive = createTranscriptArchive({ homeRoot: f.home, archiveRoot: f.archive });
  await archive.importManifest(manifest(provider, root, [{ path: "session.json", format: "raw-json" }]), { write: true });
  const catalog = path.join(f.archive, "catalog.jsonl");
  await fs.chmod(catalog, 0o644);
  const line = await fs.readFile(catalog, "utf8");
  await fs.writeFile(catalog, line.replace("\"revision\":1", "\"revision\":9"));
  await fs.chmod(catalog, 0o444);
  await assert.rejects(archive.listArchive(), (error: unknown) =>
    error instanceof ArchiveError && error.code === "catalog_hash_mismatch",
  );
});

test("the native archive either creates an independent verified clone on macOS or explicitly refuses capture", async (t) => {
  const f = await fixture();
  t.after(() => removeFixture(f.base));
  const provider = "codex-cli-sessions";
  const root = providerRoot(f.home, provider);
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, "sample.jsonl");
  const original = '{"message":"sample"}\n';
  await fs.writeFile(file, original);
  const archive = nativeArchive({ homeRoot: f.home, archiveRoot: f.archive });
  const result = await archive.importManifest(manifest(provider, root, [{ path: "sample.jsonl", format: "jsonl" }]), { write: true });
  const record = result.records[0];
  assert.equal(await fs.readFile(file, "utf8"), original);
  if (process.platform === "darwin") {
    assert.equal(record.status, "complete");
    await fs.writeFile(file, "changed\n");
    assert.deepEqual(await archive.verifyArchive(), { ok: true, checked: 1, invalid: [], nonComplete: 0 });
  } else {
    assert.equal(record.status, "unsupported");
    assert.equal(record.reason, "clone_failed");
    assert.deepEqual(await fs.readdir(path.join(f.archive, "objects")), []);
    assert.deepEqual(await archive.verifyArchive(), { ok: true, checked: 0, invalid: [], nonComplete: 1 });
  }
});
