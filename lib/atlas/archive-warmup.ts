import { warmFilter } from "./prefilter";
import type { depthReader } from "./dig";
import type Database from "better-sqlite3";
import type { rankIndex } from "./rank";

// Prime in SQLite key order while the local encoder starts. Retain only
// whole revisions in the existing bounded rank cache. An interrupted read
// can never leave a truncated revision that looks complete.
export function primeArchive(
  db: Database.Database,
  index: ReturnType<typeof rankIndex>,
  cancelled?:()=>boolean,
) {
  if (index.size()) return;
  let rev: string | undefined;
  let parts: Buffer[] = [];
  let used = 0;
  try {
    const rows = db
      .prepare("SELECT rev,vectors FROM word_blocks ORDER BY rev,seq")
      .iterate() as Iterable<{ rev: string; vectors: Buffer }>;
    for (const row of rows) {
      if(cancelled?.())return;
      if (row.rev !== rev) {
        if (rev !== undefined && !index.retain(rev, parts)) return;
        rev = row.rev;
        parts = [];
      }
      used += row.vectors.length;
      if (used > 32 * 1024 ** 2) return;
      parts.push(row.vectors);
    }
    if (rev !== undefined) index.retain(rev, parts);
  } catch {
    /* Missing or older semantic index. Literal search still works. */
  }
}

// The blank search form can warm discovery without reading any query text.
// Publish complete per-revision lists only. Missing filters will fall back to
// normal verification, and a new data_version clears all locations.
export function primeLocations({
  db,
  locations,
  index,
}: ReturnType<ReturnType<typeof depthReader>>,cancelled?:()=>boolean) {
  if (locations.size) return;
  try {
    db.transaction(() => {
      const coords = db
        .prepare(
          "SELECT p.coords FROM chunks c LEFT JOIN passage_scope p ON p.rev=c.rev AND p.seq=c.seq WHERE c.rev=?",
        )
        .pluck();
      const rows = db
        .prepare(
          "SELECT c.rev,c.seq,c.body,f.payload FROM chunks c LEFT JOIN gram_filters f ON c.rev=f.rev AND c.seq=f.seq ORDER BY c.rev,c.seq",
        )
        .iterate() as Iterable<{
        rev: string;
        seq: number;
        body: Buffer;
        payload?: Buffer;
      }>;
      let rev: string | undefined,
        entries: { seq: number; key: string }[] = [],
        bytes = 0;
      for (const row of rows) {
        if(cancelled?.())return;
        if (rev !== row.rev) {
          if (rev !== undefined) locations.set(rev, entries);
          if (locations.size >= 10000) return;
          entries = [];
          rev = row.rev;
          index.coordinates(coords, rev);
        }
        bytes += row.body.length + (row.payload?.length ?? 0);
        if (bytes > 64 * 1024 ** 2) return;
        entries.push({
          seq: row.seq,
          key: warmFilter(row.body, row.rev + "/" + row.seq, row.payload),
        });
      }
      if (rev !== undefined) locations.set(rev, entries);
    })();
  } catch {
    /* Optional accelerator. Older archives may lack filter tables. */
  }
}
