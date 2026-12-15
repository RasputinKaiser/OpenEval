// Deliberately run in a new process with the normal filesystem caches.
// Force reconciliation and bypass the saved query answer, never erase indexes.
import fs from "node:fs";
import { quickDashboard } from "../lib/collection/quick-dashboard";
import { quickTelemetry } from "../lib/collection/quick-telemetry";
import { telemetryQuery } from "../lib/collection/session-telemetry";
import { createReader } from "../lib/atlas/query";
import { retainedSources } from "../lib/mining/store";

async function main() {
  const start = performance.now();
  const dashboard = await quickDashboard(false, true, true);
  const mid = performance.now();
  const report = await quickTelemetry(
    telemetryQuery.parse({ days: "30" }),
    true,
    true,
  );
  const end = performance.now();
  if (
    dashboard.stale ||
    dashboard.partial ||
    report.failed ||
    report.value.partial ||
    report.value.stale
  )
    throw Error("Cold refresh incomplete");
  let coldSearch: number | undefined;
  if (fs.existsSync(retainedSources.archive.file)) {
    const result = await createReader({ reuseAnswers: false })({
      view: "passages",
      deep: true,
      semantic: true,
      corpus: "archive",
      feature: "project history",
    });
    if (!result.passages || result.passages.stats.failed)
      throw Error("Archive search incomplete");
    coldSearch = Math.round(performance.now() - end);
  }
  console.log(
    JSON.stringify({
      coldCollection: Math.round(mid - start),
      coldTelemetry: Math.round(end - mid),
      coldSearch,
    }),
  );
}
main().then(
  () => process.exit(0),
  () => {
    console.error("Cold history benchmark failed");
    process.exit(1);
  },
);
