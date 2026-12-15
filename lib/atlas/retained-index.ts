import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { retainedSources } from "../mining/store";
import { archiveInputs } from "../transcript-archive";
import { storageCapacity } from "../storage-capacity";
import { readFileLineRecords } from "../live/util";
import { pack, readDeep } from "./depth";
import { passageIndex } from "./passage-index";
import { maintainFilters } from "./prefilter";
import { maintainTurns } from "./turn-index";
import { embedDepth } from "./semantic";

export function retainedDB(file: string = retainedSources.archive.file) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new Database(file, { timeout: 2000 });
  fs.chmodSync(file, 0o600);
  db.pragma("journal_mode=WAL");
  db.exec(`CREATE TABLE IF NOT EXISTS chunks(rev TEXT,seq INTEGER,body BLOB,PRIMARY KEY(rev,seq)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS coverage(rev TEXT PRIMARY KEY,n INTEGER,short INTEGER);
 CREATE TABLE IF NOT EXISTS origins(id INTEGER PRIMARY KEY,rev TEXT UNIQUE,kind TEXT,source TEXT,ref TEXT,version INTEGER,stamp TEXT,bytes INTEGER,digest TEXT);
 CREATE TABLE IF NOT EXISTS ranges(rev TEXT,seq INTEGER,first INTEGER,last INTEGER,PRIMARY KEY(rev,seq)) WITHOUT ROWID;`);
  return db;
}
export function reserve() {
  const capacity = storageCapacity();
  if (
    !capacity ||
    capacity.availableBytes < capacity.reserveBytes + 256 * 1024 ** 2
  )
    throw Error("reserve");
}
export function writer(db: Database.Database, rev: string, start = 0) {
  const insert = db.prepare("INSERT INTO chunks VALUES(?,?,?)");
  const range = db.prepare("INSERT INTO ranges VALUES(?,?,?,?)");
  let seq = start;
  return {
    next: () => seq,
    save(rows: Parameters<typeof pack>[0]) {
      reserve();
      insert.run(rev, seq, pack(rows, rev + "/" + seq));
      range.run(rev, seq, rows[0].turn, rows[rows.length - 1].turn);
      seq++;
    },
  };
}
export function maintainRetained(db: Database.Database, limit = 120) {
  reserve();
  const coordinates = passageIndex(db, limit);
  const filters = maintainFilters(db, limit);
  maintainTurns(db, 0);
  const vectors = embedDepth(db, limit);
  return { coordinates, filters, vectors };
}
export async function archiveBatch(budget: number, limit = 5000) {
  reserve();
  const items = (await archiveInputs()).sort((a, b) => a.size - b.size);
  const db = retainedDB();
  const stats = {
    eligible: items.length,
    processed: 0,
    reused: 0,
    failed: 0,
    empty: 0,
    bytes: 0,
    turns: 0,
  };
  try {
    const known = db.prepare("SELECT digest FROM origins WHERE rev=?").pluck();
    for (const r of items) {
      const rev = "archive:" + r.id;
      if (known.get(rev) === r.digest) {
        stats.reused++;
        continue;
      }
      if (stats.processed >= limit) break;
      if (r.size + stats.bytes > budget) continue;
      reserve();
      try {
        const file = await r.verifiedPath();
        const hash = createHash("sha256");
        function* lines() {
          for (const x of readFileLineRecords(file, 0, false, (b) =>
            hash.update(b),
          ))
            yield x.line;
        }
        const result = db.transaction(() => {
          const data = readDeep(lines(), {}, writer(db, rev).save);
          if (hash.digest("hex") !== r.digest) throw Error("changed");
          db.prepare("INSERT INTO coverage VALUES(?,?,?)").run(
            rev,
            data.count,
            data.unresolved,
          );
          db.prepare(
            "INSERT INTO origins(rev,kind,source,ref,version,stamp,bytes,digest) VALUES(?,?,?,?,?,?,?,?)",
          ).run(
            rev,
            "archive",
            r.provider,
            r.id,
            r.revision,
            r.capturedAt,
            r.size,
            r.digest,
          );
          return data;
        })();
        stats.processed++;
        stats.bytes += r.size;
        stats.turns += result.count;
        if (!result.count) stats.empty++;
      } catch (e) {
        if ((e as Error).message === "reserve") throw e;
        stats.failed++;
        if (stats.failed === 1)
          console.warn("Archive record skipped", (e as Error).name);
      }
      if (stats.processed % 500 === 0 && stats.processed)
        console.log("captured", stats.processed, stats.turns);
    }
    return { ...stats, ...maintainRetained(db, 100000) };
  } finally {
    db.close();
  }
}
