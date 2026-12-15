export interface CostOutcomePoint { c: number; o: number; p: string; methodKey?: string }

export function readableCostOutcomePoints<T extends CostOutcomePoint>(points: T[]): T[] {
  return points.filter((point) => Number.isFinite(point.c) && point.c > 0 && Number.isFinite(point.o) && point.o >= 0 && point.o <= 1);
}

/** Descriptive halves only; refuse to pool different scoring instruments. */
export function costOutcomeSummary(points: CostOutcomePoint[]): { low: number; high: number; lowN: number; highN: number } | null {
  const clean = readableCostOutcomePoints(points);
  const instruments = new Set(clean.map((point) => point.p === "heuristic" ? "heuristic" : point.p === "judged" && point.methodKey ? point.methodKey : "unknown"));
  if (clean.length < 10 || instruments.size !== 1 || instruments.has("unknown")) return null;
  const sorted = [...clean].sort((a, b) => a.c - b.c);
  const half = Math.floor(sorted.length / 2);
  // Tied costs at the boundary do not establish cheaper and dearer cohorts.
  if (sorted[half - 1].c === sorted[half].c) return null;
  const median = (values: number[]) => {
    const ordered = [...values].sort((a, b) => a - b);
    const middle = Math.floor(ordered.length / 2);
    return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
  };
  return { low: median(sorted.slice(0, half).map((p) => p.o)), high: median(sorted.slice(half).map((p) => p.o)), lowN: half, highN: sorted.length - half };
}

export function costLogDomain(points: CostOutcomePoint[]): { min: number; max: number; ticks: number[] } {
  const readable = readableCostOutcomePoints(points);
  const costs = readable.map((point) => Math.log10(point.c));
  const min = costs.length ? Math.floor(Math.min(...costs)) : -2;
  const max = costs.length ? Math.max(min + 1, Math.ceil(Math.max(...costs))) : 2;
  const step = Math.max(1, Math.ceil((max - min) / 6));
  const ticks: number[] = [];
  for (let exponent = min; exponent <= max; exponent += step) ticks.push(10 ** exponent);
  if (ticks[ticks.length - 1] !== 10 ** max) ticks.push(10 ** max);
  return { min, max, ticks };
}
