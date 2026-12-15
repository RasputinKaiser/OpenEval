import { createHash } from "node:crypto";
import { release } from "node:os";
import { archiveStamp } from "./archive-stamp";
import { cacheToken } from "./capture";
import { persistCheckpoint, restoreCheckpoint } from "../live/checkpoint-store";
import type { Scope } from "./passage-index";

type Result = {
  matches: Map<string, { score: number; offset: number }>;
  spans: number;
};
type Entry = { token: string; at: number; result: Result };
export const rankStats = { hits: 0, writes: 0 };

// Capture before BEGIN. If a writer commits before the read snapshot or
// during scoring, the second stamp prevents publishing under a newer WAL.
export function rankStamp(file: string) {
  try {
    return archiveStamp(file);
  } catch {
    return undefined;
  }
}
export function rankCheckpoint(
  file: string,
  before: string | undefined,
  q: Buffer,
  keys: Map<string, number>,
  native: boolean,
  scope?: Scope,
) {
  if (!before || !file || file === ":memory:" || !q.length || !keys.size)
    return;
  try {
    // Map order breaks ties. IDs matter because matches reference them.
    const hash = createHash("sha256").update(q);
    for (const pair of keys) hash.update(JSON.stringify(pair));
    const token = cacheToken(
      JSON.stringify([
        "rank-v1",
        release(),
        native,
        file,
        before,
        scope?.role,
        scope?.since,
        scope?.until,
        !!scope?.automation,
        hash.digest("hex"),
      ]),
    );
    const slot = "rank-" + token;
    return {
      read() {
        const entry = restoreCheckpoint(slot, "ranks") as Entry | undefined;
        if (
          entry?.token === token &&
          entry.at <= Date.now() &&
          Date.now() - entry.at < 86400000 &&
          entry.result?.matches instanceof Map &&
          entry.result.matches.size <= 160 &&
          rankStamp(file) === before
        ) {
          rankStats.hits++;
          return entry.result;
        }
      },
      save(result: Result) {
        if (
          result.spans > 0 &&
          result.matches.size <= 160 &&
          rankStamp(file) === before &&
          persistCheckpoint(slot, { token, at: Date.now(), result }, "ranks")
        )
          rankStats.writes++;
      },
    };
  } catch {
    return;
  }
}
