import type Database from "better-sqlite3";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { encrypt, decrypt } from "./capture";
import { unpack, type DeepRow } from "./depth";
import { fingerprint, possible } from "./prefilter";
import { storageCapacity } from "../storage-capacity";

type Entry = { turn: number; bits: Buffer };
const id = (rev: string, seq: number, tag: Buffer) =>
  "turn-v1/" + rev + "/" + seq + "/" + tag.toString("hex");
const encode = (b: Buffer, aad: string) =>
  encrypt(deflateRawSync(b, { level: 3 }).toString("base64"), aad);
const decode = (b: Buffer, aad: string) =>
  inflateRawSync(Buffer.from(decrypt(b, aad), "base64"), {
    maxOutputLength: 32 * 1024 * 1024,
  });

// A separate accelerator keeps the original authenticated chunks usable by
// older readers. Only large chunks justify the extra directory and row copies.
export function maintainTurns(db: Database.Database, limit = 40) {
  db.exec(`CREATE TABLE IF NOT EXISTS turn_maps(rev TEXT,seq INTEGER,body BLOB,PRIMARY KEY(rev,seq)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS turn_pages(rev TEXT,turn INTEGER,seq INTEGER,body BLOB,PRIMARY KEY(rev,turn)) WITHOUT ROWID;
 CREATE TRIGGER IF NOT EXISTS drop_turn_pages AFTER DELETE ON chunks BEGIN
 DELETE FROM turn_maps WHERE rev=OLD.rev AND seq=OLD.seq;
 DELETE FROM turn_pages WHERE rev=OLD.rev AND seq=OLD.seq; END;
 CREATE TRIGGER IF NOT EXISTS change_turn_pages AFTER UPDATE ON chunks BEGIN
 DELETE FROM turn_maps WHERE rev=OLD.rev AND seq=OLD.seq;
 DELETE FROM turn_pages WHERE rev=OLD.rev AND seq=OLD.seq; END;`);
  const pending = db
    .prepare(
      "SELECT rev,seq FROM chunks c WHERE length(body)>4096 AND NOT EXISTS(SELECT 1 FROM turn_maps m WHERE m.rev=c.rev AND m.seq=c.seq) LIMIT ?",
    )
    .all(limit) as { rev: string; seq: number }[];
  const read = db
    .prepare("SELECT body FROM chunks WHERE rev=? AND seq=?")
    .pluck();
  const put = db.prepare(
    "INSERT OR IGNORE INTO turn_maps SELECT rev,seq,? FROM chunks WHERE rev=? AND seq=? AND body=?",
  );
  const page = db.prepare("INSERT OR REPLACE INTO turn_pages VALUES(?,?,?,?)");
  let n = 0;
  for (const { rev, seq } of pending) {
    if (storageCapacity()?.low) break;
    const body = read.get(rev, seq) as Buffer | undefined;
    if (!body) continue;
    const key = id(rev, seq, body.subarray(0, 28));
    const rows = unpack(body, rev + "/" + seq);
    const parts: Buffer[] = [];
    const pages = rows.map((r) => {
      const original = fingerprint([r]);
      const bits = Buffer.alloc(
        Math.min(4096, Math.max(32, original.length >> 2)),
      );
      for (let i = 0; i < original.length; i++)
        bits[i % bits.length] |= original[i];
      const header = Buffer.alloc(6);
      header.writeUInt32LE(r.turn);
      header.writeUInt16LE(bits.length, 4);
      parts.push(header, bits);
      return encode(Buffer.from(JSON.stringify(r)), key + "/" + r.turn);
    });
    const map = encode(Buffer.concat(parts), key);
    db.transaction(() => {
      if (!put.run(map, rev, seq, body).changes) return;
      rows.forEach((r, i) => page.run(rev, r.turn, seq, pages[i]));
      n++;
    })();
  }
  return n;
}
function restore(body: Buffer, key: string) {
  const bytes = decode(body, key),
    entries: Entry[] = [];
  for (let i = 0; i < bytes.length;) {
    const turn = bytes.readUInt32LE(i),
      size = bytes.readUInt16LE(i + 4);
    i += 6;
    if (!size || i + size > bytes.length) throw Error("Invalid turn directory");
    entries.push({ turn, bits: bytes.subarray(i, i + size) });
    i += size;
  }
  return entries;
}
export function turnReader(db: Database.Database) {
  if (
    !db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='turn_maps'",
      )
      .get()
  )
    return;
  const maps = db
    .prepare("SELECT body FROM turn_maps WHERE rev=? AND seq=?")
    .pluck();
  const pages = db
    .prepare("SELECT body FROM turn_pages WHERE rev=? AND turn=? AND seq=?")
    .pluck();
  const cache = new Map<string, Entry[]>();
  let size = 0;
  return (
    rev: string,
    seq: number,
    body: Buffer,
    terms: string[],
    near: number[],
  ) => {
    if (body.length <= 4096) return;
    const key = id(rev, seq, body.subarray(0, 28));
    try {
      let entries = cache.get(key);
      if (!entries) {
        const map = maps.get(rev, seq) as Buffer | undefined;
        if (!map) return;
        entries = restore(map, key);
        const bytes = entries.reduce((n, e) => n + e.bits.length + 96, 0);
        if (size + bytes < 12 * 1024 * 1024) {
          cache.set(key, entries);
          size += bytes;
        }
      }
      const hits: DeepRow[] = [];
      for (const e of entries) {
        if (!possible(e.bits, terms) && !near.includes(e.turn)) continue;
        const page = pages.get(rev, e.turn, seq) as Buffer | undefined;
        if (!page) return;
        const row = JSON.parse(
          decode(page, key + "/" + e.turn).toString(),
        ) as DeepRow;
        if (row.turn !== e.turn) return;
        hits.push(row);
      }
      return hits;
    } catch {
      return;
    }
  };
}
export function seekPage(db: Database.Database, rev: string, turn: number) {
  try {
    const hit = db
      .prepare(
        "SELECT p.body,p.seq,substr(c.body,1,28) tag FROM turn_pages p JOIN chunks c ON c.rev=p.rev AND c.seq=p.seq WHERE p.rev=? AND p.turn=?",
      )
      .get(rev, turn) as { body: Buffer; seq: number; tag: Buffer } | undefined;
    if (hit) {
      const row = JSON.parse(
        decode(hit.body, id(rev, hit.seq, hit.tag) + "/" + turn).toString(),
      ) as DeepRow;
      if (row.turn === turn) return row;
    }
  } catch {
    /* Older or incomplete index. */
  }
}
