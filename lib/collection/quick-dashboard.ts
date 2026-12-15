import {foreground} from "../history-scheduler";
import { counters } from "@/lib/collection/engine-status";
import {projectionWorker} from "./projection-worker";
import { lastDashboard, saveProjection, dashboardKey } from "./dashboard";
import { RefreshWindow } from "./refresh-window";
import type { dashboardProjection } from "./dashboard-projection";

type Projection = Omit<ReturnType<typeof dashboardProjection>, "engine"> & {
  engine?: ReturnType<typeof dashboardProjection>["engine"];
};
// Next can load the server page and API in distinct module graphs.
const host = globalThis as typeof globalThis & {
  oeDashboardJobs?: RefreshWindow<Projection>;
};
const jobs = (host.oeDashboardJobs ??= new RefreshWindow<Projection>(
  30000,
  2,
  counters("collection"),
));
export async function quickDashboard(legacy: boolean, force = false, waitForFresh=false) {
  const key = dashboardKey(legacy);
  const result = await jobs.get(
    key,
    async () => {
      const value = await foreground(()=>projectionWorker<Projection>("dashboard",legacy));
      if (key !== dashboardKey(legacy)) throw Error("Collection scope changed");
      saveProjection(value, legacy);
      counters("collection").reuse = value.engine;
      return value;
    },
    () => lastDashboard(legacy),
    force,
    true, // Readers of this landing view share a saved projection.
    waitForFresh,
  );
  const { data, rollup } = result.value;
  return {
    ...data,
    rollup,
    stale: result.refreshing || result.failed,
    refreshing: result.refreshing,
    ...(result.failed
      ? {
          refreshError:
            "Refresh failed. Showing the previous scan. Retry with Rescan.",
        }
      : {}),
    projection: true,
    engine: result.value.engine,
  };
}
