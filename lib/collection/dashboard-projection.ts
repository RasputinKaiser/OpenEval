import { historyEngine } from "./history-engine";
import { enablePersistentCheckpoints } from "../live/append-checkpoint";
import { withDirectoryIndex } from "../live/directory-index";
import { allCollectionSources } from "./sources";
import { dashboardHistory, currentCollection } from "./aggregate";
import {dashboardRollup} from "./rollup-journal";

// Only the first screen crosses the thread boundary. Do not derive both
// legacy and current rollups when only one history selection was requested.
export function dashboardProjection(legacy: boolean) {
  enablePersistentCheckpoints();
  const engine = historyEngine();
  const raw = withDirectoryIndex(
    JSON.stringify(allCollectionSources()),
    () => dashboardHistory(engine.scan),
  );
  if (raw.aggregate.partial) throw Error("Incomplete scan");
  const aggregate = legacy ? raw.aggregate : currentCollection(raw.aggregate);
  const sessions = legacy
    ? raw.sessions
    : raw.sessions.filter((s) => s.sourceId !== "ncode");
  const {result:rollup,reused}=dashboardRollup(sessions,legacy);
  return {
    data: {
      ...aggregate,
      generatedAtMs: Date.now(),
      sessions: aggregate.sessions.slice(0, 80),
    },
    rollup,
    engine: {...engine.stats,rollupHits:reused},
  };
}
