// Offline sidecars. Each gzip member can be read independently. A hashed JSON
// index and fixed footer permit seeks without scanning the compressed stream.
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";

const MAGIC = Buffer.from("OEPACK01");
const FOOTER = MAGIC.length + 4 + 32;
const BLOCK = 256 * 1024;
const MAX_BLOCKS = 100_000;
const MAX_INDEX = 12 * 1024 * 1024;
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest();
type Index = { bytes: number; sha256: string; blocks: [number, string][] };
type Reader = (offset: number, length: number) => Buffer;

function input<T>(file: string, run: (read: Reader, size: number) => T) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    const size = Number(before.size);
    if (!before.isFile() || !Number.isSafeInteger(size)) throw Error("Expected a regular file");
    const result = run((offset, length) => {
      const buffer = Buffer.alloc(length);
      for (let done = 0; done < length;) {
        const n = fs.readSync(fd, buffer, done, length - done, offset + done);
        if (!n) throw Error("Unexpected EOF");
        done += n;
      }
      return buffer;
    }, size);
    const after = fs.fstatSync(fd, { bigint: true });
    if (before.size !== after.size || before.ctimeNs !== after.ctimeNs || before.mtimeNs !== after.mtimeNs)
      throw Error("Input changed during read");
    return result;
  } finally { fs.closeSync(fd); }
}

// Publish only after verification, without ever replacing an existing path.
function output<T>(dest: string, run: (write: (chunk: Buffer) => void, temp: string) => T) {
  const temp = path.join(path.dirname(dest), ".oepack-" + randomUUID());
  const fd = fs.openSync(temp, "wx", 0o600);
  try {
    const result = run(chunk => {
      for (let done = 0; done < chunk.length;) {
        const n = fs.writeSync(fd, chunk, done, chunk.length - done);
        if (!n) throw Error("Short write");
        done += n;
      }
    }, temp);
    fs.fsyncSync(fd);
    fs.linkSync(temp, dest);
    return result;
  } finally {
    try { fs.closeSync(fd); } finally { fs.unlinkSync(temp); }
  }
}

function encode(read: Reader, bytes: number, write: (chunk: Buffer) => void) {
  if (bytes > MAX_BLOCKS * BLOCK) throw Error("Input exceeds pack limit");
  const digest = createHash("sha256");
  const blocks: Index["blocks"] = [];
  let end = 0;
  for (let pos = 0; pos < bytes; pos += BLOCK) {
    const raw = read(pos, Math.min(BLOCK, bytes - pos));
    digest.update(raw);
    const chunk = gzipSync(raw);
    write(chunk);
    end += chunk.length;
    blocks.push([end, hash(chunk).toString("hex")]);
  }
  const index = { bytes, sha256: digest.digest("hex"), blocks };
  const json = Buffer.from(JSON.stringify(index));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(json.length);
  write(json);
  write(Buffer.concat([hash(json), length, MAGIC]));
  return index.sha256;
}

function decode(read: Reader, size: number, write: (chunk: Buffer) => void, offset = 0, length?: number) {
  if (size < FOOTER) throw Error("Truncated pack");
  const footer = read(size - FOOTER, FOOTER);
  const n = footer.readUInt32LE(32);
  const end = size - FOOTER - n;
  if (!footer.subarray(36).equals(MAGIC) || n > MAX_INDEX || end < 0) throw Error("Invalid footer");
  const json = read(end, n);
  if (!hash(json).equals(footer.subarray(0, 32))) throw Error("Index checksum mismatch");
  const { bytes, sha256, blocks }: Index = JSON.parse(json.toString());
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > BLOCK * MAX_BLOCKS ||
      typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256) ||
      !Array.isArray(blocks) || blocks.length !== Math.ceil(bytes / BLOCK)) throw Error("Invalid index");
  let previous = 0;
  for (const [next, checksum] of blocks) {
    if (!Number.isSafeInteger(next) || next <= previous || next - previous > BLOCK * 2 ||
        typeof checksum !== "string" || !/^[a-f0-9]{64}$/.test(checksum)) throw Error("Invalid block");
    previous = next;
  }
  if (previous !== end) throw Error("Invalid payload size");
  length ??= bytes - offset;
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > bytes)
    throw Error("Invalid range");
  const full = offset === 0 && length === bytes;
  const digest = createHash("sha256");
  let blocksRead = 0;
  for (let i = Math.floor(offset / BLOCK); length && i * BLOCK < offset + length; i++) {
    const start = i ? blocks[i - 1][0] : 0;
    const [stop, checksum] = blocks[i];
    const chunk = read(start, stop - start);
    if (hash(chunk).toString("hex") !== checksum) throw Error("Block checksum mismatch");
    const raw = gunzipSync(chunk, { maxOutputLength: BLOCK });
    const pos = i * BLOCK;
    if (raw.length !== Math.min(BLOCK, bytes - pos)) throw Error("Invalid decoded size");
    if (full) digest.update(raw);
    write(raw.subarray(Math.max(0, offset - pos), offset + length - pos));
    blocksRead++;
  }
  if (full && digest.digest("hex") !== sha256) throw Error("Payload checksum mismatch");
  return { bytes, packedBytes: size, sha256, offset, length, blocksRead, full };
}

export function verifyPack(file: string, source?: string) {
  const report = input(file, (read, size) => decode(read, size, () => {}));
  if (source !== undefined) input(source, (read, size) => {
    if (size !== report.bytes) throw Error("Source size mismatch");
    const digest = createHash("sha256");
    for (let i = 0; i < size; i += BLOCK) digest.update(read(i, Math.min(size - i, BLOCK)));
    if (digest.digest("hex") !== report.sha256) throw Error("Source checksum mismatch");
  });
  return { ...report, comparedSource: source !== undefined };
}

function savings(bytes: number, packedBytes: number) {
  return { logicalReductionBytes: bytes - packedBytes, physicalSavingsBytes: null,
    storageNote: "Keeping both adds a sidecar. APFS clones may share extents. Reclaimable bytes are unknown." };
}

export function packFile(source: string, dest: string) {
  return output(dest, (write, temp) => {
    const expected = input(source, (read, size) => encode(read, size, write));
    const result = verifyPack(temp);
    if (expected !== result.sha256) throw Error("Round trip mismatch");
    return { ...result, ...savings(result.bytes, result.packedBytes) };
  });
}

export function extractPack(file: string, dest: string, offset = 0, length?: number) {
  return output(dest, write => input(file, (read, size) => decode(read, size, write, offset, length)));
}

// Keep even incompressible samples bounded. No temporary files or catalog changes.
export function benchmarkPack(file: string) {
  return input(file, (read, sourceBytes) => {
    const bytes = Math.min(sourceBytes, 8 * 1024 * 1024);
    const chunks: Buffer[] = [];
    const start = performance.now();
    const expected = encode(read, bytes, chunk => chunks.push(chunk));
    const data = Buffer.concat(chunks);
    const encoded = performance.now();
    const reader: Reader = (pos, len) => data.subarray(pos, pos + len);
    const report = decode(reader, data.length, () => {});
    if (report.sha256 !== expected) throw Error("Round trip mismatch");
    const verified = performance.now();
    const offset = Math.floor(bytes / 2);
    const length = Math.min(4096, bytes - offset);
    const slice: Buffer[] = [];
    const seek = decode(reader, data.length, chunk => slice.push(chunk), offset, length);
    const sought = performance.now();
    if (!Buffer.concat(slice).equals(read(offset, length))) throw Error("Seek mismatch");
    return { sourceBytes, prefixBytes: bytes, packedBytes: data.length, ...savings(bytes, data.length),
      encodeMs: encoded - start, verifyMs: verified - encoded, memorySeekMs: sought - verified,
      seekBytes: length, seekBlocks: seek.blocksRead, roundTripVerified: true };
  });
}
