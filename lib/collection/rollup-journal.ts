import { createHash } from "node:crypto";
import {
  buildRollup,
  weekStart,
  type RollupReport,
  type ProjectRollup,
} from "./rollup";
import { historyMap } from "./history-map";
import type { LiveSession } from "../live/types";
import { persistCheckpoint, restoreCheckpoint } from "../live/checkpoint-store";

type Row = LiveSession & { sourceId?: string };
type Part = { signature: string; report: RollupReport };
export function incrementalRollup(
  rows: Row[],
  prior: Part[] = [],
  now = Date.now(),
) {
  const groups = Array.from({ length: 32 }, () => [] as Row[]);
  const order = new Map<string, number>();
  for (const row of rows) {
    if (!Number.isFinite(row.startedAt) || row.startedAt <= 0) continue;
    const project = row.project || "(unknown)";
    if (!order.has(project)) order.set(project, order.size);
    // A moved start time dirties both buckets. No subtraction of maxima or
    // inferred-cost flags, which could lose evidence after a deletion.
    groups[Math.floor(row.startedAt / 1000) % groups.length].push(row);
  }
  const calendar = [
    weekStart(now),
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  ];
  let reused = 0;
  const parts = groups.map((group, i) => {
    const signature = createHash("sha256")
      .update(
        JSON.stringify([
          calendar,
          group.map((r) => [
            r.sourceId,
            r.startedAt,
            r.lastEventAt,
            r.project,
            r.inputTokens,
            r.outputTokens,
            r.toolCalls,
            r.costUsd,
            r.metricSources.cost,
            !!(r.parentSessionId || r.isSubagent),
          ]),
        ]),
      )
      .digest("hex");
    if (prior[i]?.signature === signature) {
      reused++;
      return prior[i];
    }
    return {
      signature,
      report: buildRollup(group, {
        now,
        topProjects: Infinity,
        skipHistory: true,
      }),
    };
  });
  const result = buildRollup([], { now, skipHistory: true });
  const projects = new Map<string, ProjectRollup>();
  for (const { report: r } of parts) {
    result.anyEstimatedCost ||= r.anyEstimatedCost;
    for (const k of [
      "heatmapSessions",
      "childSessions",
      "topLevelSessions",
      "heatmapChildSessions",
      "heatmapTopLevelSessions",
    ] as const)
      result[k] += r[k];
    r.heatmap.forEach((day, d) =>
      day.forEach((n, h) => (result.heatmap[d][h] += n)),
    );
    for (const p of r.byProject) {
      const target = projects.get(p.project);
      if (!target) {
        projects.set(p.project, { ...p });
        continue;
      }
      for (const k of [
        "sessions",
        "childSessions",
        "topLevelSessions",
        "costUsd",
        "estimatedCostSessions",
        "tokens",
      ] as const)
        target[k] += p[k];
      target.lastActiveMs = Math.max(target.lastActiveMs, p.lastActiveMs);
    }
    r.weekly.forEach((week, i) => {
      const target = result.weekly[i];
      for (const k of [
        "sessions",
        "childSessions",
        "topLevelSessions",
        "costUsd",
        "estimatedCostSessions",
        "inputTokens",
        "outputTokens",
        "toolCalls",
      ] as const)
        target[k] += week[k];
      for (const [id, totals] of Object.entries(week.harnesses ?? {})) {
        const bucket = (target.harnesses ??= Object.create(null));
        const item = (bucket[id] ??= {
          sessions: 0,
          tokens: 0,
          tools: 0,
          cost: 0,
        });
        for (const k of ["sessions", "cost", "tokens", "tools"] as const)
          item[k] += totals[k];
      }
    });
  }
  for (const week of result.weekly)
    if (week.harnesses) week.harnesses = { ...week.harnesses };
  result.byProject = [...projects.values()]
    .sort(
      (a, b) =>
        b.costUsd - a.costUsd || order.get(a.project)! - order.get(b.project)!,
    )
    .slice(0, 8);
  result.history = historyMap(rows, now);
  return { result, parts, reused };
}
export function dashboardRollup(rows: Row[], legacy: boolean) {
  const key =
    "rollup-partitions-v1/" + JSON.stringify([process.env.HOME, legacy]);
  const prior = restoreCheckpoint(key, "view") as Part[] | undefined;
  const next = incrementalRollup(rows, prior);
  if (next.reused !== next.parts.length)
    persistCheckpoint(key, next.parts, "view");
  return next;
}
