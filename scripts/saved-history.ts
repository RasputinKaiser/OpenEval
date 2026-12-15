// Like cold-history.ts, start this probe in its own process. This measures
// presentation only, including decryption, without starting reconciliation.
import { performance } from "node:perf_hooks";
import { lastDashboard } from "../lib/collection/dashboard";
import { allCollectionSources } from "../lib/collection/sources";
import { lastMuseum } from "../lib/atlas/project-checkpoint";

const start = performance.now();
const collection = lastDashboard(false)?.data;
const middle = performance.now();
const saved = lastMuseum(
  allCollectionSources()
    .filter((s) => s.parseable)
    .map((s) => s.id),
);
const end = performance.now();
console.log(
  JSON.stringify({
    collection: collection
      ? {
          ms: Math.round(middle - start),
          sessions: collection.totalParsedSessions,
          ageMs: Date.now() - collection.generatedAtMs,
        }
      : null,
    museum: saved
      ? {
          ms: Math.round(end - middle),
          prompts: saved.museum.count,
          ageMs: Date.now() - saved.time,
        }
      : null,
    rssMiB: Math.round(process.memoryUsage().rss / 1048576),
  }),
);
