import { createHash } from "node:crypto";
import { unpack, type DeepRow } from "./depth";

// A missing four-character sequence proves that a literal cannot occur.
// A collision can only force an extra scan. Semantic candidates bypass this
// filter. Cache fingerprints, never plaintext, across queries in one worker.
function gram(s: string, i: number) {
  return (
    Math.imul(
      ((s.charCodeAt(i) * 257 + s.charCodeAt(i + 1)) * 257 +
        s.charCodeAt(i + 2)) *
        257 +
        s.charCodeAt(i + 3),
      0x9e3779b1,
    ) >>> 0
  );
}
export function fingerprint(rows: DeepRow[]) {
  const length = rows.reduce((n, r) => n + r.text.length, 0);
  const bytes = Math.min(
    262144,
    Math.max(128, 2 ** Math.ceil(Math.log2(length / 2))),
  );
  const bits = new Uint8Array(bytes);
  for (const row of rows) {
    const s = row.text.toLowerCase();
    for (let i = 0; i <= s.length - 4; i++) {
      const g = gram(s, i);
      bits[(g >>> 3) & (bytes - 1)] |= 1 << (g & 7);
    }
  }
  return bits;
}
export function possible(bits: Uint8Array, terms: string[]) {
  for (const word of terms)
    for (let i = 0; i <= word.length - 4; i++) {
      const g = gram(word, i);
      if (!(bits[(g >>> 3) & (bits.length - 1)] & (1 << (g & 7)))) return false;
    }
  return true;
}
const filters = new Map<
  string,
  { bits: Uint8Array; first: number; last: number; compact?:boolean }
>();
let used = 0;
let budget=32*1024**2;
export function filterBytes(){return used;}
export function resizeFilters(limit:number){
  budget=Math.max(0,limit);
  for(const [key,f] of filters){
    if(used<=budget)break;
    if(f.compact)continue;
    const smaller=fold(f);
    filters.set(key,smaller);
    used-=f.bits.length-smaller.bits.length;
  }
  for(const [key,f] of filters){
    if(used<=budget)break;
    filters.delete(key);used-=f.bits.length;
  }
}
export function excluded(key: string, terms: string[], neighbors: number[]) {
  const old = filters.get(key);
  return (
    !!old &&
    terms.length > 0 &&
    !possible(old.bits, terms) &&
    !neighbors.some((n) => n >= old.first && n <= old.last)
  );
}
type FilterPayload = Buffer | (() => Buffer | undefined);
function loadFilter(key: string, payload?: FilterPayload) {
  let old = filters.get(key);
  if (!old && payload) {
    const bytes = typeof payload === "function" ? payload() : payload;
    if (bytes) old = restoreFilter(bytes, key);
    if(old)installFilter(key,fold(old));
  }
  return old;
}
export function warmFilter(body: Buffer, aad: string, payload?: Buffer) {
  const key = filterKey(body, aad);
  loadFilter(key, payload);
  return key;
}
export function candidates(
  body: Buffer,
  aad: string,
  terms: string[],
  neighbors: number[],
  payload?: FilterPayload,
  remember?: (key: string) => void,
  lookup?: () => DeepRow[] | undefined,
) {
  if (!terms.length) return unpack(body, aad);
  const key = filterKey(body, aad);
  remember?.(key);
  const old = loadFilter(key, payload);
  if (
    old &&
    terms.length &&
    !possible(old.bits, terms) &&
    !neighbors.some((n) => n >= old.first && n <= old.last)
  )
    return [];
  const indexed = lookup?.();
  if (indexed) return indexed;
  const rows = unpack(body, aad);
  if (!old && rows.length && used < budget && filters.size < 10000) {
    const bits = fingerprint(rows);
    installFilter(key,fold({bits,first:rows[0].turn,last:rows[rows.length-1].turn}));
  }
  return rows;
}

import type Database from "better-sqlite3";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { encrypt, decrypt } from "./capture";
import { storageCapacity } from "../storage-capacity";

// Reuse authenticated filters after worker retirement. Triggers also invalidate
// derived entries when a chunk is repaired in place under the same revision.
export function maintainFilters(db: Database.Database, limit = 256) {
  db.exec(`CREATE TABLE IF NOT EXISTS gram_filters(
    rev TEXT, seq INTEGER, payload BLOB NOT NULL, PRIMARY KEY(rev,seq)
  ) WITHOUT ROWID;
  CREATE TRIGGER IF NOT EXISTS gram_forget AFTER DELETE ON chunks BEGIN
    DELETE FROM gram_filters WHERE rev=OLD.rev AND seq=OLD.seq;
  END;
  CREATE TRIGGER IF NOT EXISTS gram_change AFTER UPDATE ON chunks BEGIN
    DELETE FROM gram_filters WHERE rev=OLD.rev AND seq=OLD.seq;
  END;`);
  const pending = db
    .prepare(
      "SELECT rev,seq FROM chunks c WHERE NOT EXISTS(SELECT 1 FROM gram_filters f WHERE f.rev=c.rev AND f.seq=c.seq) LIMIT ?",
    )
    .all(limit) as { rev: string; seq: number }[];
  const read = db
    .prepare("SELECT body FROM chunks WHERE rev=? AND seq=?")
    .pluck();
  const put = db.prepare(
    "INSERT OR IGNORE INTO gram_filters SELECT rev,seq,? FROM chunks WHERE rev=? AND seq=? AND body=?",
  );
  let n = 0;
  for (const { rev, seq } of pending) {
    if (n % 32 === 0 && storageCapacity()?.low) break;
    const body = read.get(rev, seq) as Buffer | undefined;
    if (!body) continue;
    const aad = rev + "/" + seq;
    const rows = unpack(body, aad);
    if (!rows.length) continue;
    const bits = fingerprint(rows);
    const header = Buffer.alloc(8);
    header.writeUInt32LE(rows[0].turn);
    header.writeUInt32LE(rows[rows.length - 1].turn, 4);
    const payload = encrypt(
      deflateRawSync(Buffer.concat([header, bits]), { level: 1 }).toString(
        "base64",
      ),
      filterKey(body, aad),
    );
    n += put.run(payload, rev, seq, body).changes;
  }
  return n;
}
function filterKey(body: Buffer, aad: string) {
  return (
    "grams-v1/" + aad + ":" + createHash("sha256").update(body).digest("hex")
  );
}
function restoreFilter(payload: Buffer, key: string) {
  try {
    const bytes = inflateRawSync(Buffer.from(decrypt(payload, key), "base64"), {
      maxOutputLength: 262152,
    });
    if (bytes.length < 136) return;
    return {
      first: bytes.readUInt32LE(),
      last: bytes.readUInt32LE(4),
      bits: bytes.subarray(8),
    };
  } catch {
    return;
  }
}

// OR-folding a power-of-two filter can create extra candidates but cannot
// remove a possible match. Actual text is always checked by the reader.
type FilterRow={bits:Uint8Array;first:number;last:number;compact?:boolean};
function fold(row:FilterRow):FilterRow{
  if(row.compact)return row;
  const bits=Buffer.alloc(Math.max(32,row.bits.length>>>2));
  for(let i=0;i<row.bits.length;i++)bits[i&(bits.length-1)]|=row.bits[i];
  return {...row,bits,compact:true};
}
export function compactFilter(key:string){
  const row=filters.get(key);
  return row&&fold(row);
}
export function recoverFilter(key:string,read:()=>Buffer|undefined){
  loadFilter(key, read);
}
export function installFilter(key:string,row:NonNullable<ReturnType<typeof compactFilter>>){
  if(filters.has(key)||filters.size>=10000||used+row.bits.length>budget)return;
  filters.set(key,row);
  used+=row.bits.length;
}
