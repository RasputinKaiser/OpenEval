// Only aggregate measurements leave this loop. Keep session identities, text,
// queries and cursor payloads out of logs even when validation fails.
import Database from "better-sqlite3";
import { strict as assert } from "node:assert";
import path from "node:path";
const port = Number(process.argv[2] ?? 3000);
assert(Number.isInteger(port) && port > 0 && port < 65536);
const db = new Database(
  path.join(
    process.env.OPENEVAL_DATA_ROOT || process.cwd(),
    "data/mining/events.db",
  ),
  { readonly: true, fileMustExist: true },
);
const sources = db
  .prepare(
    "SELECT DISTINCT source FROM tracks WHERE source != 'ncode' ORDER BY source",
  )
  .pluck()
  .all();
const samples = db.prepare(
  "SELECT session,max(size) bytes FROM tracks WHERE source=? GROUP BY session ORDER BY bytes DESC LIMIT 2",
);
const sessions = sources.flatMap((sourceId) =>
  samples
    .all(sourceId)
    .map(({ session, bytes }) => ({ sourceId, sessionId: session, bytes })),
);
db.close();
const summary = {
  sessions: 0,
  windows: 0,
  notes: 0,
  cues: 0,
  blocks: 0,
  fallbacks: 0,
  unavailable: 0,
  stale: 0,
  failed: 0,
};
for (const { sourceId, sessionId, bytes } of sessions) {
  async function read(options) {
    const start = performance.now();
    const res = await fetch(
      "http://127.0.0.1:" + port + "/api/collection/transcript",
      {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId, sessionId, ...options }),
        signal: AbortSignal.timeout(90000),
      },
    );
    if (!res.ok) throw Error("HTTP " + res.status);
    assert.match(res.headers.get("cache-control") || "", /no-store/);
    const data = await res.json();
    return { ...data, ms: Math.round(performance.now() - start) };
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const first = await read({});
      assert.ok(first.scanned > 0 && first.windowCursor);
      const cursor = first.windowCursor;
      const notes = await read({ cursor, notes: true });
      const changes = await read({ cursor, changes: true });
      assert.ok(
        notes.rows.every((r) => r.kind) && changes.rows.every((r) => r.cue),
      );
      const row =
        first.rows.find((x) => x.pages > 1) ?? first.rows.find((x) => x.more);
      const detail = row
        ? await read({ cursor, target: row.index, page: row.pages - 1 })
        : undefined;
      if (row) assert.ok(detail.detail?.length);
      const next = first.nextCursor
        ? await read({ cursor: first.nextCursor })
        : null;
      if (next)
        assert.ok(
          next.scanned > first.scanned &&
            next.rows.every((r) => r.index >= first.scanned),
        );
      summary.sessions++;
      summary.windows += next ? 2 : 1;
      summary.notes += notes.rows.length;
      summary.cues += changes.rows.length;
      if (detail) summary[detail.seek === "block" ? "blocks" : "fallbacks"]++;
      console.log(
        JSON.stringify({
          sourceId,
          bytes,
          ms: first.ms,
          detailMs: detail?.ms,
          seek: detail?.seek,
          scanned: first.scanned,
          rows: first.rows.length,
          notes: notes.rows.length,
          cues: changes.rows.length,
          continuation: next?.scanned,
        }),
      );
      break;
    } catch (e) {
      if (e.message === "HTTP 409") {
        summary.stale++;
        if (attempt < 2) continue;
      }
      if (e.message === "HTTP 410") summary.unavailable++;
      else summary.failed++;
      console.log(
        JSON.stringify({
          sourceId,
          status: /^HTTP \d{3}$/.test(e.message) ? e.message : e.name,
        }),
      );
      break;
    }
  }
}
console.log(JSON.stringify(summary));
if (!summary.sessions || summary.failed) process.exitCode = 1;
