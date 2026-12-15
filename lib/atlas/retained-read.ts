import { retainedPageSize } from "../transcript-location";
import Database from "better-sqlite3";
import { retainedSources } from "../mining/store";
import { unpack } from "./depth";
import { redactDisplay } from "../redaction";
export type Origin = {
  ref?:string;
  id: number;
  source: string;
  version: number;
  stamp: string;
  rev: string;
  bytes: number;
  digest: string;
  kind: string;
};
export function retainedTurn(rev: string, turn: number, offset: number) {
  const kind = rev.split(":")[0];
  if (kind !== "archive" && kind !== "tail") return;
  const db = new Database(retainedSources[kind].file, {
    readonly: true,
    fileMustExist: true,
  });
  try {
    const row = db.prepare("SELECT * FROM origins WHERE rev=?").get(rev) as
      Origin | undefined;
    if (!row) return;
    const chunk = db
      .prepare(
        "SELECT c.seq,c.body FROM ranges r JOIN chunks c USING(rev,seq) WHERE r.rev=? AND r.first<=? AND r.last>=?",
      )
      .get(rev, turn, turn) as { seq: number; body: Buffer } | undefined;
    if (!chunk) return;
    const rows = unpack(chunk.body, rev + "/" + chunk.seq);
    const t = rows.find((x) => x.turn === turn);
    if (!t) return;
    const start = Math.min(
      Math.floor(offset / retainedPageSize) * retainedPageSize,
      Math.floor(Math.max(0, t.text.length - 1) / retainedPageSize) *
        retainedPageSize,
    );
    const adjacent = (dir: number) => {
      const i = rows.indexOf(t) + dir;
      if (rows[i]) return rows[i].turn;
      return db
        .prepare(
          "SELECT " +
            (dir > 0 ? "first" : "last") +
            " FROM ranges WHERE rev=? AND seq=?",
        )
        .pluck()
        .get(rev, chunk.seq + dir) as number | undefined;
    };
    return {
      source: row.source,
      version: row.version,
      stamp: row.stamp,
      kind: row.kind,
      digest: row.digest,
      bytes: row.bytes,
      turn,
      at: t.at,
      role: t.role,
      start,
      length: t.text.length,
      text: redactDisplay(t.text, { secrets: true }).slice(
        start,
        start + retainedPageSize,
      ),
      prev: adjacent(-1),
      next: adjacent(1),
    };
  } finally {
    db.close();
  }
}
