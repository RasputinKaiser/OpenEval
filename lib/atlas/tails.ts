import {logRef,logSession} from "./log-identity";
import fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { serialize, deserialize } from "node:v8";
import type Database from "better-sqlite3";
import { encrypt, decrypt } from "./capture";
import { readDeep } from "./depth";
import { readFileLineRecords } from "../live/util";
import { collectSourceFiles } from "../live/scan";
import { allCollectionSources, defToSpec } from "../collection/sources";
import { TRANSCRIPT_PARSER_VERSION } from "../live-cache";
import {
  retainedDB,
  writer,
  maintainRetained,
  reserve,
} from "./retained-index";

import { retainedSources } from "../mining/store";
type Cursor = NonNullable<Parameters<typeof readDeep>[3]>;
type Prior = {
  rev: string;
  bytes: number;
  digest: string;
  identity: string;
  seq: number;
  state: Buffer;
  stamp: string;
};
function prefix(file: string, size: number) {
  const fd = fs.openSync(file, "r"),
    hash = createHash("sha256"),
    buf = Buffer.allocUnsafe(1024 ** 2);
  try {
    for (let pos = 0; pos < size;) {
      const n = fs.readSync(fd, buf, 0, Math.min(size - pos, buf.length), pos);
      if (!n) throw Error("short prefix");
      hash.update(buf.subarray(0, n));
      pos += n;
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash;
}
export function appendLog(
  db: Database.Database,
  file: string,
  source: string,
  sessionId: string,
  budget: number,
) {
  reserve();
  db.exec(
    "CREATE TABLE IF NOT EXISTS tails(ref TEXT PRIMARY KEY,rev TEXT,bytes INTEGER,digest TEXT,identity TEXT,seq INTEGER,state BLOB,stamp TEXT)",
  );
  const ref = logRef(file,source,sessionId);
  const stat = fs.statSync(file, { bigint: true }),
    id = [stat.dev, stat.ino, TRANSCRIPT_PARSER_VERSION].join("/");
  const size = Number(stat.size),
    stamp = [stat.ctimeNs, stat.mtimeNs].join("/");
  const old = db.prepare("SELECT * FROM tails WHERE ref=?").get(ref) as
    Prior | undefined;
  if (old && old.identity === id && old.bytes === size && old.stamp === stamp)
    return { parsed: 0, offset: size, pending: false, reused: true, added: 0 };
  let start = 0,
    seq = 0,
    rev = "tail:" + randomUUID(),
    cursor: Cursor | undefined,
    hash = createHash("sha256");
  if (old && old.identity === id && old.bytes <= size) {
    const h = prefix(file, old.bytes);
    if (h.copy().digest("hex") === old.digest) {
      hash = h;
      start = old.bytes;
      rev = old.rev;
      seq = old.seq;
      cursor = deserialize(
        Buffer.from(decrypt(old.state, rev + "/" + old.digest), "base64"),
      );
    }
  }
  const end = Math.min(size, start + budget);
  let offset = start;
  // Bind the cursor to exactly the original bytes passed to the parser.
  // The final unterminated record may grow before the next pass.
  let complete: ReturnType<typeof createHash> | undefined;
  function ingest(block: Buffer) {
    const boundary = block.lastIndexOf(10) + 1;
    if (boundary) {
      hash.update(block.subarray(0, boundary));
      complete = hash.copy();
    }
    hash.update(block.subarray(boundary));
  }
  function* lines() {
    for (const r of readFileLineRecords(file, start, true, ingest, end)) {
      offset = r.nextOffset;
      yield r.line;
    }
  }
  return db.transaction(() => {
    const w = writer(db, rev, seq);
    const result = readDeep(lines(), { sessionId }, w.save, cursor, (c) => {
      cursor = c;
    });
    if (!cursor || offset === start)
      return {
        parsed: 0,
        offset: start,
        pending: end < size,
        reused: start > 0,
        added: 0,
      };
    const digest = complete?.digest("hex");
    if (!digest) throw Error("tail changed");
    const after = fs.statSync(file, { bigint: true });
    if (
      stat.ino !== after.ino ||
      stat.dev !== after.dev ||
      after.size < stat.size
    )
      throw Error("tail changed");
    if (after.size > stat.size) {
      // A writer can advance while a large segment is being parsed. Keep
      // this snapshot only if all bytes through the last newline still agree.
      if (prefix(file, offset).digest("hex") !== digest)
        throw Error("tail changed");
    } else if (stat.ctimeNs !== after.ctimeNs || stat.mtimeNs !== after.mtimeNs)
      throw Error("tail changed");
    const encoded = encrypt(
      serialize(cursor).toString("base64"),
      rev + "/" + digest,
    );
    db.prepare("INSERT OR REPLACE INTO tails VALUES(?,?,?,?,?,?,?,?)").run(
      ref,
      rev,
      offset,
      digest,
      id,
      w.next(),
      encoded,
      stamp,
    );
    db.prepare(
      "INSERT INTO coverage VALUES(?,?,?) ON CONFLICT(rev) DO UPDATE SET n=n+excluded.n, short=short+excluded.short",
    ).run(rev, result.count, result.unresolved);
    db.prepare(
      "INSERT INTO origins(rev,kind,source,ref,version,stamp,bytes,digest) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(rev) DO UPDATE SET stamp=excluded.stamp,bytes=excluded.bytes,digest=excluded.digest,version=excluded.version",
    ).run(
      rev,
      "tail",
      source,
      ref,
      w.next(),
      new Date().toISOString(),
      offset,
      digest,
    );
    return {
      parsed: offset - start,
      offset,
      pending: end < Number(after.size),
      reused: start > 0,
      added: result.count,
    };
  })();
}
export function catchUp(batch = 96 * 1024 ** 2) {
  const db = retainedDB(retainedSources.tail.file);
  const stats = {
    parsed: 0,
    added: 0,
    changed: 0,
    reused: 0,
    pending: false,
    failed: 0,
  };
  try {
    for (const s of allCollectionSources().filter(
      (x) => x.format === "codex-sessions" || x.format === "claude-projects",
    )) {
      for (const f of collectSourceFiles(defToSpec(s)).files) {
        if (!f.file.endsWith(".jsonl") || f.size < 64 * 1024 ** 2) continue;
        const id = logSession(f.file,s.format);
        if (!id) continue;
        try {
          const r = appendLog(db, f.file, s.id, id, batch);
          stats.parsed += r.parsed;
          stats.added += r.added;
          if (r.reused) stats.reused++;
          stats.pending ||= r.pending;
        } catch (e) {
          if ((e as Error).message === "tail changed") {
            stats.changed++;
            stats.pending = true;
          } else {
            stats.failed++;
            if ((e as Error).message === "reserve") throw e;
          }
        }
      }
    }
    const maintenance = maintainRetained(db, 100);
    stats.pending ||= Object.values(maintenance).includes(100);
    return { ...stats, ...maintenance };
  } finally {
    db.close();
  }
}
