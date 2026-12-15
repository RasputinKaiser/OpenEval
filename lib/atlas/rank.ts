import { createRequire } from "node:module";
import path from "node:path";
import type Database from "better-sqlite3";
type Native = (block: Buffer, q: Buffer) => Buffer;
let native: Native | undefined;
try {
  const root = path.resolve(process.env.OPENEVAL_BUILD_DIR || ".next");
  native = createRequire(path.join(root, "atlas-query.cjs"))(
    "./atlas-rank.node",
  ).rank;
} catch {
  /* The source checkout and non-macOS builds use the portable scorer. */
}

export function rankIndex() {
  const blocks = new Map<string, { parts: Buffer[]; length: number }>();
  let bytes = 0;
  const scopes = new Map<string, Buffer[]>();
  let scopeBytes = 0;
  let budget = 32 * 1024 ** 2;
  function retain(rev: string, chunks: Buffer[]) {
    if (blocks.has(rev)) return true;
    const length = chunks.reduce((n, b) => n + b.length, 0);
    if (bytes + length > budget || blocks.size >= 20000) return false;
    blocks.set(rev, { parts: chunks, length });
    bytes += length;
    return true;
  }
  return {
    retain,
    size: () => blocks.size,
    usage: () => bytes + scopeBytes,
    resize(limit: number) {
      budget = Math.max(0, limit);
      for (const [rev, block] of blocks) {
        if (bytes <= budget) break;
        blocks.delete(rev);
        bytes -= block.length;
      }
      if (!budget) {
        scopes.clear();
        scopeBytes = 0;
      }
    },
    scopes,
    restoreScopes(rows: Map<string, Buffer[]>) {
      for (const [rev, list] of rows) {
        if (scopes.has(rev)) continue;
        const n = list.reduce((total, b) => total + b.length, 0);
        if (scopeBytes + n > 2 * 1024 ** 2 || scopes.size >= 20000) break;
        scopes.set(rev, list);
        scopeBytes += n;
      }
    },
    coordinates(statement: Database.Statement, rev: string) {
      const prior = scopes.get(rev);
      if (prior) return prior;
      const rows = statement.all(rev) as (Buffer | null)[];
      if (!rows.length || !rows.every(Buffer.isBuffer)) return;
      const n = rows.reduce((total, b) => total + b.length, 0);
      if (scopeBytes + n <= 2 * 1024 ** 2 && scopes.size < 20000) {
        scopes.set(rev, rows);
        scopeBytes += n;
      }
      return rows;
    },
    clear() {
      scopes.clear();
      scopeBytes = 0;
      blocks.clear();
      bytes = 0;
    },
    // Preserve chunk order without a second copy of an entire session.
    // Oversize revisions stream straight through without caching a prefix.
    *fragments(statement: Database.Statement, rev: string) {
      const cached = blocks.get(rev);
      if (cached) {
        yield* cached.parts;
        return;
      }
      let parts: Buffer[] | undefined = [];
      let size = 0;
      for (const part of statement.iterate(rev) as Iterable<Buffer>) {
        size += part.length;
        if (bytes + size > budget) parts = undefined;
        parts?.push(part);
        yield part;
      }
      if (parts) retain(rev, parts);
    },
    read(statement: Database.Statement, rev: string) {
      const chunks = blocks.get(rev)?.parts ?? (statement.all(rev) as Buffer[]);
      retain(rev, chunks);
      return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
    },
  };
}
export function scoreBlock(block: Buffer, q: Buffer, portable = false) {
  if (!portable && native && block.length % 308 === 0 && q.length === 300) {
    const out = native(block, q);
    return new Float64Array(out.buffer, out.byteOffset, out.length / 8);
  }
  const scores = new Float64Array(Math.floor(block.length / 308));
  const v = new Int8Array(block.buffer, block.byteOffset, block.length),
    needle = new Int8Array(q);
  const norm = Math.sqrt(needle.reduce((a, x) => a + x * x, 0));
  for (let i = 0; i < scores.length; i++) {
    let xy = 0,
      xx = 0;
    for (let j = 0; j < 300; j++) {
      const x = v[308 * i + 8 + j];
      xy += x * needle[j];
      xx += x * x;
    }
    scores[i] = xx && norm ? xy / (norm * Math.sqrt(xx)) : 0;
  }
  return scores;
}
export const nativeRank = !!native;
