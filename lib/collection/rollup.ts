import {historyMap} from "./history-map";
import { collectSourceSessions, type LiveSession } from "../live";
import { allCollectionSources, defToSpec } from "./sources";

/**
 * Time-bucketed usage rollups over the full session history (archive included).
 * Pure aggregation of already-parsed sessions — cheap on a warm cache.
 */

export interface RollupBucket {
  harnesses?: Record<string,{sessions:number;tokens:number;tools:number;cost:number}>;
  /** Bucket start, ms epoch (local weeks start Monday). */
  startMs: number;
  label: string; // e.g. "Jun 23"
  sessions: number;
  topLevelSessions: number;
  childSessions: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
  /** Sessions in this bucket whose cost came from inferred token/rate evidence. */
  estimatedCostSessions: number;
}

export interface ProjectRollup {
  project: string;
  sessions: number;
  topLevelSessions: number;
  childSessions: number;
  costUsd: number;
  /** Sessions whose project cost came from inferred token/rate evidence. */
  estimatedCostSessions: number;
  tokens: number;
  lastActiveMs: number;
}

export interface RollupReport {
  history?:ReturnType<typeof historyMap>;
  weekly: RollupBucket[]; // oldest → newest, contiguous
  byProject: ProjectRollup[]; // by cost, top N
  anyEstimatedCost: boolean;
  /** Session starts by [weekday][hour], Monday-first, over the full history. */
  heatmap: number[][];
  heatmapSessions: number;
  topLevelSessions: number;
  childSessions: number;
  heatmapTopLevelSessions: number;
  heatmapChildSessions: number;
}

/** Monday 00:00 local time of the week containing `ms`. */
export function weekStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay(); // 0 = Sunday
  d.setDate(d.getDate() - ((day + 6) % 7));
  return d.getTime();
}

/**
 * `weekStartMs` shifted by `n` calendar weeks. Date arithmetic (not fixed
 * 7*86400000) so keys stay on local Monday 00:00 across DST transitions —
 * fixed-ms stepping drifts an hour and orphans every session past the shift.
 */
function addWeeks(weekStartMs: number, n: number): number {
  const d = new Date(weekStartMs);
  d.setDate(d.getDate() + n * 7);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function buildRollup(sessionsIn?: Array<LiveSession>, opts: { weeks?: number; topProjects?: number; now?:number; skipHistory?:boolean } = {}): RollupReport {
  const weeks = opts.weeks ?? 16;
  const topProjects = opts.topProjects ?? 8;

  let sessions = sessionsIn;
  if (!sessions) {
    sessions = [];
    for (const def of allCollectionSources()) {
      if (!def.parseable) continue;
      sessions.push(...collectSourceSessions(defToSpec(def), 100_000, { includeArchived: true }));
    }
  }

  const now = opts.now??Date.now();
  const newestWeek = weekStart(now);

  const labels=new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric"});
  const buckets = new Map<number, RollupBucket>();
  for (let i = weeks - 1; i >= 0; i--) {
    const w = addWeeks(newestWeek, -i);
    buckets.set(w, {
      startMs: w,
      label: labels.format(w),
      sessions: 0, topLevelSessions: 0, childSessions: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, toolCalls: 0,
      estimatedCostSessions: 0,
    });
  }

  const projects = new Map<string, ProjectRollup>();
  let anyEstimatedCost = false;
  const heatmap: number[][] = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  let heatmapSessions = 0;
  let topLevelSessions = 0;
  let childSessions = 0;
  let heatmapTopLevelSessions = 0;
  let heatmapChildSessions = 0;

  for (const s of sessions) {
    if (!Number.isFinite(s.startedAt) || s.startedAt <= 0) continue;
    if (s.metricSources.cost === "inferred" && s.costUsd > 0) anyEstimatedCost = true;

    const d = new Date(s.startedAt);
    const child = Boolean(s.isSubagent || s.parentSessionId);
    heatmap[(d.getDay() + 6) % 7][d.getHours()]++;
    heatmapSessions++;
    if (child) {
      childSessions++;
      heatmapChildSessions++;
    } else {
      topLevelSessions++;
      heatmapTopLevelSessions++;
    }

    const w = weekStart(s.startedAt);
    const b = buckets.get(w);
    if (b) {
      const source=(s as LiveSession & {sourceId?:string}).sourceId;
      if(source){
        const parts=b.harnesses ??= Object.create(null);
        const part=parts[source] ??= {sessions:0,tokens:0,tools:0,cost:0};
        part.sessions++;
        part.tokens+=(s.inputTokens||0)+(s.outputTokens||0);
        part.tools+=s.toolCalls||0;
        part.cost+=s.costUsd||0;
      }
      b.sessions++;
      if (child) b.childSessions++; else b.topLevelSessions++;
      b.costUsd += s.costUsd || 0;
      b.inputTokens += s.inputTokens || 0;
      b.outputTokens += s.outputTokens || 0;
      b.toolCalls += s.toolCalls || 0;
      if (s.metricSources.cost === "inferred" && s.costUsd > 0) b.estimatedCostSessions++;
    }

    const key = s.project || "(unknown)";
    const p = projects.get(key) ?? { project: key, sessions: 0, topLevelSessions: 0, childSessions: 0, costUsd: 0, estimatedCostSessions: 0, tokens: 0, lastActiveMs: 0 };
    p.sessions++;
    if (child) p.childSessions++; else p.topLevelSessions++;
    p.costUsd += s.costUsd || 0;
    if (s.metricSources.cost === "inferred" && s.costUsd > 0) p.estimatedCostSessions++;
    p.tokens += (s.inputTokens || 0) + (s.outputTokens || 0);
    p.lastActiveMs = Math.max(p.lastActiveMs, s.lastEventAt || 0);
    projects.set(key, p);
  }

  // React server components require plain objects when handing data to the client.
  for (const bucket of buckets.values()) {
    if (bucket.harnesses) bucket.harnesses = { ...bucket.harnesses };
  }
  return {
    history:opts.skipHistory?undefined:historyMap(sessions,now),
    weekly: [...buckets.values()].sort((a, b) => a.startMs - b.startMs),
    byProject: [...projects.values()].sort((a, b) => b.costUsd - a.costUsd).slice(0, topProjects),
    anyEstimatedCost,
    heatmap,
    heatmapSessions,
    topLevelSessions,
    childSessions,
    heatmapTopLevelSessions,
    heatmapChildSessions,
  };
}
