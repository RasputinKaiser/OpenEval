import fsSync from "node:fs";
import * as fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import Database from "better-sqlite3";

export const INPUT_SCHEMA = "openeval.transcript-archive-input.v1";
export const RECORD_SCHEMA = "openeval.transcript-archive-record.v1";
export const CATALOG_SCHEMA = "openeval.transcript-archive-catalog.v1";
export const MAX_PAGE_SIZE = 100;
export const MAX_API_RANGE_BYTES = 8 * 1024 * 1024;

export const PROVIDERS = {
  "codex-cli-sessions": { root: ".codex/sessions" },
  "codex-cli-archived-sessions": { root: ".codex/archived_sessions" },
  "claude-code-projects": { root: ".claude/projects" },
  "claude-desktop-code-sessions": { root: "Library/Application Support/Claude/claude-code-sessions" },
  "claude-local-agent-mode": { root: "Library/Application Support/Claude/local-agent-mode-sessions" },
  "hermes-sessions": { root: ".hermes/sessions" },
  "hermes-state-profile-databases": { root: ".hermes" },
  "devin-sessions-db": { root: ".local/share/devin/cli" },
  "devin-acp-messages": { root: "Library/Application Support/Devin/User/acp-messages" },
  "chatgpt-conversations": { root: "Library/Application Support/com.openai.chat" },
} as const;

export type ProviderId = keyof typeof PROVIDERS;
export type ArchiveFormat = "jsonl" | "raw-json" | "opaque" | "sqlite-bundle";
export type CaptureStatus = "complete" | "unstable" | "unsupported" | "unavailable";
export type CoverageLabel = "raw" | "opaque/unparsed";
export type ComponentRole = "payload" | "main" | "wal";

export interface ArchiveInputFile {
  path: string;
  format: ArchiveFormat;
  walPath?: string;
  shmPath?: string;
  tables?: string[];
  classificationEvidence?: string;
}
export interface ArchiveInputExclusion {
  path: string;
  type: "file" | "directory";
  reason: string;
  evidence: string;
}
export interface ArchiveInputManifest {
  schema: typeof INPUT_SCHEMA;
  provider: ProviderId;
  root: string;
  files: ArchiveInputFile[];
  exclusions?: ArchiveInputExclusion[];
  expectedInventoryCount?: number;
}
export interface ArchiveComponent {
  role: ComponentRole;
  sourcePath: string;
  sourceStat: {
    device: string;
    inode: string;
    sizeBytes: number;
    mtimeNs: string;
    ctimeNs: string;
  };
  archivePath: string;
  sizeBytes: number;
  sourceSha256: string;
  archiveSha256: string;
}
export interface ArchiveRecord {
  schema: typeof RECORD_SCHEMA;
  id: string;
  provider: ProviderId;
  sourceIdentity: string;
  sourcePath: string;
  revision: number;
  format: ArchiveFormat;
  coverage: CoverageLabel;
  capturedAt: string;
  status: CaptureStatus;
  reason?: string;
  sizeBytes: number;
  sourceSha256: string;
  archiveSha256: string;
  volumeDevice: string | null;
  cloneOutcome: "apfs-clone" | "none";
  components: ArchiveComponent[];
  sqliteTables?: string[];
  sqliteTableCounts?: Record<string, number>;
  classificationEvidence?: string;
  walPresent: boolean;
  shmPresent: boolean;
  previousHash: string;
  catalogHash: string;
}
export interface ArchiveSummary {
  id: string;
  provider: ProviderId;
  revision: number;
  format: ArchiveFormat;
  coverage: CoverageLabel;
  capturedAt: string;
  status: CaptureStatus;
  reason?: string;
  sizeBytes: number;
  sourceSha256: string;
  archiveSha256: string;
  components: Array<Pick<ArchiveComponent, "role" | "sizeBytes" | "archiveSha256">>;
  sqliteTables?: string[];
  sqliteTableCounts?: Record<string, number>;
  walPresent: boolean;
  shmPresent: boolean;
}
export interface VerifySummary {
  ok: boolean;
  checked: number;
  invalid: Array<{ id: string; reason: string }>;
  nonComplete: number;
}
export interface ArchiveErrorDetails {
  predicate: string;
  comparison: Record<string, boolean | number>;
}
export class ArchiveError extends Error {
  constructor(public readonly code: string, public readonly details?: ArchiveErrorDetails) {
    super(code);
    this.name = "ArchiveError";
  }
}
type InternalOptions = {
  homeRoot?: string;
  archiveRoot?: string;
  cloneFile?: (source: string, destination: string) => Promise<void>;
  quiescenceProbe?: (paths: string[]) => Promise<boolean>;
  afterClone?: (source: string) => Promise<void>;
  afterExportChunk?: (outputPath: string, writtenBytes: number) => Promise<void>;
};
type Snapshot = { dev: string; ino: string; size: number; mtimeNs: string; ctimeNs: string };
type HashedSource = { hash: string; stat: Snapshot };
type CatalogWriter = {
  records: ArchiveRecord[];
  byId: Map<string, ArchiveRecord>;
  revisionBySource: Map<string, number>;
  handle: fs.FileHandle;
  stat: Snapshot;
  bytes: number;
  tailLine: Buffer;
};

const MIN_FREE_BYTES = 128 * 1024 * 1024;
const ID_RE = /^ta_[0-9a-f]{40}$/;
const FORMAT_SET = new Set<ArchiveFormat>(["jsonl", "raw-json", "opaque", "sqlite-bundle"]);

function hash(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return "{" + Object.keys(object).sort().map((key) => JSON.stringify(key) + ":" + stableJson(object[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}
function snapshot(stats: fsSync.Stats): Snapshot {
  return {
    dev: String(stats.dev),
    ino: String(stats.ino),
    size: stats.size,
    mtimeNs: String(Math.round(stats.mtimeMs * 1e6)),
    ctimeNs: String(Math.round(stats.ctimeMs * 1e6)),
  };
}
function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}
function compareSnapshots(expected: Snapshot, actual: Snapshot): Record<string, boolean> {
  return {
    deviceMatches: expected.dev === actual.dev,
    inodeMatches: expected.ino === actual.ino,
    sizeMatches: expected.size === actual.size,
    mtimeMatches: expected.mtimeNs === actual.mtimeNs,
    ctimeMatches: expected.ctimeNs === actual.ctimeNs,
  };
}
function assertSafeRelative(relative: string): void {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || relative.includes("\\") || relative.includes("\0")) {
    throw new ArchiveError("unsafe_source_path");
  }
  const segments = relative.split("/");
  if (segments.some((part) => !part || part === "." || part === "..")) throw new ArchiveError("unsafe_source_path");
}
function within(base: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(base), path.resolve(candidate));
  return relative !== "" && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}
function archiveRootDefault(): string {
  const base = process.env.OPENEVAL_DATA_ROOT
    ? path.resolve(process.cwd(), process.env.OPENEVAL_DATA_ROOT)
    : process.cwd();
  return path.join(base, "data", "transcript-archive", "v1");
}
function sourceRoot(provider: ProviderId, homeRoot: string): string {
  return path.resolve(homeRoot, ...PROVIDERS[provider].root.split("/"));
}
function validateManifest(value: unknown, homeRoot: string): ArchiveInputManifest {
  if (!value || typeof value !== "object") throw new ArchiveError("invalid_manifest");
  const manifest = value as ArchiveInputManifest;
  if (manifest.schema !== INPUT_SCHEMA || !(manifest.provider in PROVIDERS) || !Array.isArray(manifest.files)) {
    throw new ArchiveError("invalid_manifest");
  }
  const expectedRoot = sourceRoot(manifest.provider, homeRoot);
  if (typeof manifest.root !== "string" || path.resolve(manifest.root) !== expectedRoot) {
    throw new ArchiveError("provider_root_mismatch");
  }
  if (manifest.files.length > 50000) throw new ArchiveError("manifest_too_large");
  const seen = new Set<string>();
  for (const item of manifest.files) {
    if (!item || typeof item !== "object" || !FORMAT_SET.has(item.format)) throw new ArchiveError("invalid_manifest_file");
    assertSafeRelative(item.path);
    if (seen.has(item.path)) throw new ArchiveError("duplicate_manifest_path");
    seen.add(item.path);
    if (item.format === "opaque" && (typeof item.classificationEvidence !== "string" || !item.classificationEvidence.trim())) {
      throw new ArchiveError("opaque_classification_required");
    }
    if (manifest.provider === "claude-local-agent-mode" &&
        (typeof item.classificationEvidence !== "string" || !item.classificationEvidence.trim())) {
      throw new ArchiveError("local_mode_classification_required");
    }
    if (item.format === "sqlite-bundle") {
      if (manifest.provider === "hermes-state-profile-databases" &&
          !/^(?:state\.db|profiles\/[^/]+\/state\.db)$/.test(item.path)) {
        throw new ArchiveError("hermes_database_selector_required");
      }
      if (item.walPath !== undefined && item.walPath !== item.path + "-wal") throw new ArchiveError("invalid_sqlite_sidecar");
      if (item.shmPath !== undefined && item.shmPath !== item.path + "-shm") throw new ArchiveError("invalid_sqlite_sidecar");
      if (item.tables !== undefined && (!Array.isArray(item.tables) || item.tables.some((table) => typeof table !== "string" || !/^[A-Za-z0-9_ -]{1,128}$/.test(table)))) {
        throw new ArchiveError("invalid_sqlite_tables");
      }
    }
  }
  const exclusions = manifest.exclusions ?? [];
  if (!Array.isArray(exclusions)) throw new ArchiveError("invalid_manifest_exclusions");
  for (const item of exclusions) {
    if (!item || (item.type !== "file" && item.type !== "directory") ||
        typeof item.reason !== "string" || !item.reason.trim() ||
        typeof item.evidence !== "string" || !item.evidence.trim()) throw new ArchiveError("invalid_manifest_exclusion");
    assertSafeRelative(item.path);
    if (seen.has(item.path)) throw new ArchiveError("duplicate_manifest_path");
    seen.add(item.path);
  }
  if (manifest.expectedInventoryCount !== undefined &&
      (!Number.isSafeInteger(manifest.expectedInventoryCount) ||
       manifest.expectedInventoryCount !== manifest.files.length + exclusions.length)) {
    throw new ArchiveError("inventory_count_mismatch");
  }
  return { ...manifest, exclusions };
}
async function assertNoLinksBelow(base: string, target: string): Promise<void> {
  const baseAbs = path.resolve(base);
  const targetAbs = path.resolve(target);
  if (targetAbs !== baseAbs && !within(baseAbs, targetAbs)) throw new ArchiveError("unsafe_path");
  await assertNoSymlinkAncestors(baseAbs);
  const baseStat = await fs.lstat(baseAbs).catch(() => null);
  if (!baseStat || !baseStat.isDirectory() || baseStat.isSymbolicLink()) throw new ArchiveError("source_root_unavailable");
  const relative = path.relative(baseAbs, targetAbs);
  let current = baseAbs;
  for (const segment of relative ? relative.split(path.sep) : []) {
    current = path.join(current, segment);
    const stat = await fs.lstat(current).catch(() => null);
    if (!stat) throw new ArchiveError("path_component_missing");
    if (stat.isSymbolicLink()) throw new ArchiveError("unsafe_path");
  }
}
async function assertNoSymlinkAncestors(target: string): Promise<void> {
  const absolute = path.resolve(target);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  const segments = absolute.slice(parsed.root.length).split(path.sep).filter(Boolean);
  for (const segment of segments) {
    current = path.join(current, segment);
    const stat = await fs.lstat(current).catch(() => null);
    if (!stat) return;
    if (stat.isSymbolicLink()) throw new ArchiveError("unsafe_archive_root");
  }
}
async function safeSourcePath(root: string, relative: string): Promise<string> {
  assertSafeRelative(relative);
  const full = path.resolve(root, ...relative.split("/"));
  if (!within(root, full)) throw new ArchiveError("unsafe_source_path");
  try { await assertNoLinksBelow(root, full); }
  catch (error) {
    if (error instanceof ArchiveError && error.code === "path_component_missing") throw new ArchiveError("source_unavailable");
    throw error;
  }
  const stat = await fs.lstat(full).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") throw new ArchiveError("source_unavailable");
    throw error;
  });
  if (!stat.isFile() || stat.isSymbolicLink()) throw new ArchiveError("source_not_regular_file");
  return full;
}
async function hashPath(filePath: string): Promise<HashedSource> {
  const handle = await fs.open(filePath, fsSync.constants.O_RDONLY | (fsSync.constants.O_NOFOLLOW ?? 0));
  try {
    const before = snapshot(await handle.stat());
    const digest = createHash("sha256");
    const stream = handle.createReadStream({ autoClose: false });
    for await (const chunk of stream) digest.update(chunk as Buffer);
    const afterHandle = snapshot(await handle.stat());
    const afterPath = snapshot(await fs.lstat(filePath));
    if (!sameSnapshot(before, afterHandle) || !sameSnapshot(before, afterPath)) throw new ArchiveError("source_unstable");
    return { hash: digest.digest("hex"), stat: before };
  } finally {
    await handle.close();
  }
}
async function hashArchiveFile(filePath: string): Promise<{ hash: string; size: number }> {
  const stat = await fs.lstat(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new ArchiveError("archive_object_missing");
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) digest.update(chunk as Buffer);
  return { hash: digest.digest("hex"), size: stat.size };
}
async function cloneApfs(source: string, destination: string): Promise<void> {
  // The native capture contract requires a same-volume APFS clone.
  if (process.platform !== "darwin") throw new ArchiveError("clone_failed");
  const result = spawnSync("/bin/cp", ["-c", source, destination], { encoding: "utf8" });
  if (result.error || result.status !== 0) throw new ArchiveError("clone_failed");
}
async function sourceIsQuiescent(paths: string[], options: InternalOptions): Promise<boolean> {
  if (options.quiescenceProbe) return options.quiescenceProbe(paths);
  for (const file of paths) {
    const result = spawnSync("lsof", ["-t", file], { encoding: "utf8" });
    if (result.error || (result.status !== 0 && result.status !== 1)) throw new ArchiveError("quiescence_probe_unavailable");
    if (result.status === 0 && result.stdout.trim()) return false;
  }
  return true;
}
function makeId(provider: ProviderId, identity: string, format: ArchiveFormat, sourceHash: string): string {
  return "ta_" + hash(provider + "\0" + identity + "\0" + format + "\0" + sourceHash).slice(0, 40);
}
function coverageFor(provider: ProviderId, format: ArchiveFormat): CoverageLabel {
  if (format === "opaque" || provider === "devin-sessions-db" || provider === "devin-acp-messages") return "opaque/unparsed";
  return "raw";
}
function recordHash(record: Omit<ArchiveRecord, "catalogHash">): string {
  return hash(stableJson(record));
}
function publicSummary(record: ArchiveRecord): ArchiveSummary {
  return {
    id: record.id, provider: record.provider, revision: record.revision, format: record.format,
    coverage: record.coverage, capturedAt: record.capturedAt, status: record.status,
    ...(record.reason ? { reason: record.reason } : {}),
    sizeBytes: record.sizeBytes, sourceSha256: record.sourceSha256, archiveSha256: record.archiveSha256,
    components: record.components.map(({ role, sizeBytes, archiveSha256 }) => ({ role, sizeBytes, archiveSha256 })),
    ...(record.sqliteTables ? { sqliteTables: record.sqliteTables } : {}),
    ...(record.sqliteTableCounts ? { sqliteTableCounts: { ...record.sqliteTableCounts } } : {}),
    walPresent: record.walPresent, shmPresent: record.shmPresent,
  };
}
function rootPath(root: string, relative: string): string {
  const result = path.resolve(root, relative);
  if (!within(root, result)) throw new ArchiveError("unsafe_archive_path");
  return result;
}
function validateId(id: string): void {
  if (!ID_RE.test(id)) throw new ArchiveError("invalid_archive_id");
}
function catalogPath(root: string): string { return path.join(root, "catalog.jsonl"); }
function parseCatalog(text: string): ArchiveRecord[] {
  if (text && !text.endsWith("\n")) throw new ArchiveError("catalog_truncated");
  const records: ArchiveRecord[] = [];
  let previousHash = "";
  for (const line of text.split("\n").filter(Boolean)) {
    let parsed: ArchiveRecord;
    try { parsed = JSON.parse(line) as ArchiveRecord; } catch { throw new ArchiveError("catalog_invalid"); }
    if (parsed.schema !== RECORD_SCHEMA || parsed.previousHash !== previousHash ||
        typeof parsed.catalogHash !== "string" || recordHash(stripCatalogHash(parsed)) !== parsed.catalogHash) {
      throw new ArchiveError("catalog_hash_mismatch");
    }
    previousHash = parsed.catalogHash;
    records.push(parsed);
  }
  return records;
}
async function readCatalogSnapshot(root: string): Promise<{ records: ArchiveRecord[]; stat: Snapshot | null; bytes: number; tailLine: Buffer }> {
  await assertNoSymlinkAncestors(root);
  const file = catalogPath(root);
  const pathBefore = await fs.lstat(file).catch(() => null);
  if (!pathBefore) return { records: [], stat: null, bytes: 0, tailLine: Buffer.alloc(0) };
  if (!pathBefore.isFile() || pathBefore.isSymbolicLink() || pathBefore.size > 128 * 1024 * 1024) throw new ArchiveError("catalog_invalid");
  const handle = await fs.open(file, fsSync.constants.O_RDONLY | (fsSync.constants.O_NOFOLLOW ?? 0));
  try {
    const before = snapshot(await handle.stat());
    const pathAtOpen = snapshot(pathBefore);
    if (!sameSnapshot(before, pathAtOpen)) {
      throw new ArchiveError("catalog_changed", {
        predicate: "catalog_read_open_snapshot",
        comparison: compareSnapshots(before, pathAtOpen),
      });
    }
    const bytes = await handle.readFile();
    const after = snapshot(await handle.stat());
    const pathAfter = snapshot(await fs.lstat(file));
    const handleStable = sameSnapshot(before, after);
    const pathStable = sameSnapshot(before, pathAfter);
    if (!handleStable || !pathStable) {
      throw new ArchiveError("catalog_changed", {
        predicate: "catalog_read_stability",
        comparison: {
          handleStable,
          pathStable,
          expectedBytes: before.size,
          readBytes: bytes.length,
          actualBytes: after.size,
        },
      });
    }
    const text = bytes.toString("utf8");
    const newline = bytes.lastIndexOf(0x0a);
    const previousNewline = newline > 0 ? bytes.lastIndexOf(0x0a, newline - 1) : -1;
    const tailLine = newline < 0 ? Buffer.alloc(0) : bytes.subarray(previousNewline + 1, newline + 1);
    return { records: parseCatalog(text), stat: after, bytes: bytes.length, tailLine };
  } finally {
    await handle.close();
  }
}
async function readCatalog(root: string): Promise<ArchiveRecord[]> {
  return (await readCatalogSnapshot(root)).records;
}
function stripCatalogHash(record: ArchiveRecord): Omit<ArchiveRecord, "catalogHash"> {
  const { catalogHash: _catalogHash, ...rest } = record;
  return rest;
}
function buildCatalogIndexes(records: ArchiveRecord[]) {
  const byId = new Map<string, ArchiveRecord>();
  const revisionBySource = new Map<string, number>();
  for (const record of records) {
    byId.set(record.id, record);
    revisionBySource.set(record.sourceIdentity, Math.max(revisionBySource.get(record.sourceIdentity) ?? 0, record.revision));
  }
  return { byId, revisionBySource };
}
async function openCatalogWriter(root: string): Promise<CatalogWriter> {
  const loaded = await readCatalogSnapshot(root);
  const file = catalogPath(root);
  const handle = await fs.open(file, fsSync.constants.O_RDWR | fsSync.constants.O_APPEND | fsSync.constants.O_CREAT | (fsSync.constants.O_NOFOLLOW ?? 0), 0o600);
  try {
    const current = snapshot(await handle.stat());
    const pathCurrent = snapshot(await fs.lstat(file));
    const loadedSnapshotMatchesHandle = !loaded.stat || sameSnapshot(loaded.stat, current);
    const pathMatchesHandle = sameSnapshot(current, pathCurrent);
    const sizeMatchesLoadedBytes = current.size === loaded.bytes;
    if (!loadedSnapshotMatchesHandle || !pathMatchesHandle || !sizeMatchesLoadedBytes) {
      throw new ArchiveError("catalog_changed", {
        predicate: "catalog_writer_open_snapshot",
        comparison: {
          loadedSnapshotPresent: loaded.stat !== null,
          loadedSnapshotMatchesHandle,
          pathMatchesHandle,
          sizeMatchesLoadedBytes,
          expectedBytes: loaded.bytes,
          actualBytes: current.size,
        },
      });
    }
    const indexes = buildCatalogIndexes(loaded.records);
    return { ...loaded, ...indexes, handle, stat: current };
  } catch (error) {
    await handle.close();
    throw error;
  }
}
function nextRevision(writer: CatalogWriter, sourceIdentity: string): number {
  return (writer.revisionBySource.get(sourceIdentity) ?? 0) + 1;
}
async function assertCatalogWriterUnchanged(root: string, writer: CatalogWriter): Promise<void> {
  const file = catalogPath(root);
  const current = snapshot(await writer.handle.stat());
  const pathCurrent = snapshot(await fs.lstat(file));
  const handleMatchesOpenSnapshot = sameSnapshot(writer.stat, current);
  const pathMatchesHandle = sameSnapshot(current, pathCurrent);
  const sizeMatchesExpected = current.size === writer.bytes;
  if (!handleMatchesOpenSnapshot || !pathMatchesHandle || !sizeMatchesExpected) {
    throw new ArchiveError("catalog_changed", {
      predicate: "catalog_writer_snapshot",
      comparison: {
        handleMatchesOpenSnapshot,
        pathMatchesHandle,
        sizeMatchesExpected,
        ...compareSnapshots(writer.stat, current),
        expectedBytes: writer.bytes,
        actualBytes: current.size,
      },
    });
  }
  if (writer.tailLine.length) {
    const actual = Buffer.alloc(writer.tailLine.length);
    const result = await writer.handle.read(actual, 0, actual.length, writer.bytes - actual.length);
    const matches = result.bytesRead === actual.length && actual.equals(writer.tailLine);
    if (!matches) {
      throw new ArchiveError("catalog_changed", {
        predicate: "catalog_writer_tail",
        comparison: {
          expectedTailBytes: writer.tailLine.length,
          actualBufferBytes: actual.length,
          bytesRead: result.bytesRead,
          matches,
        },
      });
    }
  }
}
async function appendRecord(root: string, writer: CatalogWriter, record: Omit<ArchiveRecord, "catalogHash">): Promise<ArchiveRecord> {
  const previousHash = writer.records.at(-1)?.catalogHash ?? "";
  if (record.previousHash !== previousHash) {
    throw new ArchiveError("catalog_changed", {
      predicate: "catalog_previous_hash",
      comparison: { previousHashMatches: false },
    });
  }
  await assertCatalogWriterUnchanged(root, writer);
  const complete: ArchiveRecord = { ...record, catalogHash: recordHash(record) };
  const line = Buffer.from(JSON.stringify(complete) + "\n", "utf8");
  await writer.handle.writeFile(line);
  await writer.handle.sync();
  writer.stat = snapshot(await writer.handle.stat());
  if (writer.stat.size !== writer.bytes + line.length) throw new ArchiveError("catalog_write_incomplete");
  writer.bytes = writer.stat.size;
  writer.tailLine = line;
  writer.records.push(complete);
  writer.byId.set(complete.id, complete);
  writer.revisionBySource.set(complete.sourceIdentity, Math.max(writer.revisionBySource.get(complete.sourceIdentity) ?? 0, complete.revision));
  return complete;
}
async function ensureStore(root: string): Promise<void> {
  await assertNoSymlinkAncestors(root);
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new ArchiveError("unsafe_archive_root");
  await fs.mkdir(path.join(root, "objects"), { recursive: true, mode: 0o700 });
  await fs.mkdir(path.join(root, ".staging"), { recursive: true, mode: 0o700 });
}
async function checkFreeSpace(pathToCheck: string): Promise<void> {
  const stats = await fs.statfs(pathToCheck);
  const available = Number(stats.bavail) * Number(stats.bsize);
  if (!Number.isFinite(available) || available < MIN_FREE_BYTES) throw new ArchiveError("low_disk_space");
}
async function verifyRecordObjects(root: string, record: ArchiveRecord): Promise<void> {
  if (record.status !== "complete") return;
  validateId(record.id);
  if (!record.components.length) throw new ArchiveError("archive_object_missing");
  for (const component of record.components) {
    const expected = component.role === "payload" ? "payload.raw" : component.role + ".sqlite";
    if (component.archivePath !== "objects/" + record.id + "/" + expected) throw new ArchiveError("unsafe_archive_path");
    const file = rootPath(root, component.archivePath);
    await assertNoLinksBelow(root, file);
    const actual = await hashArchiveFile(file);
    if (actual.hash !== component.archiveSha256 || actual.size !== component.sizeBytes) throw new ArchiveError("archive_hash_mismatch");
  }
  if (hash(record.components.map((component) => component.archiveSha256).join("\n")) !== record.archiveSha256) {
    throw new ArchiveError("archive_hash_mismatch");
  }
}
async function probeSqlitePair(mainPath: string, walPath: string | null, tables: string[] | undefined): Promise<Record<string, number>> {
  const db = new Database(mainPath, { readonly: true, fileMustExist: true });
  try {
    db.pragma("query_only = ON");
    const integrity = db.prepare("PRAGMA quick_check").all() as Array<Record<string, string>>;
    if (integrity.length !== 1 || Object.values(integrity[0])[0] !== "ok") throw new ArchiveError("sqlite_quick_check_failed");
    const available = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((item) => item.name));
    const counts: Record<string, number> = {};
    const selectedTables = tables === undefined
      ? [...available].filter((table) => !table.startsWith("sqlite_")).sort()
      : [...new Set(tables)].sort();
    for (const table of selectedTables) {
      if (!available.has(table)) throw new ArchiveError("sqlite_table_missing");
      const quoted = "\"" + table.replaceAll("\"", "\"\"") + "\"";
      const result = db.prepare("SELECT COUNT(*) AS count FROM " + quoted).get() as { count: number } | undefined;
      if (!result || !Number.isSafeInteger(result.count) || result.count < 0) throw new ArchiveError("sqlite_count_invalid");
      counts[table] = result.count;
    }
    if (walPath) {
      const wal = await fs.lstat(walPath);
      if (!wal.isFile() || wal.isSymbolicLink()) throw new ArchiveError("sqlite_wal_invalid");
    }
    return counts;
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    throw new ArchiveError("sqlite_probe_failed");
  } finally {
    db.close();
  }
}

export function createTranscriptArchive(options: InternalOptions = {}) {
  const homeRoot = path.resolve(options.homeRoot ?? homedir());
  const archiveRoot = path.resolve(options.archiveRoot ?? archiveRootDefault());
  const cloneFile = options.cloneFile ?? cloneApfs;

  async function load(): Promise<ArchiveRecord[]> {
    return readCatalog(archiveRoot);
  }
  async function verifyRecord(record: ArchiveRecord): Promise<void> {
    await verifyRecordObjects(archiveRoot, record);
    if (record.status === "complete" && record.format === "sqlite-bundle") {
      const stage = path.join(archiveRoot, ".staging", "verify-" + randomUUID());
      const main = record.components.find((component) => component.role === "main");
      const wal = record.components.find((component) => component.role === "wal");
      if (!main) throw new ArchiveError("archive_object_missing");
      await fs.mkdir(stage, { recursive: false, mode: 0o700 });
      try {
        const mainCopy = path.join(stage, "main.sqlite");
        await cloneFile(rootPath(archiveRoot, main.archivePath), mainCopy);
        let walCopy: string | null = null;
        if (wal) {
          walCopy = path.join(stage, "main.sqlite-wal");
          await cloneFile(rootPath(archiveRoot, wal.archivePath), walCopy);
        }
        const counts = await probeSqlitePair(mainCopy, walCopy, record.sqliteTables);
        if (stableJson(counts) !== stableJson(record.sqliteTableCounts ?? {})) throw new ArchiveError("sqlite_counts_mismatch");
      } finally {
        await fs.rm(stage, { recursive: true, force: true });
      }
    }
  }
  async function verifiedStreamFor(id: string, component?: string) {
    validateId(id);
    const records = await load();
    const record = records.find((item) => item.id === id);
    if (!record || record.status !== "complete") throw new ArchiveError("archive_record_not_found");
    const selected = component ? record.components.find((item) => item.role === component) : record.components.length === 1 ? record.components[0] : undefined;
    if (!selected) throw new ArchiveError(component ? "archive_component_not_found" : "archive_component_required");
    await verifyRecord(record);
    const file = rootPath(archiveRoot, selected.archivePath);
    return { stream: createReadStream(file), sizeBytes: selected.sizeBytes, record: publicSummary(record), component: selected.role };
  }

  return {
    archiveRoot,
    async importManifest(input: unknown, importOptions: { write?: boolean; quiescentAcknowledged?: boolean } = {}) {
      const manifest = validateManifest(input, homeRoot);
      const root = sourceRoot(manifest.provider, homeRoot);
      if (await fs.lstat(root).catch(() => null)) await assertNoLinksBelow(homeRoot, root);
      const write = importOptions.write === true;
      if (write) await ensureStore(archiveRoot);
      const records: Array<{ id: string; status: CaptureStatus; reason?: string; sizeBytes: number }> = [];
      const lockPath = path.join(archiveRoot, ".import.lock");
      let lock: fs.FileHandle | undefined;
      let catalogWriter: CatalogWriter | undefined;
      if (write) {
        try { lock = await fs.open(lockPath, "wx", 0o600); }
        catch { throw new ArchiveError("archive_busy"); }
        try { catalogWriter = await openCatalogWriter(archiveRoot); }
        catch (error) {
          await lock.close();
          await fs.unlink(lockPath).catch(() => {});
          throw error;
        }
      }
      try {
      for (const descriptor of manifest.files) {
        const sourceIdentity = hash(manifest.provider + "\0" + descriptor.path);
        const base = {
          schema: RECORD_SCHEMA as typeof RECORD_SCHEMA,
          provider: manifest.provider,
          sourceIdentity,
          sourcePath: descriptor.path,
          format: descriptor.format,
          coverage: coverageFor(manifest.provider, descriptor.format),
          capturedAt: new Date().toISOString(),
          sizeBytes: 0,
          sourceSha256: "",
          archiveSha256: "",
          volumeDevice: null as string | null,
          cloneOutcome: "none" as const,
          components: [] as ArchiveComponent[],
          ...(descriptor.tables ? { sqliteTables: [...descriptor.tables].sort() } : {}),
          ...(descriptor.classificationEvidence ? { classificationEvidence: descriptor.classificationEvidence.slice(0, 1000) } : {}),
          walPresent: false,
          shmPresent: false,
        };
        let sources: Array<{ role: "payload" | "main" | "wal"; path: string; file: string; hashed?: HashedSource }> = [];
        try {
          const main = await safeSourcePath(root, descriptor.path);
          sources.push({ role: descriptor.format === "sqlite-bundle" ? "main" : "payload", path: descriptor.path, file: main });
          if (descriptor.format === "sqlite-bundle") {
            const walRelative = descriptor.walPath ?? descriptor.path + "-wal";
            const shmRelative = descriptor.shmPath ?? descriptor.path + "-shm";
            const walFile = await safeSourcePath(root, walRelative).catch((error) => {
              if (error instanceof ArchiveError && error.code === "unsafe_path") throw error;
              return null;
            });
            const shmFile = await safeSourcePath(root, shmRelative).catch((error) => {
              if (error instanceof ArchiveError && error.code === "unsafe_path") throw error;
              return null;
            });
            if (walFile) sources.push({ role: "wal", path: walRelative, file: walFile });
            base.walPresent = !!walFile;
            base.shmPresent = !!shmFile;
          }
        } catch (error) {
          if (!(error instanceof ArchiveError) || !["source_root_unavailable", "source_unavailable", "path_component_missing", "unsafe_path", "source_not_regular_file"].includes(error.code)) throw error;
          if (error.code === "unsafe_path" || error.code === "source_not_regular_file") throw error;
          if (!write) {
            records.push({ id: "ta_" + hash(sourceIdentity + ":unavailable").slice(0, 40), status: "unavailable", reason: "source_unavailable", sizeBytes: 0 });
            continue;
          }
          const writer = catalogWriter!;
          const previousHash = writer.records.at(-1)?.catalogHash ?? "";
          const revision = nextRevision(writer, sourceIdentity);
          const record = await appendRecord(archiveRoot, writer, {
            ...base, id: "ta_" + hash(sourceIdentity + ":unavailable:" + base.capturedAt).slice(0, 40),
            revision, status: "unavailable", reason: "source_unavailable", previousHash,
          });
          records.push({ id: record.id, status: record.status, reason: record.reason, sizeBytes: 0 });
          continue;
        }
        if (descriptor.format === "sqlite-bundle") {
          if (!importOptions.quiescentAcknowledged) {
            records.push({ id: "ta_" + hash(sourceIdentity + ":quiescence-required").slice(0, 40), status: "unsupported", reason: "sqlite_quiescence_required", sizeBytes: 0 });
            continue;
          }
          if (!(await sourceIsQuiescent(sources.map((item) => item.file), options))) {
            records.push({ id: "ta_" + hash(sourceIdentity + ":source-busy").slice(0, 40), status: "unsupported", reason: "sqlite_source_busy", sizeBytes: 0 });
            continue;
          }
        }
        let totalSize = 0;
        let sourceHash = "";
        let device = "";
        let sqliteTableCounts: Record<string, number> | undefined;
        try {
          for (const item of sources) {
            item.hashed = await hashPath(item.file);
            totalSize += item.hashed.stat.size;
            device = item.hashed.stat.dev;
            sourceHash += item.role + ":" + item.hashed.hash + "\n";
          }
        } catch (error) {
          if (!(error instanceof ArchiveError) || error.code !== "source_unstable") throw error;
          records.push({ id: "ta_" + hash(sourceIdentity + ":unstable:" + base.capturedAt).slice(0, 40), status: "unstable", reason: "source_changed_during_hash", sizeBytes: totalSize });
          if (write) await appendRecord(archiveRoot, catalogWriter!, {
            ...base, id: records[records.length - 1].id, revision: nextRevision(catalogWriter!, sourceIdentity), status: "unstable", reason: "source_changed_during_hash",
            sizeBytes: totalSize, previousHash: catalogWriter!.records.at(-1)?.catalogHash ?? "",
          });
          continue;
        }
        const sourceSha256 = hash(sourceHash);
        base.sizeBytes = totalSize;
        base.sourceSha256 = sourceSha256;
        base.volumeDevice = device;
        const id = makeId(manifest.provider, sourceIdentity, descriptor.format, sourceSha256);
        if (!write) {
          records.push({ id, status: "complete", sizeBytes: totalSize });
          continue;
        }
        const writer = catalogWriter!;
        const duplicate = writer.byId.get(id);
        if (duplicate && duplicate.status === "complete") {
          await verifyRecord(duplicate);
          records.push({ id, status: "complete", sizeBytes: duplicate.sizeBytes });
          continue;
        }
          await checkFreeSpace(path.dirname(archiveRoot));
          const stage = path.join(archiveRoot, ".staging", randomUUID());
          const objectPath = path.join(archiveRoot, "objects", id);
          await fs.mkdir(stage, { recursive: false, mode: 0o700 });
          let renamedToObject = false;
          try {
            const components: ArchiveComponent[] = [];
            for (let index = 0; index < sources.length; index += 1) {
              const item = sources[index];
              const hashed = item.hashed!;
              const targetName = item.role === "payload" ? "payload.raw" : item.role + ".sqlite";
              const staged = path.join(stage, targetName);
              const destinationDevice = String((await fs.stat(path.dirname(archiveRoot))).dev);
              if (destinationDevice !== hashed.stat.dev) throw new ArchiveError("cross_volume_clone_refused");
              await cloneFile(item.file, staged);
              await fs.chmod(staged, 0o444);
              if (options.afterClone) await options.afterClone(item.file);
              const sourceNow = snapshot(await fs.lstat(item.file));
              if (!sameSnapshot(sourceNow, hashed.stat)) throw new ArchiveError("source_unstable");
              const archived = await hashArchiveFile(staged);
              if (archived.hash !== hashed.hash || archived.size !== hashed.stat.size) throw new ArchiveError("clone_mismatch");
              components.push({
                role: item.role, sourcePath: item.path,
                sourceStat: {
                  device: hashed.stat.dev, inode: hashed.stat.ino, sizeBytes: hashed.stat.size,
                  mtimeNs: hashed.stat.mtimeNs, ctimeNs: hashed.stat.ctimeNs,
                },
                archivePath: "objects/" + id + "/" + targetName,
                sizeBytes: archived.size, sourceSha256: hashed.hash, archiveSha256: archived.hash,
              });
            }
            if (descriptor.format === "sqlite-bundle") {
              const walComponent = components.find((component) => component.role === "wal");
              const probeDir = path.join(stage, "probe");
              await fs.mkdir(probeDir, { mode: 0o700 });
              const probeMain = path.join(probeDir, "main.sqlite");
              await cloneFile(path.join(stage, "main.sqlite"), probeMain);
              let probeWal: string | null = null;
              if (walComponent) {
                probeWal = probeMain + "-wal";
                await cloneFile(path.join(stage, "wal.sqlite"), probeWal);
              }
              sqliteTableCounts = await probeSqlitePair(probeMain, probeWal, descriptor.tables);
              await fs.rm(probeDir, { recursive: true, force: true });
            }
            const archiveSha256 = hash(components.map((item) => item.archiveSha256).join("\n"));
            await fs.mkdir(path.dirname(objectPath), { recursive: true, mode: 0o700 });
            await fs.rename(stage, objectPath);
            renamedToObject = true;
            await fs.chmod(objectPath, 0o555);
            const revision = nextRevision(writer, sourceIdentity);
            const previousHash = writer.records.at(-1)?.catalogHash ?? "";
            const completeBase: Omit<ArchiveRecord, "catalogHash"> = {
              ...base, id, revision, status: "complete", sizeBytes: totalSize, sourceSha256,
              archiveSha256, cloneOutcome: "apfs-clone", components, previousHash,
              ...(sqliteTableCounts ? { sqliteTableCounts } : {}),
            };
            const record = await appendRecord(archiveRoot, writer, completeBase);
            records.push({ id: record.id, status: record.status, sizeBytes: record.sizeBytes });
          } catch (error) {
            await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
            if (renamedToObject && !writer.byId.has(id)) {
              await fs.chmod(objectPath, 0o700).catch(() => {});
              await fs.rm(objectPath, { recursive: true, force: true }).catch(() => {});
            }
            if (error instanceof ArchiveError && ["source_unstable", "clone_mismatch"].includes(error.code)) {
              const unstable: Omit<ArchiveRecord, "catalogHash"> = {
                ...base, id: "ta_" + hash(sourceIdentity + ":unstable:" + randomUUID()).slice(0, 40),
                revision: nextRevision(writer, sourceIdentity),
                status: "unstable", reason: error.code, sizeBytes: totalSize, sourceSha256, previousHash: writer.records.at(-1)?.catalogHash ?? "",
              };
              const record = await appendRecord(archiveRoot, writer, unstable);
              records.push({ id: record.id, status: record.status, reason: record.reason, sizeBytes: record.sizeBytes });
              continue;
            }
            if (error instanceof ArchiveError && [
              "clone_failed", "low_disk_space", "cross_volume_clone_refused", "sqlite_probe_failed",
              "sqlite_table_missing", "sqlite_quick_check_failed", "sqlite_count_invalid", "sqlite_wal_invalid",
            ].includes(error.code)) {
              const unsupported: Omit<ArchiveRecord, "catalogHash"> = {
                ...base, id: "ta_" + hash(sourceIdentity + ":unsupported:" + randomUUID()).slice(0, 40),
                revision: nextRevision(writer, sourceIdentity),
                status: "unsupported", reason: error.code, sizeBytes: totalSize, sourceSha256, previousHash: writer.records.at(-1)?.catalogHash ?? "",
              };
              const record = await appendRecord(archiveRoot, writer, unsupported);
              records.push({ id: record.id, status: record.status, reason: record.reason, sizeBytes: totalSize });
              continue;
            }
            throw error;
          }
      }
      } finally {
        await catalogWriter?.handle.close();
        if (lock) {
          await lock.close();
          await fs.unlink(lockPath).catch(() => {});
        }
      }
      return {
        mode: write ? "written" as const : "dry-run" as const,
        provider: manifest.provider,
        inventoryCount: manifest.files.length + (manifest.exclusions?.length ?? 0),
        excludedCount: manifest.exclusions?.length ?? 0,
        records,
      };
    },
    async listArchive(input: { limit?: number; cursor?: string } = {}) {
      const limit = Math.max(1, Math.min(MAX_PAGE_SIZE, Math.trunc(input.limit ?? 50)));
      const offset = input.cursor === undefined ? 0 : Number(input.cursor);
      if (!Number.isSafeInteger(offset) || offset < 0) throw new ArchiveError("invalid_cursor");
      const records = await load();
      const page = records.slice(offset, offset + limit).map(publicSummary);
      const next = offset + limit < records.length ? String(offset + limit) : null;
      return { records: page, nextCursor: next, total: records.length };
    },
    async readArchiveRange(input: { id: string; component?: string; start?: number; length?: number }) {
      validateId(input.id);
      const records = await load();
      const record = records.find((item) => item.id === input.id);
      if (!record || record.status !== "complete") throw new ArchiveError("archive_record_not_found");
      const components = record.components;
      let component = input.component ? components.find((item) => item.role === input.component) : components.length === 1 ? components[0] : undefined;
      if (!component) throw new ArchiveError(input.component ? "archive_component_not_found" : "archive_component_required");
      const start = input.start ?? 0;
      const length = input.length ?? Math.min(MAX_API_RANGE_BYTES, Math.max(0, component.sizeBytes - start));
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || start < 0 || length < 0 ||
          length > MAX_API_RANGE_BYTES || start + length > component.sizeBytes) throw new ArchiveError("invalid_range");
      const file = rootPath(archiveRoot, component.archivePath);
      await verifyRecord(record);
      const stat = await fs.lstat(file);
      const stream = length === 0 ? Readable.from([]) : createReadStream(file, { start, end: start + length - 1 });
      return { stream, sizeBytes: component.sizeBytes, start, length, record: publicSummary(record), component: component.role, empty: length === 0, fileSize: stat.size };
    },
    async exportArchiveToPath(input: { id: string; component?: string; output: string }) {
      const outputPath = path.resolve(input.output);
      const parent = path.dirname(outputPath);
      const parentStat = await fs.stat(parent);
      if (!parentStat.isDirectory()) throw new ArchiveError("export_directory_required");
      const target = await fs.lstat(outputPath).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (target) throw new ArchiveError("export_output_exists");
      const verified = await verifiedStreamFor(input.id, input.component);
      const temporary = path.join(parent, "." + path.basename(outputPath) + "." + randomUUID() + ".partial");
      const outputHandle = await fs.open(temporary, "wx", 0o600);
      const digest = createHash("sha256");
      let size = 0;
      let closed = false;
      try {
        for await (const chunk of verified.stream) {
          const buffer = chunk as Buffer;
          digest.update(buffer);
          size += buffer.length;
          await outputHandle.writeFile(buffer);
          if (options.afterExportChunk) await options.afterExportChunk(outputPath, size);
        }
        await outputHandle.sync();
        await outputHandle.close();
        closed = true;
        const expectedHash = verified.record.components.find((item) => item.role === verified.component)?.archiveSha256;
        if (size !== verified.sizeBytes) throw new ArchiveError("export_size_mismatch");
        const exportHash = digest.copy().digest("hex");
        if (!expectedHash || exportHash !== expectedHash) throw new ArchiveError("export_hash_mismatch");
        try { await fs.link(temporary, outputPath); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new ArchiveError("export_output_exists");
          throw new ArchiveError("export_publish_failed");
        }
        await fs.unlink(temporary);
        return { id: input.id, component: verified.component, sizeBytes: size, sha256: exportHash, exported: true };
      } catch (error) {
        if (!closed) await outputHandle.close().catch(() => {});
        await fs.unlink(temporary).catch(() => {});
        throw error;
      }
    },
    async verifyArchive(): Promise<VerifySummary> {
      const records = await load();
      const invalid: VerifySummary["invalid"] = [];
      let checked = 0;
      let nonComplete = 0;
      for (const record of records) {
        if (record.status !== "complete") { nonComplete += 1; continue; }
        checked += 1;
        try { await verifyRecord(record); }
        catch (error) { invalid.push({ id: record.id, reason: error instanceof ArchiveError ? error.code : "verification_failed" }); }
      }
      return { ok: invalid.length === 0, checked, invalid, nonComplete };
    },
    async verifiedStream(id: string, component?: string) {
      return verifiedStreamFor(id, component);
    },
  };
}

export async function readManifestFile(filePath: string): Promise<unknown> {
  const stat = await fs.lstat(filePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024 * 1024) throw new ArchiveError("invalid_manifest_file");
  try { return JSON.parse(await fs.readFile(filePath, "utf8")) as unknown; }
  catch { throw new ArchiveError("invalid_manifest_json"); }
}

export async function runTranscriptArchiveCli(argv = process.argv.slice(2)): Promise<number> {
  const [command, ...args] = argv;
  const valueFor = (name: string): string | undefined => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  try {
    const service = createTranscriptArchive();
    if (command === "import") {
      const manifestPath = valueFor("--manifest");
      if (!manifestPath) throw new ArchiveError("manifest_required");
      const manifest = await readManifestFile(path.resolve(manifestPath));
      const result = await service.importManifest(manifest, {
        write: args.includes("--write"),
        quiescentAcknowledged: args.includes("--quiescent-ack"),
      });
      process.stdout.write(JSON.stringify(result) + "\n");
      return result.records.some((record) => record.status !== "complete") ? 2 : 0;
    }
    if (command === "verify") {
      const result = await service.verifyArchive();
      process.stdout.write(JSON.stringify(result) + "\n");
      return result.ok ? 0 : 2;
    }
    if (command === "list") {
      const result = await service.listArchive({ limit: Number(valueFor("--limit") ?? 50), cursor: valueFor("--cursor") });
      process.stdout.write(JSON.stringify(result) + "\n");
      return 0;
    }
    if (command === "export") {
      const id = valueFor("--id");
      const output = valueFor("--output");
      const component = valueFor("--component");
      if (!id || !output) throw new ArchiveError("export_arguments_required");
      const result = await service.exportArchiveToPath({ id, component, output });
      process.stdout.write(JSON.stringify(result) + "\n");
      return 0;
    }
    throw new ArchiveError("usage: import|verify|list|export");
  } catch (error) {
    const output: { error: string; details?: ArchiveErrorDetails } = {
      error: error instanceof ArchiveError ? error.code : "archive_operation_failed",
    };
    if (error instanceof ArchiveError && error.details) output.details = error.details;
    process.stderr.write(JSON.stringify(output) + "\n");
    return 2;
  }
}

// Internal indexing only. Never expose physical paths through the archive API.
export async function archiveInputs(){
 const root=archiveRootDefault()
 const records=await readCatalog(root)
 return records.filter(r=>r.status==="complete"&&r.format==="jsonl"&&r.components.length===1&&r.components[0].role==="payload").map(r=>({
   id:r.id,provider:r.provider,revision:r.revision,capturedAt:r.capturedAt,size:r.components[0].sizeBytes,digest:r.components[0].archiveSha256,
   async verifiedPath(){await verifyRecordObjects(root,r);return rootPath(root,r.components[0].archivePath)}
 }))
}
