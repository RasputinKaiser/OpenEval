import fs from "node:fs";
import path from "node:path";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import { serialize, deserialize } from "node:v8";
import { gzipSync, gunzipSync } from "node:zlib";
import { ROOT } from "../config";
import { storageCapacity } from "../storage-capacity";
import { PARSER_VERSION } from "../live-cache";

type Kind = "parser" | "view" | "landing" | "observation" | "ranks" | "blocks" | "scores";
const prefix = (kind: Kind) => (kind === "parser" ? "" : kind + "-");
const capacity = (kind: Kind) =>
  (kind === "blocks" ? 0.0625 : kind === "scores" ? 2 : kind === "ranks" ? 0.125 : kind === "observation" ? 8 : kind === "landing" ? 4 : kind === "view" ? 32 : 9) * 1024 ** 2;
const dir = path.join(ROOT, "data", "parser-checkpoints");
const secret = path.join(dir, ".key");

const name = (key: string) =>
  createHash("sha256")
    .update(JSON.stringify([1, PARSER_VERSION, process.versions.v8, key]))
    .digest("hex");
export const checkpointStats = { restored: 0, written: 0, errors: 0 };
function keyBytes(create: boolean) {
  if (create) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const folder = fs.lstatSync(dir);
  if (!folder.isDirectory() || folder.mode & 0o077) throw Error();
  if (create && !fs.existsSync(secret))
    fs.writeFileSync(secret, randomBytes(32), { flag: "wx", mode: 0o600 });
  const stat = fs.lstatSync(secret);
  if (!stat.isFile() || stat.size !== 32 || stat.mode & 0o077) throw Error();
  return fs.readFileSync(secret);
}
export function restoreCheckpoint(key: string, kind: Kind = "parser") {
  const limit = capacity(kind);
  const id = prefix(kind) + name(key);
  const file = path.join(dir, id);
  try {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > limit) return;
    const bytes = fs.readFileSync(file);
    const cipher = createDecipheriv(
      "aes-256-gcm",
      keyBytes(false),
      bytes.subarray(0, 12),
    );
    cipher.setAAD(Buffer.from(id));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return deserialize(
      gunzipSync(
        Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]),
        { maxOutputLength: limit },
      ),
    );
  } catch {
    checkpointStats.errors++;
  }
}
export function persistCheckpoint(
  key: string,
  entry: unknown,
  kind: Kind = "parser",
) {
  const id = prefix(kind) + name(key);
  const nonce = randomBytes(12);
  const tmp = path.join(dir, id + "." + nonce.toString("hex"));
  try {
    if (storageCapacity()?.low) return;
    const cipher = createCipheriv("aes-256-gcm", keyBytes(true), nonce);
    cipher.setAAD(Buffer.from(id));
    const raw = serialize(entry);
    if (raw.length > capacity(kind)) return;
    const data = Buffer.concat([
      cipher.update(gzipSync(raw, { level: 1 })),
      cipher.final(),
    ]);
    fs.writeFileSync(tmp, Buffer.concat([nonce, cipher.getAuthTag(), data]), {
      flag: "wx",
      mode: 0o600,
    });
    fs.renameSync(tmp, path.join(dir, id));
    if (kind === "parser") checkpointStats.written++;
    let total = 0;
    // Reserve a small independent budget so partition writes cannot evict the landing views.
    const pattern = new RegExp("^" + prefix(kind) + "[a-f0-9]{64}$");
    const files = fs
      .readdirSync(dir)
      .filter((f) => pattern.test(f))
      .map((f) => {
        const file = path.join(dir, f);
        return { file, stat: fs.lstatSync(file) };
      })
      .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
    files.forEach(({ file, stat }, i) => {
      total += stat.size;
      if (
        i >= (kind === "scores" ? 8 : kind === "ranks" ? 32 : kind === "observation" ? 1 : kind === "landing" ? 6 : 128) ||
        total > (kind === "blocks" ? 2 : kind === "scores" ? 8 : kind === "ranks" ? 2 : kind === "observation" ? 9 : kind === "landing" ? 8 : 64) * 1024 ** 2
      )
        fs.unlinkSync(file);
    });
    return true;
  } catch {
    checkpointStats.errors++;
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
}
