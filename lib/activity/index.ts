import { allCollectionSources } from "../collection/sources";
import { replayDb, type ReplayRow } from "../replay/store";
import type { ReplayEvent } from "../replay/types";
import { activityReport, type Resolution } from "./report";

export function indexedActivity(resolution: Resolution, filter?: string) {
  const db = replayDb();
  const sources = new Set(allCollectionSources().map((s) => s.id));
  return db.transaction(() => {
    const rows = (
      db
        .prepare(
          `SELECT body FROM replay_sessions WHERE source IN (SELECT value FROM json_each(?))
      AND NOT json_extract(body,'$.changed') ORDER BY json_extract(body,'$.lastIndexedAt') DESC,source,session LIMIT 101`,
        )
        .all(JSON.stringify([...sources])) as { body: string }[]
    ).map((r) => JSON.parse(r.body) as ReplayRow);
    const choices = [...new Set(rows.slice(0, 100).map((r) => r.sourceId))];
    const selected = rows
      .slice(0, 100)
      .filter((r) => !filter || r.sourceId === filter);
    const statement =
      db.prepare(`SELECT body FROM replay_events WHERE source=? AND session=? AND generation=?
      AND sequence>=? ORDER BY sequence LIMIT ?`);
    let remaining = 30000,
      tracks = 0,
      partial = 0;
    function* read(row: ReplayRow, limit: number) {
      for (const entry of statement.iterate(
        row.sourceId,
        row.sessionId,
        row.generation,
        Math.max(0, row.count - limit),
        limit,
      )) {
        yield JSON.parse((entry as { body: string }).body) as ReplayEvent;
      }
    }
    function* events() {
      for (const row of selected) {
        if (!remaining) break;
        const limit = Math.min(row.count, remaining);
        if (!limit) continue;
        tracks++;
        if (!row.done || row.count > limit) partial++;
        remaining -= limit;
        yield read(row, limit);
      }
    }
    const report = activityReport(events(), resolution);
    return {
      report,
      choices,
      tracks,
      partial,
      limited:
        rows.length > 100 || selected.reduce((n, r) => n + r.count, 0) > 30000,
    };
  })();
}
