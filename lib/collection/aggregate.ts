import {persistCheckpoint,restoreCheckpoint} from "../live/checkpoint-store";
import {openRouterSnapshotFetchedAt} from "../pricing-catalog";
import crypto from "node:crypto";
import fs from "node:fs";
import { collectSourceSessions, scanSourceSessions, type CollectedSourceFiles, type LiveAggregate, type LiveSession } from "../live";
import { allCollectionSources, defToSpec, type CollectionSourceDef } from "./sources";
import { discoverKnownSources, discoverUnknownCandidates, type DiscoveredSource, type UnknownCandidate } from "./discover";
import { displayModelId, pricingProvenanceDate, PRICING_SOURCE } from "../pricing";
import {
  emptyParseWarningCounts,
  mergeParseWarningCounts,
  type ParseWarningCounts,
} from "../live/warning-taxonomy";

export interface CollectedSourceSummary {
  id: string;
  label: string;
  format: string;
  parseable: boolean;
  status: "present" | "empty" | "absent";
  filesFound: number; // sessions/files discovered on disk
  parsedSessions: number; // sessions actually parsed into metrics (parseable only)
  archivedSessions: number; // sessions whose files were pruned; kept from the parse archive
  totalCostUsd: number;
  costEstimated: boolean; // true when cost was inferred from tokens, not recorded by the harness
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheCreateTokens: number;
  totalToolCalls: number;
  /** Provenance counters over parsed sessions; archived rows are included. */
  sessionsWithMeasuredUsage?: number;
  sessionsWithMeasuredDuration?: number;
  sessionsWithInferredDuration?: number;
  subagentSessions?: number;
  sessionsWithMeasuredModel?: number;
  sessionsWithMissingModel?: number;
  sessionsWithInferredModel?: number;
  sessionsWithMissingTokens?: number;
  sessionsWithInferredCost?: number;
  sessionsWithMalformedLines?: number;
  staleSessions?: number;
  /** Actionable parser-warning categories; source metadata is excluded. */
  parseWarningCounts?: ParseWarningCounts;
  pricedSessions: number;
  measuredCostSessions: number;
  listedRateSessions: number;
  familyRateSessions: number;
  fallbackRateSessions: number;
  avgDataQuality: number;
  lastActivityMs: number | null;
  scanWarnings: string[];
  note?: string;
  /** Detect-only inventory is a lower bound because its bounded walk hit depth/cap. */
  inventoryTruncated?: boolean;
  inventoryTruncationReasons?: string[];
  /** Parsed population carries an incomplete/unsupported-file caveat. */
  coveragePartial?: boolean;
  /**
   * True when a scan budget or parser safety cap stopped before this source's
   * on-disk files were all parsed: live-file metrics cover only the newest
   * parsed subset, plus
   * archived history already sitting in the parse cache (merging it costs no
   * transcript reads, so it is never cut). filesFound stays the honest
   * on-disk count. Absent/false = fully scanned.
   */
  scanTruncated?: boolean;
}

export interface ModelRollup {
  model: string;
  sessions: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number;
  toolCalls: number;
  toolErrors: number;
  pricedSessions: number;
  measuredCostSessions: number;
  allocatedCostSessions: number;
  listedRateSessions: number;
  familyRateSessions: number;
  fallbackRateSessions: number;
  inferredModelSessions: number;
}

export interface ToolRollup {
  name: string;
  calls: number;
  errors: number;
}

/**
 * Lean projection of a session for list UIs. The full LiveSession (trace
 * graph, tool summaries, usage segments, mode/queue/file activity) stays
 * server-side — shipping it made list pages multi-megabyte and slow to
 * hydrate. Add a field here only when a list actually renders it.
 */
export interface CollectionSessionItem {
  sessionId: string;
  isSubagent?: boolean;
  parentSessionId?: string | null;
  agentLabel?: string | null;
  sourceId: string;
  sourceLabel: string;
  displayTitle: string | null;
  lastPromptPreview: string | null;
  project: string;
  model: string | null;
  path?: string;
  archived?: boolean;
  startedAt: number;
  lastEventAt: number;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
  toolErrors: number;
  dataQuality: number;
}

/**
 * Stable collection-row identity. Session ids are source-local in practice;
 * qualifying them with the source prevents cross-harness collisions in
 * pagination, React keys, and client-side continuation dedupe. A path is a
 * discovery detail, not part of the session identity.
 */
export function collectionSessionIdentity(
  session: Pick<CollectionSessionItem, "sourceId" | "sessionId" | "path">,
): string {
  return `${session.sourceId}\u0000${session.sessionId}`;
}

export function toCollectionSessionItem(s: LiveSession, sourceId: string, sourceLabel: string): CollectionSessionItem {
  return {
    sessionId: s.sessionId,
    isSubagent: s.isSubagent,
    parentSessionId: s.parentSessionId,
    agentLabel: s.agentLabel,
    sourceId,
    sourceLabel,
    displayTitle: s.displayTitle,
    lastPromptPreview: s.lastPromptPreview,
    project: s.project,
    model: displayModelId(s.model),
    path: s.path,
    archived: s.archived,
    startedAt: s.startedAt,
    lastEventAt: s.lastEventAt,
    durationMs: s.durationMs,
    inputTokens: s.inputTokens,
    outputTokens: s.outputTokens,
    toolCalls: s.toolCalls,
    toolErrors: s.toolErrors,
    dataQuality: s.dataQuality,
  };
}

export interface AllSourcesResult {
  /** Stable reference time used by server and client for deterministic relative labels. */
  generatedAtMs: number;
  /** Request-path snapshot state; optional for compatibility with older payloads. */
  stale?: boolean;
  refreshing?: boolean;
  refreshError?: string;
  sources: CollectedSourceSummary[];
  unknown: UnknownCandidate[];
  sessions: CollectionSessionItem[];
  presentSources: number;
  totalFiles: number;
  totalParsedSessions: number;
  totalArchivedSessions: number;
  totalCostUsd: number;
  anyEstimatedCost: boolean;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheCreateTokens: number;
  totalToolCalls: number;
  /** Parsed-session provenance counters, distinct from on-disk file inventory. */
  totalMeasuredUsageSessions?: number;
  totalMeasuredDurationSessions?: number;
  totalInferredDurationSessions?: number;
  totalSubagentSessions?: number;
  totalMeasuredModelSessions?: number;
  totalMissingModelSessions?: number;
  totalInferredModelSessions?: number;
  totalMissingTokenSessions?: number;
  totalInferredCostSessions?: number;
  totalMalformedLineSessions?: number;
  totalStaleSessions?: number;
  /** Actionable parser-warning sessions across every parsed source. */
  parseWarningCounts?: ParseWarningCounts;
  /** On-disk files split by parser support; these are not session coverage ratios. */
  totalParseableFiles?: number;
  totalDetectOnlyFiles?: number;
  /** True when at least one detect-only inventory count is only a lower bound. */
  inventoryPartial?: boolean;
  inventoryPartialSources?: string[];
  /** Parsed-source caveats are distinct from a caller time-budget partial scan. */
  coveragePartial?: boolean;
  coveragePartialSources?: string[];
  totalPricedSessions: number;
  totalMeasuredCostSessions: number;
  totalListedRateSessions: number;
  totalFamilyRateSessions: number;
  totalFallbackRateSessions: number;
  pricingListDate: string;
  pricingSource: string;
  byModel: ModelRollup[];
  byTool: ToolRollup[];
  /**
   * Provenance honesty for time-boxed scans: true when a scan budget cut the
   * parse short, so totals/sessions cover only what was parsed in time.
   * Partial results are always labeled — never silently truncated — and a
   * partial result is never memoized as the canonical snapshot. Optional only
   * for client-side empty placeholders; every computed result carries both.
   */
  partial?: boolean;
  /** Ids of the sources whose parse the budget cut short (empty when !partial). */
  partialSources?: string[];
}

/** Merge per-source model rollups into one cross-source list, by cost desc. */
export function mergeModelRollups(lists: ModelRollup[][]): ModelRollup[] {
  const merged = new Map<string, ModelRollup>();
  for (const list of lists) {
    for (const m of list) {
      const cur = merged.get(m.model) ?? {
        model: m.model, sessions: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0,
        toolCalls: 0, toolErrors: 0, pricedSessions: 0, measuredCostSessions: 0, allocatedCostSessions: 0, listedRateSessions: 0,
        familyRateSessions: 0, fallbackRateSessions: 0, inferredModelSessions: 0,
      };
      cur.sessions += m.sessions;
      cur.inputTokens += m.inputTokens;
      cur.outputTokens += m.outputTokens;
      cur.cacheReadTokens += m.cacheReadTokens;
      cur.costUsd += m.costUsd;
      cur.toolCalls += m.toolCalls;
      cur.toolErrors += m.toolErrors;
      cur.pricedSessions += m.pricedSessions;
      cur.measuredCostSessions += m.measuredCostSessions;
      cur.allocatedCostSessions += m.allocatedCostSessions;
      cur.listedRateSessions += m.listedRateSessions;
      cur.familyRateSessions += m.familyRateSessions;
      cur.fallbackRateSessions += m.fallbackRateSessions;
      cur.inferredModelSessions += m.inferredModelSessions;
      merged.set(m.model, cur);
    }
  }
  return [...merged.values()].sort((a, b) => b.costUsd - a.costUsd || b.sessions - a.sessions);
}

/**
 * Merge per-source tool tallies into one cross-source list, by calls desc.
 * Sources report only their own top tools, so counts below the head of the
 * list are floors, not exact totals.
 */
export function mergeToolRollups(lists: ToolRollup[][], top = 12): ToolRollup[] {
  const merged = new Map<string, ToolRollup>();
  for (const list of lists) {
    for (const t of list) {
      const cur = merged.get(t.name) ?? { name: t.name, calls: 0, errors: 0 };
      cur.calls += t.calls;
      cur.errors += t.errors;
      merged.set(t.name, cur);
    }
  }
  return [...merged.values()].sort((a, b) => b.calls - a.calls).slice(0, top);
}

/**
 * Collect across EVERY known source (any harness), merging on-disk discovery
 * with the actual parsed scan. Detect-only sources contribute presence + file
 * counts but no metrics; parseable sources contribute real sessions. Sessions
 * are tagged with their source and globally sorted by recency.
 *
 * Totals are computed over the FULL history of every source (the persistent
 * parse cache makes this cheap after the first scan); `limit` only caps the
 * recent-sessions table returned for display.
 */
const FULL_HISTORY = 100_000;

/** Sessions retained in the memoized result; per-call `limit` slices down from this. */
const SESSION_ITEM_CAP = 10_000;

/**
 * Scan-budget escape hatch. A first-ever cold parse of a large corpus (700+
 * Codex rollouts, 1,100+ timeline sessions) can take tens of seconds; a
 * budgeted caller gets whatever parsed inside the deadline plus an honest
 * `partial: true` instead of blocking unboundedly.
 *
 * The mechanism piggybacks on the two-tier parse cache: files are parsed
 * newest-first in bounded chunks (each chunk primes the cache), checking the
 * deadline between chunks. Whatever a partial pass primed stays cached, so
 * repeated budgeted calls make monotonic progress and eventually complete —
 * that is the resume story. With no deadline this path is skipped entirely
 * and the scan is byte-for-byte the unbudgeted one.
 */
const BUDGET_PRIME_CHUNK = 25;

interface SourceParsePlan {
  collected: CollectedSourceFiles;
  truncated: boolean;
  totalFiles: number;
}

function planBudgetedParse(
  byId: Map<string, DiscoveredSource>,
  deadlineMs: number,
  reparseFiles?: ReadonlySet<string>,
): Map<string, SourceParsePlan> {
  const plan = new Map<string, SourceParsePlan>();
  for (const def of hooks.sources()) {
    const disc = byId.get(def.id);
    if (!def.parseable || disc?.status !== "present" || !disc.collected) continue;
    // Newest-first so a truncated pass covers the most recent (most relevant)
    // sessions — the same order the display slice uses.
    const files = [...disc.collected.files].sort((a, b) => b.mtime - a.mtime);
    // Content-rewritten files (sentinel-dirty) are NEVER cut by the budget:
    // the sentinel pass already advanced their baseline, so a file truncated
    // out here would keep serving its stale cache row forever with no future
    // dirty re-detection. Correctness outranks the deadline for these few.
    const dirty = reparseFiles?.size ? files.filter((f) => reparseFiles.has(f.file)) : [];
    const clean = dirty.length ? files.filter((f) => !reparseFiles!.has(f.file)) : files;
    let cut = clean.length;
    for (let i = 0; i < clean.length; i += BUDGET_PRIME_CHUNK) {
      if (Date.now() >= deadlineMs) {
        cut = i;
        break;
      }
      const chunk = clean.slice(i, i + BUDGET_PRIME_CHUNK);
      // Prime the parse caches only; output is discarded. The real scan below
      // re-reads these as in-memory cache hits.
      collectSourceSessions(defToSpec(def), chunk.length, {
        preCollected: { files: chunk, scanWarnings: [] },
        reparseFiles,
      });
    }
    plan.set(def.id, {
      collected: { files: [...dirty, ...clean.slice(0, cut)], scanWarnings: disc.collected.scanWarnings },
      truncated: cut < clean.length,
      totalFiles: files.length,
    });
  }
  return plan;
}

const activeCollections = new WeakMap<CollectedSourceSummary[],AllSourcesResult>();
export function currentCollection(data:AllSourcesResult) {
  const current=activeCollections.get(data.sources);
  return current ? {...current,generatedAtMs:data.generatedAtMs,sessions:current.sessions.slice(0,data.sessions.length)} : data;
}

function computeAllSources(
  discovered: DiscoveredSource[],
  byId: Map<string, DiscoveredSource>,
  reparseFiles?: ReadonlySet<string>,
  plan?: Map<string, SourceParsePlan>,
  history?: CollectedSession[],
  dashboardScan?: typeof scanSourceSessions,
): AllSourcesResult {
  const summaries: CollectedSourceSummary[] = [];
  const allSessions: CollectionSessionItem[] = [];
  const listSources:string[]=[];
  const modelLists: ModelRollup[][] = [];
  const toolLists: ToolRollup[][] = [];

  for (const def of hooks.sources()) {
    const disc = byId.get(def.id);
    const base: CollectedSourceSummary = {
      id: def.id,
      label: def.label,
      format: def.format,
      parseable: def.parseable,
      status: disc?.status ?? "absent",
      filesFound: disc?.sessionCount ?? 0,
      parsedSessions: 0,
      archivedSessions: 0,
      totalCostUsd: 0,
      costEstimated: false,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCacheCreateTokens: 0,
      totalToolCalls: 0,
      sessionsWithMeasuredUsage: 0,
      sessionsWithMeasuredDuration: 0,
      sessionsWithInferredDuration: 0,
      subagentSessions: 0,
      sessionsWithMeasuredModel: 0,
      sessionsWithMissingModel: 0,
      sessionsWithInferredModel: 0,
      sessionsWithMissingTokens: 0,
      sessionsWithInferredCost: 0,
      sessionsWithMalformedLines: 0,
      staleSessions: 0,
      parseWarningCounts: emptyParseWarningCounts(),
      pricedSessions: 0,
      measuredCostSessions: 0,
      listedRateSessions: 0,
      familyRateSessions: 0,
      fallbackRateSessions: 0,
      avgDataQuality: 0,
      lastActivityMs: disc?.lastActivityMs ?? null,
      scanWarnings: disc?.scanTruncated
        ? [`detect-only inventory is a lower bound: bounded discovery reached ${disc.scanTruncationReasons?.join(" and ") || "its scan limit"}`]
        : [],
      note: def.note,
      inventoryTruncated: disc?.scanTruncated,
      inventoryTruncationReasons: disc?.scanTruncationReasons,
    };

    if (def.parseable) {
      // A source can be physically empty or absent while its parse archive
      // still contains sessions whose files were pruned. Always ask parseable
      // sources for their on-disk + archived view; the physical status above
      // remains truthful and separate from longitudinal retention.
      // Reuse discovery's walk (files + warnings) instead of re-walking the
      // whole source tree for the scan.
      // Retain up to SESSION_ITEM_CAP per source (not the default 100) so the
      // memoized cross-source list can satisfy large ?limit= requests.
      // A budgeted pass substitutes its (possibly truncated) newest-first list.
      const planned = plan?.get(def.id);
      const scan = dashboardScan ?? hooks.scan ?? scanSourceSessions;
      const spec = defToSpec(def);
      const opts = { includeArchived: true, preCollected: planned?.collected ?? disc?.collected, sessionRetention: SESSION_ITEM_CAP, reparseFiles };
      let captured = false;
      const collect = (rows: readonly LiveSession[]) => {
        captured = true;
        if (history) for (const row of rows) history.push({ ...row, sourceId: def.id, sourceLabel: def.label });
      };
      const agg: LiveAggregate = scan(spec, FULL_HISTORY, { ...opts, onSessions: hooks.scan ? undefined : collect });
      // Custom scanners may deliberately truncate their own output.
      if (history && !captured) collect(collectSourceSessions(spec, FULL_HISTORY, opts));
      base.archivedSessions = agg.archivedSessions;
      base.parsedSessions = agg.totalSessions;
      base.totalCostUsd = agg.totalCostUsd;
      base.totalInputTokens = agg.totalInputTokens;
      base.totalOutputTokens = agg.totalOutputTokens;
      base.totalCacheReadTokens = agg.usageSummary.totalCacheReadTokens;
      base.totalCacheCreateTokens = agg.usageSummary.totalCacheCreateTokens;
      base.totalToolCalls = agg.totalToolCalls;
      base.sessionsWithMeasuredUsage = agg.usageSummary.sessionsWithMeasuredUsage;
      base.sessionsWithMeasuredDuration = agg.sessionsWithMeasuredDuration;
      base.sessionsWithInferredDuration = agg.sessionsWithInferredDuration;
      base.subagentSessions = agg.subagentSessions;
      base.sessionsWithMeasuredModel = agg.sessionsWithMeasuredModel;
      base.sessionsWithMissingModel = agg.sessionsWithMissingModel;
      base.sessionsWithInferredModel = agg.sessionsWithInferredModel;
      base.sessionsWithMissingTokens = agg.sessionsWithMissingTokens;
      base.sessionsWithInferredCost = agg.sessionsWithInferredCost;
      base.sessionsWithMalformedLines = agg.sessionsWithMalformedLines;
      base.staleSessions = agg.staleSessions;
      base.pricedSessions = agg.usageSummary.sessionsWithPricedUsage;
      base.measuredCostSessions = agg.usageSummary.sessionsWithMeasuredCost;
      base.listedRateSessions = agg.usageSummary.sessionsWithListedRate;
      base.familyRateSessions = agg.usageSummary.sessionsWithFamilyRate;
      base.fallbackRateSessions = agg.usageSummary.sessionsWithFallbackRate;
      listSources.push(def.id);
      modelLists.push(agg.byModel.map((m) => ({
        model: m.model, sessions: m.sessions, inputTokens: m.inputTokens, outputTokens: m.outputTokens,
        cacheReadTokens: m.cacheReadTokens, costUsd: m.costUsd, toolCalls: m.toolCalls, toolErrors: m.errors,
        pricedSessions: m.pricedSessions, measuredCostSessions: m.measuredCostSessions, allocatedCostSessions: m.allocatedCostSessions,
        listedRateSessions: m.listedRateSessions, familyRateSessions: m.familyRateSessions,
        fallbackRateSessions: m.fallbackRateSessions, inferredModelSessions: m.inferredModelSessions,
      })));
      toolLists.push(agg.byTool.map((t) => ({ name: t.name, calls: t.calls, errors: t.errors })));
      base.avgDataQuality = agg.avgDataQuality;
      base.scanWarnings = agg.scanWarnings;
      if (agg.scanCoverage?.partial) base.coveragePartial = true;
      if (planned?.truncated) {
        base.scanTruncated = true;
        base.scanWarnings = [
          ...base.scanWarnings,
          `scan budget exhausted: parsed ${planned.collected.files.length} of ${planned.totalFiles} on-disk session files (newest first); live totals cover only that subset, plus archived history already in the parse cache`,
        ];
      }
      if (agg.scanCoverage?.truncated) {
        base.scanTruncated = true;
        base.scanWarnings = [
          ...base.scanWarnings,
          `scan cap reached: parsed ${agg.scanCoverage.scannedFiles - agg.scanCoverage.droppedFiles} of ${agg.scanCoverage.discoveredFiles} discovered session files; ${agg.scanCoverage.unscannedFiles} older files were not scanned`,
        ];
      }
      base.costEstimated = agg.sessionsWithInferredCost > 0;
      base.parseWarningCounts = agg.parseWarningCounts;
      for (const s of agg.sessions) {
        allSessions.push(toCollectionSessionItem(s, def.id, def.label));
      }
    }
    summaries.push(base);
  }

  allSessions.sort((a, b) => {
    const byTime = b.lastEventAt - a.lastEventAt;
    if (byTime !== 0) return byTime;
    const aKey = collectionSessionIdentity(a);
    const bKey = collectionSessionIdentity(b);
    return aKey < bKey ? -1 : aKey > bKey ? 1 : 0;
  });
  const sessions = allSessions.slice(0, SESSION_ITEM_CAP);

  // Unknown candidates: exclude every known root from the heuristic scan.
  const knownRoots = discovered.flatMap((d) => d.roots);
  const unknown = discoverUnknownWithCache(knownRoots);

  const summarize=(summaries:CollectedSourceSummary[],sessions:CollectionSessionItem[],modelLists:ModelRollup[][],toolLists:ToolRollup[][]):AllSourcesResult=>({
      generatedAtMs: Date.now(),
      sources: summaries.sort((a, b) => b.filesFound - a.filesFound || a.label.localeCompare(b.label)),
      unknown,
      sessions,
      presentSources: summaries.filter((s) => s.status === "present").length,
      totalFiles: summaries.reduce((a, s) => a + s.filesFound, 0),
      totalParsedSessions: summaries.reduce((a, s) => a + s.parsedSessions, 0),
      totalArchivedSessions: summaries.reduce((a, s) => a + s.archivedSessions, 0),
      totalCostUsd: summaries.reduce((a, s) => a + s.totalCostUsd, 0),
      anyEstimatedCost: summaries.some((s) => s.costEstimated),
      totalInputTokens: summaries.reduce((a, s) => a + s.totalInputTokens, 0),
      totalOutputTokens: summaries.reduce((a, s) => a + s.totalOutputTokens, 0),
      totalCacheReadTokens: summaries.reduce((a, s) => a + s.totalCacheReadTokens, 0),
      totalCacheCreateTokens: summaries.reduce((a, s) => a + s.totalCacheCreateTokens, 0),
      totalToolCalls: summaries.reduce((a, s) => a + s.totalToolCalls, 0),
      totalMeasuredUsageSessions: summaries.reduce((a, s) => a + (s.sessionsWithMeasuredUsage ?? 0), 0),
      totalMeasuredDurationSessions: summaries.reduce((a, s) => a + (s.sessionsWithMeasuredDuration ?? 0), 0),
      totalInferredDurationSessions: summaries.reduce((a, s) => a + (s.sessionsWithInferredDuration ?? 0), 0),
      totalSubagentSessions: summaries.reduce((a, s) => a + (s.subagentSessions ?? 0), 0),
      totalMeasuredModelSessions: summaries.reduce((a, s) => a + (s.sessionsWithMeasuredModel ?? 0), 0),
      totalMissingModelSessions: summaries.reduce((a, s) => a + (s.sessionsWithMissingModel ?? 0), 0),
      totalInferredModelSessions: summaries.reduce((a, s) => a + (s.sessionsWithInferredModel ?? 0), 0),
      totalMissingTokenSessions: summaries.reduce((a, s) => a + (s.sessionsWithMissingTokens ?? 0), 0),
      totalInferredCostSessions: summaries.reduce((a, s) => a + (s.sessionsWithInferredCost ?? 0), 0),
      totalMalformedLineSessions: summaries.reduce((a, s) => a + (s.sessionsWithMalformedLines ?? 0), 0),
      totalStaleSessions: summaries.reduce((a, s) => a + (s.staleSessions ?? 0), 0),
      parseWarningCounts: mergeParseWarningCounts(summaries.map((s) => s.parseWarningCounts ?? emptyParseWarningCounts())),
      totalParseableFiles: summaries.reduce((a, s) => a + (s.parseable ? s.filesFound : 0), 0),
      totalDetectOnlyFiles: summaries.reduce((a, s) => a + (!s.parseable ? s.filesFound : 0), 0),
      inventoryPartial: summaries.some((s) => s.inventoryTruncated),
      inventoryPartialSources: summaries.filter((s) => s.inventoryTruncated).map((s) => s.id),
      coveragePartial: summaries.some((s) => s.coveragePartial),
      coveragePartialSources: summaries.filter((s) => s.coveragePartial).map((s) => s.id),
      totalPricedSessions: summaries.reduce((a, s) => a + s.pricedSessions, 0),
      totalMeasuredCostSessions: summaries.reduce((a, s) => a + s.measuredCostSessions, 0),
      totalListedRateSessions: summaries.reduce((a, s) => a + s.listedRateSessions, 0),
      totalFamilyRateSessions: summaries.reduce((a, s) => a + s.familyRateSessions, 0),
      totalFallbackRateSessions: summaries.reduce((a, s) => a + s.fallbackRateSessions, 0),
      pricingListDate: pricingProvenanceDate(),
      pricingSource: PRICING_SOURCE,
      byModel: mergeModelRollups(modelLists),
      byTool: mergeToolRollups(toolLists),
      partial: summaries.some((s) => s.scanTruncated),
      partialSources: summaries.filter((s) => s.scanTruncated).map((s) => s.id),
  });
  const result=summarize(summaries,sessions,modelLists,toolLists);
  const active=(_:unknown,i:number)=>listSources[i]!=="ncode";
  activeCollections.set(result.sources,summarize(summaries.filter(s=>s.id!=="ncode"),
    allSessions.filter(s=>s.sourceId!=="ncode").slice(0,SESSION_ITEM_CAP),modelLists.filter(active),toolLists.filter(active)));
  return result;
}

/** A parsed session tagged with the source it came from. */
export type CollectedSession = LiveSession & { sourceId: string; sourceLabel: string };

interface CollectionSnapshot {
  fingerprint: string;
  result: AllSourcesResult;
  /** Full history of every parseable source (archived included), source-tagged. */
  sessions: CollectedSession[];
}

/**
 * Concurrent requests within this window share the last fingerprint check
 * instead of re-statting every session file per request. `fresh: true`
 * bypasses it (revalidate NOW) — it does not force a recompute.
 */
const FINGERPRINT_TTL_MS = 3_000;
const UNKNOWN_DISCOVERY_TTL_MS = 30_000;

/**
 * Test seams (the `_setCacheDbForTest` pattern): the real source registry and
 * discovery walk both point at fixed home-dir roots, so memo behavior is only
 * testable by injecting temp-dir equivalents.
 */
interface CollectionHooks {
  discover: () => DiscoveredSource[];
  sources: () => CollectionSourceDef[];
  unknown: (knownRoots: string[]) => UnknownCandidate[];
  /** Test-only scanner seam for exercising hard scan-cap coverage. */
  scan?: typeof scanSourceSessions;
  /** Test-only override; production always uses FINGERPRINT_TTL_MS. */
  fingerprintTtlMs?: number;
  /** Test-only override; production refreshes the expensive unknown-source walk every 30s. */
  unknownTtlMs?: number;
}

const DEFAULT_HOOKS: CollectionHooks = {
  discover: discoverKnownSources,
  sources: allCollectionSources,
  unknown: discoverUnknownCandidates,
};

let hooks: CollectionHooks = DEFAULT_HOOKS;

export function _setCollectionHooksForTest(overrides: Partial<CollectionHooks> | null): void {
  hooks = overrides ? { ...DEFAULT_HOOKS, ...overrides } : DEFAULT_HOOKS;
  snapshot = null;
  lastValidatedAt = 0;
  sentinelCache.clear();
  unknownCache = null;
  unknownValidatedAt = 0;
  unknownRootsKey = "";
}

let unknownCache: UnknownCandidate[] | null = null;
let unknownValidatedAt = 0;
let unknownRootsKey = "";

function discoverUnknownWithCache(knownRoots: string[]): UnknownCandidate[] {
  const now = Date.now();
  const ttlMs = hooks.unknownTtlMs ?? UNKNOWN_DISCOVERY_TTL_MS;
  const rootsKey = [...knownRoots].sort().join("\0");
  if (unknownCache && rootsKey === unknownRootsKey && now - unknownValidatedAt < ttlMs) return unknownCache;
  // Disposable dashboard workers cannot share the in-process discovery TTL.
  // This inventory only suggests unconfigured sources, never feeds totals.
  const key="unknown-roots-v1/"+JSON.stringify([process.env.HOME,rootsKey]);
  if(hooks===DEFAULT_HOOKS){
    const saved=restoreCheckpoint(key,"view") as {at:number;rows:UnknownCandidate[]}|undefined;
    if(saved && now>=saved.at && now-saved.at<ttlMs) return saved.rows;
  }
  unknownCache = hooks.unknown(knownRoots);
  if(hooks===DEFAULT_HOOKS)persistCheckpoint(key,{at:now,rows:unknownCache},"view");
  unknownValidatedAt = now;
  unknownRootsKey = rootsKey;
  return unknownCache;
}

/**
 * Corpus identity from the discovery walk (which already stats every session
 * file): per-source status plus every file's (path, mtime, size). Any file
 * added, removed, renamed, touched, or resized changes the fingerprint; an
 * unchanged fingerprint proves the memoized parse still matches the disk.
 */
export function fingerprintDiscovery(discovered: DiscoveredSource[]): string {
  const h = crypto.createHash("sha256");
  for (const d of discovered) {
    h.update(`${d.id} ${d.status} ${d.sessionCount} ${d.lastActivityMs ?? -1}`);
    if (d.collected) {
      const files = [...d.collected.files].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
      if(d.format==="opencode-sqlite")for(const f of files){
        const wal=fs.statSync(f.file+"-wal",{throwIfNoEntry:false});
        if(wal)h.update([wal.size,wal.mtimeMs,wal.ctimeMs].join("/"));
      }
      for (const f of files) h.update(`${f.file} ${f.mtime} ${f.size}`);
    }
  }
  return h.digest("hex");
}

/**
 * Content sentinel: sha256 of the first + last 4KB of a file (the whole file
 * when it fits in one 8KB span), read via positioned `readSync` so a
 * multi-hundred-MB transcript costs two small reads. The stat fingerprint
 * above is blind to a rewrite that lands on the same (mtime, size) tuple —
 * `utimesSync`-restoring writers, editors that preserve timestamps, coarse
 * mtime clocks — and BOTH parse-cache tiers key on that same tuple, so such a
 * rewrite would otherwise serve a stale parse forever.
 *
 * Known limits (accepted): the baseline is in-process, so a same-tuple rewrite
 * that happens while the server is down baselines as a first sighting on
 * restart (the persistent cache row stays stale); and an edit confined to the
 * interior of a >8KB file with head+tail bytes unchanged is invisible.
 */
const SENTINEL_SPAN = 4096;

interface SentinelEntry { mtime: number; size: number; sentinel: string }

const sentinelCache = new Map<string, SentinelEntry>();

function readSentinel(file: string, size: number): string | null {
  let fd: number;
  try {
    fd = fs.openSync(file, "r");
  } catch {
    return null;
  }
  try {
    const h = crypto.createHash("sha256");
    if (size <= SENTINEL_SPAN * 2) {
      const buf = Buffer.allocUnsafe(size);
      const n = fs.readSync(fd, buf, 0, size, 0);
      h.update(buf.subarray(0, n));
    } else {
      const buf = Buffer.allocUnsafe(SENTINEL_SPAN);
      const head = fs.readSync(fd, buf, 0, SENTINEL_SPAN, 0);
      h.update(buf.subarray(0, head));
      const tail = fs.readSync(fd, buf, 0, SENTINEL_SPAN, size - SENTINEL_SPAN);
      h.update(buf.subarray(0, tail));
    }
    return h.digest("hex");
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Re-read every discovered file's sentinel and refresh the cache. Returns the
 * files whose content changed under an UNCHANGED (mtime, size) tuple — the
 * rewrites the stat fingerprint cannot see. First sightings (and files whose
 * stat changed, which the fingerprint already catches) just record a baseline.
 * A vanished/unreadable file drops its entry; the next stat pass owns that.
 */
function sentinelDirtyFiles(discovered: DiscoveredSource[]): Set<string> {
  const dirty = new Set<string>();
  const seen = new Set<string>();
  for (const d of discovered) {
    if (!d.collected) continue;
    for (const f of d.collected.files) {
      seen.add(f.file);
      const sentinel = readSentinel(f.file, f.size);
      if (sentinel == null) {
        sentinelCache.delete(f.file);
        continue;
      }
      const prev = sentinelCache.get(f.file);
      if (prev && prev.mtime === f.mtime && prev.size === f.size && prev.sentinel !== sentinel) dirty.add(f.file);
      sentinelCache.set(f.file, { mtime: f.mtime, size: f.size, sentinel });
    }
  }
  // Prune entries for files no longer on disk so the map tracks the corpus.
  for (const file of sentinelCache.keys()) {
    if (!seen.has(file)) sentinelCache.delete(file);
  }
  return dirty;
}

/**
 * Full discovery + parse is 0.4–2s+ and runs synchronously inside server-
 * component renders — and one render used to run it up to three times
 * (sources scan, rollup, timeline). Instead of a blind 5s TTL, the memo is
 * keyed by the corpus fingerprint: each request re-runs only the cheap
 * discovery stat pass and serves the memoized parse while the fingerprint
 * matches. Memoized data is never served across a fingerprint change.
 */
let snapshot: CollectionSnapshot | null = null;
let lastValidatedAt = 0;

function getSnapshot(opts: { fresh?: boolean; budgetMs?: number } = {}): CollectionSnapshot {
  const now = Date.now();
  const ttlMs = hooks.fingerprintTtlMs ?? FINGERPRINT_TTL_MS;
  if (!opts.fresh && snapshot && now - lastValidatedAt < ttlMs) return snapshot;
  const discovered = hooks.discover();
  const fingerprint = fingerprintDiscovery(discovered)+":"+openRouterSnapshotFetchedAt();
  const prev = snapshot;
  const statChanged = !prev || prev.fingerprint !== fingerprint;
  // Sentinel pass: on `fresh` revalidation (and alongside any recompute, whose
  // parse cost dwarfs it) re-read each file's head/tail hash to catch rewrites
  // the stat tuple missed, and to keep the baseline aligned with what the
  // parse below reads. The TTL path with an unchanged fingerprint — the warm
  // page-render case — stays stat-only.
  const dirty = statChanged || opts.fresh ? sentinelDirtyFiles(discovered) : new Set<string>();
  if (!prev || statChanged || dirty.size > 0) {
    // The budget clock starts after the (cheap, mandatory) stat + sentinel
    // passes: it bounds the expensive part, the parse.
    const deadlineMs = opts.budgetMs != null ? Date.now() + opts.budgetMs : undefined;
    const next = computeSnapshot(discovered, fingerprint, dirty, deadlineMs);
    if (next.result.partial) {
      // A partial parse is served ONLY to the budgeted request that produced
      // it. Memoizing it would silently truncate every later caller (timeline,
      // rollups, unbudgeted API reads); instead the memo keeps its previous
      // state and the next call revalidates — cache priming done by this pass
      // makes that next attempt strictly cheaper.
      if (dirty.size > 0) {
        // …unless this pass consumed sentinel-dirty signals: their baselines
        // are already advanced, so the retained memo (built from the
        // pre-rewrite parses, under an unchanged fingerprint) would otherwise
        // be served forever. Drop it; the next call recomputes from the
        // now-corrected cache rows.
        snapshot = null;
        lastValidatedAt = 0;
      }
      return next;
    }
    snapshot = next;
  } else if (opts.fresh) {
    // Explicit rescan with an unchanged corpus: the parse memo stands, but the
    // unknown-candidate walk covers dirs OUTSIDE the fingerprint — re-run it so
    // a newly installed agent CLI still surfaces without a known-source change.
    const unknown = discoverUnknownWithCache(discovered.flatMap((d) => d.roots));
    snapshot = { ...prev, result: { ...prev.result, unknown } };
  } else {
    snapshot = prev;
  }
  lastValidatedAt = now;
  return snapshot;
}

function computeSnapshot(discovered: DiscoveredSource[], fingerprint: string, reparseFiles?: ReadonlySet<string>, deadlineMs?: number): CollectionSnapshot {
  // Collect the uncapped history from the same parse as the aggregate.
  // This also avoids decoding archived SQLite rows twice on each refresh.
  const byId = new Map(discovered.map((d) => [d.id, d]));
  // Budgeted pass: parse newest-first in deadline-checked chunks and hand the
  // (possibly truncated) file lists to both consumers below, so aggregate and
  // session collection describe the same parsed subset.
  const plan = deadlineMs != null ? planBudgetedParse(byId, deadlineMs, reparseFiles) : undefined;
  const sessions: CollectedSession[] = [];
  const result = computeAllSources(discovered, byId, reparseFiles, plan, sessions);
  return { fingerprint, result, sessions };
}

function withLimit(result: AllSourcesResult, limit: number): AllSourcesResult {
  // Preserve the generation time of the computed snapshot. Restamping here
  // would make a stale last-good value look freshly generated to request-path
  // callers; clients can compare this timestamp with wall-clock time and the
  // snapshot service adds explicit stale/refreshing metadata.
  return { ...result, sessions: result.sessions.slice(0, limit) };
}

/**
 * `budgetMs` time-boxes the PARSE of a recompute (cache-hit serves and the
 * stat/sentinel passes are unaffected). When the budget expires mid-parse the
 * result carries `partial: true` + per-source `scanTruncated` flags and is not
 * memoized; repeated budgeted calls resume from the primed cache.
 */
export function scanAllSources(limit = 200, opts: { fresh?: boolean; budgetMs?: number } = {}): AllSourcesResult {
  return withLimit(getSnapshot(opts).result, limit);
}

/**
 * Return aggregate and full-history sessions from one corpus snapshot. This
 * prevents a file change between two fresh validations from pairing aggregate
 * totals from one fingerprint with timeline/rollup sessions from another.
 */
export function scanAllSourcesSnapshot(
  limit = 200,
  opts: { fresh?: boolean; budgetMs?: number } = {},
): { aggregate: AllSourcesResult; sessions: CollectedSession[] } {
  const current = getSnapshot(opts);
  return {
    aggregate: withLimit(current.result, limit),
    sessions: [...current.sessions],
  };
}

/**
 * The shared full-history session collection (archived included), parsed at
 * most once per corpus fingerprint. Collection/home/timeline callers pass
 * this to `buildRollup` / `buildTimeline` so one request never parses the
 * session history more than once.
 */
export function collectAllSessions(opts: { fresh?: boolean } = {}): CollectedSession[] {
  // Copy the array (not the sessions): an in-place sort/splice by a caller
  // must never reorder the memoized snapshot served to other requests.
  return [...getSnapshot(opts).sessions];
}

// Isolate bounded dashboard history from the full snapshot memo.
export function dashboardHistory(scan:typeof scanSourceSessions){
  const discovered=hooks.discover();
  const sessions:CollectedSession[]=[];
  const aggregate=computeAllSources(discovered,new Map(discovered.map(d=>[d.id,d])),undefined,undefined,sessions,scan);
  return {aggregate,sessions};
}
