import { counters } from "@/lib/collection/engine-status";
import { RefreshWindow } from "@/lib/collection/refresh-window";
import {
  startupReport,
  rememberLimited,
} from "@/lib/collection/saved-telemetry";
import { dashboardKey } from "@/lib/collection/dashboard";
import type { TelemetryReport } from "@/lib/collection/session-telemetry";
import type { TelemetryQuery } from "@/lib/collection/session-telemetry";
import { requestTelemetry } from "./telemetry-worker";
const host = globalThis as typeof globalThis & {
  oeTelemetryReports?: RefreshWindow<TelemetryReport>;
};
const reports = (host.oeTelemetryReports ??= new RefreshWindow<TelemetryReport>(
  6000,
  12,
  counters("telemetry"),
));
export async function quickTelemetry(
  q: TelemetryQuery,
  force = false,
  waitForFresh = false,
) {
  return reports.get(
    dashboardKey(false) + JSON.stringify(q),
    async () => {
      const live = await requestTelemetry(
        { query: q, refresh: force, download: false },
        new AbortController().signal,
      );
      if (!("report" in live) || live.report.failedRefresh || live.report.stale)
        throw Error("Incomplete report");
      rememberLimited(q, live.report);
      return live.report;
    },
    () => startupReport(q) ?? undefined,
    force,
    true,
    waitForFresh,
  );
}
