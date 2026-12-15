import type { RunnerResult } from "./types";

export function metric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function recordedCost(usage?: RunnerResult["usage"] | null) {
  if (usage?.costSource !== "measured" && usage?.costSource !== "inferred") return null;
  const amount = metric(usage.costUsd);
  return amount === null ? null : { amount, source: usage.costSource };
}

/** Empty transports initialize every counter to zero before usage arrives. */
export function tokenCounts(usage?: RunnerResult["usage"] | null) {
  const input = metric(usage?.inputTokens), output = metric(usage?.outputTokens);
  if (input === null || output === null || !(input || output || metric(usage?.cacheReadTokens) || metric(usage?.cacheCreateTokens))) return null;
  return { input, output };
}

export function outputRate(runner: RunnerResult | null) {
  const duration = metric(runner?.durationMs);
  const counts = tokenCounts(runner?.usage);
  return duration && counts ? metric(counts.output / (duration / 1000)) : null;
}
