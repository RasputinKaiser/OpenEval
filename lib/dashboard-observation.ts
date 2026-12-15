import {
  collectAllSessions,
  scanAllSources,
  scanAllSourcesSnapshot,
  type AllSourcesResult,
  type CollectedSession,
} from "./collection/aggregate";
import {
  buildTimeline,
  type TimelineReport,
  type TimelineSession,
} from "./insights/collect";
import { redactDisplay } from "./redaction";
import { allCollectionSources } from "./collection/sources";
import { enablePersistentCheckpoints } from "./live/append-checkpoint";
import { withDirectoryIndex } from "./live/directory-index";

export interface DashboardObservation {
  collection: AllSourcesResult | null;
  timeline: DashboardTimeline | null;
  collectionError: string | null;
  timelineError: string | null;
}

export type DashboardTimeline = TimelineReport & {
  generatedAtMs?: number;
  stale?: boolean;
  refreshing?: boolean;
  refreshError?: string;
};

export type Observation = DashboardObservation & {
  at: number;
  activity: number[];
};

// The two views must describe the same scan even when another client is
// refreshing the main snapshot service. Run this in a disposable worker.
export async function deriveObservation(): Promise<Observation> {
  enablePersistentCheckpoints();
  // Reuse unchanged directory inventories and append checkpoints; skip
  // building the full Collection rollup which neither of these pages uses.
  const { aggregate, sessions } = withDirectoryIndex(
    JSON.stringify(allCollectionSources()),
    () => scanAllSourcesSnapshot(10000, { fresh: true }),
  );
  const activity = aggregate.sessions.map((s) => s.lastEventAt);
  const collection = {
    ...aggregate,
    sessions: aggregate.sessions.slice(0, 6),
    generatedAtMs: Date.now(),
  };
  try {
    if (aggregate.partial) throw Error("Incomplete collection scan");
    const report = buildTimeline(sessions),
      at = Date.now();
    return {
      at,
      activity,
      collection,
      timeline: { ...report, generatedAtMs: at },
      collectionError: null,
      timelineError: null,
    };
  } catch (error) {
    return {
      at: Date.now(),
      activity,
      collection,
      timeline: null,
      collectionError: null,
      timelineError: errorMessage(error),
    };
  }
}

interface DashboardObservationLoaders {
  scanCollection: (limit: number) => AllSourcesResult;
  collectSessions: () => CollectedSession[];
  buildTimeline: (sessions: TimelineSession[]) => TimelineReport;
}

const DEFAULT_LOADERS: DashboardObservationLoaders = {
  scanCollection: scanAllSources,
  collectSessions: collectAllSessions,
  buildTimeline,
};

function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return redactDisplay(raw, { secrets: true }).slice(0, 240);
}

/**
 * Load the Observe half of the dashboard without conflating an unavailable
 * source with an empty one. Collection and timeline are independent proof
 * surfaces: either may fail while the Evaluate half of the dashboard remains
 * usable, and the caller receives the exact failure state to render.
 */
export function loadDashboardObservation(
  loaders: DashboardObservationLoaders = DEFAULT_LOADERS,
): DashboardObservation {
  let collection: AllSourcesResult | null = null;
  let timeline: DashboardTimeline | null = null;
  let collectionError: string | null = null;
  let timelineError: string | null = null;

  try {
    collection = loaders.scanCollection(12);
  } catch (error) {
    collectionError = errorMessage(error);
  }

  try {
    timeline = loaders.buildTimeline(loaders.collectSessions());
  } catch (error) {
    timelineError = errorMessage(error);
  }

  return { collection, timeline, collectionError, timelineError };
}
