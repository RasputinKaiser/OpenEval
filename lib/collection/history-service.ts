import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../config";
import { resourceBudget } from "../resource-budget";
import { quickDashboard } from "./quick-dashboard";
import { quickTelemetry } from "./quick-telemetry";
import { telemetryQuery } from "./session-telemetry";
import { telemetryStatus } from "./telemetry-worker";
import { serviceState } from "./engine-status";

const runtime = globalThis as typeof globalThis & {
  oeHistoryStop?: () => void;
};
// A dedicated empty SQLite file provides a process lifetime lock. Crash or
// restart releases it without a stale PID, and no history database is locked.
export function startHistoryService(standalone = false) {
  if (runtime.oeHistoryStop) return runtime.oeHistoryStop;
  const state = serviceState();
  let lease: Database.Database | undefined,
    stopped = false,
    timer: NodeJS.Timeout;
  function schedule(ms: number) {
    if (stopped) return;
    timer = setTimeout(tick, ms);
    if (!standalone) timer.unref();
  }
  function stop() {
    stopped = true;
    clearTimeout(timer);
    lease?.close();
    lease = undefined;
    state.phase = "stopped";
    delete runtime.oeHistoryStop;
  }
  async function tick() {
    if (stopped) return;
    let delay = 5000;
    try {
      const budget = resourceBudget();
      if (budget.lowDisk) {
        state.phase = "low space";
        delay = 60000;
        return;
      }
      if (!lease) {
        const folder = path.join(ROOT, "data");
        fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
        const lock = new Database(path.join(folder, "history-service.lock"), {
          timeout: 0,
        });
        try {
          lock.exec("BEGIN IMMEDIATE");
          lease = lock;
        } catch (error) {
          lock.close();
          if ((error as { code?: string }).code !== "SQLITE_BUSY") throw error;
          state.phase = "standby";
          delay = 15000;
          return;
        }
      }
      const status = telemetryStatus(true);
      const age = Date.now() - state.completedAt;
      if (age < budget.autoMs || (age < 180000 && !status.due)) {
        state.phase = "watching";
        return;
      }
      // The first embedded tick runs after a delay. A page may already have
      // reconciled one or both views. Await any work in flight or still fresh
      // in this process. Standalone runs, retries and later ticks still rescan.
      const force = standalone || state.startedAt !== 0;
      state.phase = "refreshing";
      state.startedAt = Date.now();
      // Refresh in sequence so both readers can use the same file journals.
      const dashboard = await quickDashboard(false, force, true);
      if (stopped) return;
      const report = await quickTelemetry(
        telemetryQuery.parse({ days: "30" }),
        force,
        true,
      );
      if (dashboard.refreshError || report.failed)
        throw Error("refresh failed");
      state.completedAt = Date.now();
      state.cycles++;
      state.phase = "watching";
      if (standalone)
        console.log(
          "History refreshed",
          state.cycles,
          dashboard.totalParsedSessions,
          report.value.population,
        );
    } catch {
      state.failures++;
      state.phase = "retrying";
      delay = 30000;
    } finally {
      schedule(delay);
    }
  }
  runtime.oeHistoryStop = stop;
  state.phase = "starting";
  schedule(standalone ? 0 : 800);
  return stop;
}
