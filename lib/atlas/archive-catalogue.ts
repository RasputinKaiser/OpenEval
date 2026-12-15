import { archiveStamp } from "./archive-results";
import { cacheToken } from "./capture";
import { compactFilter, installFilter } from "./prefilter";
import { restoreCheckpoint, persistCheckpoint } from "../live/checkpoint-store";
import type { depthReader } from "./dig";

type State = ReturnType<ReturnType<typeof depthReader>>;
type Catalogue = {
  stamp: string;
  locations: State["locations"];
  scopes: State["index"]["scopes"];
  filters: Map<string, NonNullable<ReturnType<typeof compactFilter>>>;
};

// Revision-local metadata only. No query, ranking, excerpts or duplicate
// embedding matrix. Data-version checks also cover a concurrent WAL commit.
export function archiveCatalogue(state: State, kind: "archive" | "live" | "tail" = "archive") {
  const slot = kind+"-catalogue-v1";
  const { db, locations, index, stamp: version } = state;
  if (locations.size) return;
  try {
    const identity = () =>
      cacheToken(JSON.stringify([slot, db.name, archiveStamp(db.name)]));
    const stamp = identity();
    const current = () =>
      db.pragma("data_version", { simple: true }) === version &&
      identity() === stamp;
    const prior = restoreCheckpoint(slot, "view") as Catalogue | undefined;
    // A filter key includes the revision, sequence and full ciphertext hash.
    // Reuse the filter only on an exact key match. Positions and eligibility
    // always require the current WAL stamp.
    if(prior?.filters instanceof Map)
      for(const [key,value] of prior.filters)installFilter(key,{...value,compact:true});
    if (prior?.stamp === stamp && current()) {
      for (const [rev, entries] of prior.locations) locations.set(rev, entries);
      index.restoreScopes(prior.scopes);
      return;
    }
    return () => {
      try {
        if (!locations.size || !current()) return;
        const filters: Catalogue["filters"] = new Map();
        for (const entries of locations.values())
          for (const { key } of entries) {
            const row = compactFilter(key);
            if (row) filters.set(key, row);
          }
        if (filters.size && current())
          persistCheckpoint(
            slot,
            { stamp, locations, scopes: index.scopes, filters },
            "view",
          );
      } catch {
        /* No acceleration on low disk or concurrent replacement. */
      }
    };
  } catch {
    return;
  }
}
