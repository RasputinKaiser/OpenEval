import type Database from "better-sqlite3";
import { unpack, type DeepRow } from "./depth";
import { storageCapacity } from "../storage-capacity";
export type Scope = {
  role?: string;
  since?: string;
  until?: string;
  automation?: boolean;
};
// Only coordinates enter this index. Text stays in the authenticated chunks.
export function passageIndex(db: Database.Database, limit: number) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS passage_scope(rev TEXT,seq INTEGER,coords BLOB NOT NULL,PRIMARY KEY(rev,seq)) WITHOUT ROWID",
  );
  const missing = db
    .prepare(
      "SELECT rev,seq FROM chunks c WHERE NOT EXISTS (SELECT 1 FROM passage_scope p WHERE p.rev=c.rev AND p.seq=c.seq) LIMIT ?",
    )
    .all(limit) as { rev: string; seq: number }[];
  const read = db
    .prepare("SELECT body FROM chunks WHERE rev=? AND seq=?")
    .pluck();
  const save = db.prepare("INSERT OR IGNORE INTO passage_scope VALUES(?,?,?)");
  let done = 0;
  for (const { rev, seq } of missing) {
    if (storageCapacity()?.low) break;
    const rows = unpack(read.get(rev, seq) as Buffer, rev + "/" + seq);
    save.run(rev, seq, coordinates(rows));
    done++;
  }
  return done;
}
export function coordinates(rows: DeepRow[]) {
  const b = Buffer.alloc(rows.length * 13);
  rows.forEach((r, i) => {
    b.writeUInt32LE(r.turn, i * 13);
    b.writeDoubleLE(r.at, i * 13 + 4);
    b[i * 13 + 12] = (r.role === "user" ? 1 : 2) + (r.automatic ? 4 : 0);
  });
  return b;
}
export function allowedTurns(buffers: Buffer[], scope: Scope) {
  const first = scope.since ? Date.parse(scope.since) : 0,
    last = scope.until ? Date.parse(scope.until) + 86400000 : Infinity;
  const turns = new Set<number>();
  for (const b of buffers)
    for (let i = 0; i + 13 <= b.length; i += 13) {
      const flag = b[i + 12],
        at = b.readDoubleLE(i + 4);
      if (
        !at ||
        at < first ||
        at >= last ||
        (!scope.automation && flag & 4) ||
        (scope.role && scope.role !== (flag & 1 ? "user" : "assistant"))
      )
        continue;
      turns.add(b.readUInt32LE(i));
    }
  return turns;
}

// Most searches share an immutable coordinate set. Keep a sorted four-byte
// turn list only for the default scope. Weak keys retire on index invalidation.
const ordinary = new WeakMap<Buffer[], Uint32Array>();
export function indexedTurns(rows: Buffer[], scope: Scope) {
  if (scope.role || scope.since || scope.until || scope.automation)
    return allowedTurns(rows, scope);
  let ids = ordinary.get(rows);
  if (!ids) {
    ids = Uint32Array.from(allowedTurns(rows, scope)).sort();
    ordinary.set(rows, ids);
  }
  const list = ids;
  return {
    size: list.length,
    has(turn: number) {
      let lo = 0,
        hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (list[mid] < turn) lo = mid + 1;
        else hi = mid;
      }
      return list[lo] === turn;
    },
  };
}
