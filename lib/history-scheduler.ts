import { memoryPressure } from "./reader-budget";
import { availableParallelism, loadavg } from "node:os";
// Shared by server routes emitted into separate Next module graphs.
const host = globalThis as typeof globalThis & {
  oeForeground?: { active: number; last: number };
};
const state = (host.oeForeground ??= { active: 0, last: 0 });
export async function foreground<T>(fn: () => Promise<T>) {
  state.active++;
  try {
    return await fn();
  } finally {
    state.active--;
    state.last = Date.now();
  }
}
export function maintenanceDelay(
  active: number,
  idle: number,
  pressure: boolean,
  overloaded: boolean,
  deferred: number,
) {
  if (deferred >= 120000) return 0;
  if (active || idle < 1500) return 2500;
  if (pressure) return 15000;
  return overloaded ? 6000 : 0;
}
export function backgroundDelay(deferred = 0) {
  return maintenanceDelay(
    state.active,
    Date.now() - state.last,
    memoryPressure(),
    loadavg()[0] > availableParallelism() * 1.4,
    deferred,
  );
}
