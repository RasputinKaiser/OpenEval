import { archiveStamp } from "./archive-stamp";
export { archiveStamp } from "./archive-stamp";
import { release } from "node:os";
import { cacheToken } from "./capture";
import { nativeRank } from "./rank";
import { persistCheckpoint, restoreCheckpoint } from "../live/checkpoint-store";
import type { AtlasParams, AtlasReport } from "./query";

type Entry = { token: string; at: number; report: AtlasReport };
// SQLite data_version is local to one connection. Never use it as a
// cross-process key. Check both files again around every restore and save.
export function archiveResults(file: string, p: AtlasParams) {
  if (p.view !== "passages" || p.corpus !== "archive" || !p.feature || p.query)
    return;
  try {
    const stamp=()=>archiveStamp(file);
    const before = stamp();
    const unchanged = () => {
      try {
        return stamp() === before;
      } catch {
        return false;
      }
    };
    const token = cacheToken(
      JSON.stringify(["passages-v1", release(), nativeRank, file, before, p]),
    );
    // Eight fixed slots in the existing encrypted, bounded view store.
    // No query strings or query embeddings are written to disk.
    const slot = "archive-results/" + (parseInt(token.slice(0, 2), 16) % 8);
    return {
      read() {
        const old = restoreCheckpoint(slot, "view") as Entry | undefined;
        if (
          old?.token === token &&
          old.at <= Date.now() &&
          Date.now() - old.at < 86400000 &&
          unchanged()
        )
          return old.report;
      },
      save(report: AtlasReport) {
        const stats = report.passages?.stats;
        if (
          !stats ||
          !stats.sessions ||
          stats.failed ||
          stats.capped ||
          stats.covered !== stats.sessions ||
          (p.semantic && !stats.spans)
        )
          return;
        if (unchanged())
          persistCheckpoint(slot, { token, at: Date.now(), report }, "view");
      },
    };
  } catch {
    return;
  }
}
