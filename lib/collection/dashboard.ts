import { openRouterSnapshotFetchedAt } from "../pricing-catalog";
import { createHash } from "node:crypto";
import { allCollectionSources } from "./sources";
import { persistCheckpoint, restoreCheckpoint } from "../live/checkpoint-store";
import type { getCollectionSnapshot } from "./snapshot-service";
import type { AllSourcesResult } from "./aggregate";
import type { RollupReport } from "./rollup";

type Dashboard = { data: AllSourcesResult; rollup: RollupReport };
export function landingKey(legacy: boolean) {
  return (
    "collection-v3:" +
    createHash("sha256")
      .update(
        JSON.stringify([
          legacy,
          process.env.HOME,
          Intl.DateTimeFormat().resolvedOptions().timeZone,
          allCollectionSources(),
        ]),
      )
      .digest("hex")
  );
}
// Price updates invalidate a live job, but the last displayed prices are
// still useful while the worker reconciles a visibly stale landing view.
export function dashboardKey(legacy: boolean) {
  return landingKey(legacy) + ":" + openRouterSnapshotFetchedAt();
}
export function lastDashboard(legacy: boolean) {
  const key = landingKey(legacy);
  return [key, "limited-" + key]
    .map((key) => (restoreCheckpoint(key, "landing") ?? restoreCheckpoint(key,"view")) as Dashboard | undefined)
    .filter(
      (x): x is Dashboard =>
        !!x?.rollup &&
        !!x.data?.generatedAtMs &&
        x.data.generatedAtMs <= Date.now() &&
        Date.now() - x.data.generatedAtMs <= 86400000,
    )
    .sort(
      (a, b) => (b.data.generatedAtMs ?? 0) - (a.data.generatedAtMs ?? 0),
    )[0];
}
const written = new Map<boolean, number>();
export function saveDashboard(
  snapshot: Awaited<ReturnType<typeof getCollectionSnapshot>>,
  legacy: boolean,
) {
  const { aggregate, rollup } = snapshot.value;
  if (
    !rollup ||
    snapshot.stale ||
    snapshot.refreshError ||
    snapshot.refreshing ||
    aggregate.partial ||
    aggregate.coveragePartial ||
    aggregate.inventoryPartial ||
    written.get(legacy) === snapshot.generatedAtMs
  )
    return;
  const data = {
    ...aggregate,
    sessions: aggregate.sessions.slice(0, 80),
    generatedAtMs: snapshot.generatedAtMs,
  };
  saveProjection({ data, rollup }, legacy);
}
export function saveProjection({ data, rollup }: Dashboard, legacy: boolean) {
  if (!data.generatedAtMs || data.partial) return;
  if (data.coveragePartial || data.inventoryPartial) {
    persistCheckpoint(
      "limited-" + landingKey(legacy),
      { data, rollup },
      "landing",
    );
    return;
  }
  if (persistCheckpoint(landingKey(legacy), { data, rollup }, "landing"))
    written.set(legacy, data.generatedAtMs);
}
