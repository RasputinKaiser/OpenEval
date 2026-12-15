import { judgeQueueMetadata } from "./judge-queue";
import { loadJudgeReceipts, loadLegacyJudgeHistory } from "../live-cache";
import { collectSourceSessions, type LiveSession } from "../live";
import { judgeRevisionMatches } from "../judge-revision";
import { allCollectionSources, defToSpec } from "../collection/sources";
import { JUDGE_PROMPT_VERSION, loadCurrentJudgments } from "./judge";
import { loadJudgments, loadInsufficientJudgments } from "../live-cache";
import {
  toPoints, detectMarkers, metricSeries, markerImpact,
  type Marker, type MarkerImpact, type SeriesPoint, type SessionPoint, type OutcomeProvenance, type OutcomeSeriesEvidence,
  type JudgeMethodIdentity, judgeMethodIdentity, judgeMethodKey,
} from "./timeline";
import { detectChangePoints, type ChangePoint } from "./changepoints";

export interface JudgeSelectionDistribution {
  source: string;
  model: string;
  reasoningEffort: string | null;
  promptVersion: number | null;
  count: number;
}

export interface JudgeComparability {
  homogeneous: boolean;
  mixed: boolean;
  warning: string | null;
  /** Current-prompt rows that are eligible for the comparable score view. */
  denominator: number;
  /** All judgment receipts matched to the current top-level session population. */
  receiptDenominator: number;
  unknownReceiptCount?: number;
  /** Matched receipts produced under a prompt contract other than the current one. */
  staleReceiptCount: number;
  /** Current-prompt receipts that include the complete judge instrument identity. */
  currentMethodCount?: number;
  /** Receipts whose saved transcript revision differs from the current file revision. */
  revisionMismatchCount?: number;
  /** Completed current-contract reviews that deliberately produced no score. */
  insufficientEvidenceCount?: number;
}

export interface MonthlyOutcomeCoverage {
  at: number;
  total: number;
  judged: number;
  heuristic: number;
  unavailable: number;
}

export interface TimelineReport {
  totalSessions: number;
  /** Child-agent traces retained in Collection but excluded from outcome denominators. */
  excludedSubagentSessions?: number;
  signalSessions: number;
  judgedSessions: number;
  heuristicSignalSessions: number;
  noSignalSessions: number;
  signalCoverage: number; // fraction of sessions with any outcome signal
  judgedCoverage: number; // fraction of sessions with an LLM-judged outcome
  dateStart: number | null;
  dateEnd: number | null;
  overall: {
    firstHalfOutcome: number;
    secondHalfOutcome: number;
    trend: number; // secondHalf - firstHalf
    /** Signal-session denominators used by the two half medians. */
    firstHalfN?: number;
    secondHalfN?: number;
    /** False when either half has no signal sessions to compare. */
    comparable?: boolean;
    /** Homogeneous outcome instrument selected for the displayed halves. */
    outcomeProvenance?: OutcomeProvenance | "mixed";
  };
  markers: Marker[];
  impacts: MarkerImpact[];
  changePoints: ChangePoint[]; // automatic shifts, marker-attributed where possible
  outcomeSeries: SeriesPoint[]; // downsampled for a sparkline
  /** Per-session cost-vs-outcome scatter (signal sessions only; no identifiers). */
  outcomeScatter: { c: number; o: number; p: OutcomeProvenance; methodKey?: string }[];
  outcomeScatterEvidence: {
    n: number;
    denominator: number;
    coverage: number;
    plotted?: number;
    sampling?: "all" | "even-chronological";
  };
  /** Exact source denominator and provenance for the downsampled outcome chart. */
  outcomeSeriesEvidence?: OutcomeSeriesEvidence;
  /** UTC-month signal coverage for the full top-level session population. */
  coverageByMonth?: MonthlyOutcomeCoverage[];
  judgeSelectionDistribution?: JudgeSelectionDistribution[];
  judgeComparability?: JudgeComparability;
}

function downsample<T>(xs: T[], max: number): T[] {
  if (xs.length <= max) return xs;
  if (max <= 1) return [xs[0]];
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(xs[Math.round(i * (xs.length - 1) / (max - 1))]);
  return out;
}

function monthCoverage(points: SessionPoint[]): MonthlyOutcomeCoverage[] {
  const buckets = new Map<number, MonthlyOutcomeCoverage>();
  for (const point of points) {
    const date = new Date(point.at);
    const at = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    let bucket = buckets.get(at);
    if (!bucket) {
      bucket = { at, total: 0, judged: 0, heuristic: 0, unavailable: 0 };
      buckets.set(at, bucket);
    }
    bucket.total++;
    if (point.outcomeProvenance === "judged") bucket.judged++;
    else if (point.outcomeProvenance === "heuristic") bucket.heuristic++;
    else bucket.unavailable++;
  }
  return [...buckets.values()].sort((a, b) => a.at - b.at);
}

/** Session shape the timeline needs: a parsed session tagged with its source. */
export type TimelineSession = LiveSession & { sourceLabel: string };

const isChildSession = (session: TimelineSession): boolean => Boolean(session.isSubagent || session.parentSessionId);

function mergeMarkerEvidence(topLevel: Marker[], child: Marker[]): Marker[] {
  const merged = new Map<string, Marker>();
  for (const marker of topLevel) {
    merged.set(`${marker.kind}\u0000${marker.name}`, {
      ...marker,
      observedIn: "top-level",
      sessionCount: marker.topLevelSessionCount ?? marker.sessionCount,
      evidenceSessionCount: marker.topLevelSessionCount ?? marker.sessionCount,
      childSessionCount: 0,
      topLevelSessionCount: marker.topLevelSessionCount ?? marker.sessionCount,
      topLevelFirstSeenAt: marker.topLevelFirstSeenAt ?? marker.firstSeenAt,
    });
  }
  for (const marker of child) {
    const key = `${marker.kind}\u0000${marker.name}`;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, {
        ...marker,
        observedIn: "child",
        // A child-only marker has no top-level denominator. Keep its retained
        // trace count separately so judge/impact sampling cannot use it.
        sessionCount: 0,
        evidenceSessionCount: marker.childSessionCount ?? marker.evidenceSessionCount ?? marker.sessionCount,
        childSessionCount: marker.childSessionCount ?? marker.evidenceSessionCount ?? marker.sessionCount,
        topLevelSessionCount: 0,
        childFirstSeenAt: marker.childFirstSeenAt ?? marker.firstSeenAt,
      });
      continue;
    }
    const childCount = marker.childSessionCount ?? marker.evidenceSessionCount ?? marker.sessionCount;
    existing.evidenceSessionCount = (existing.evidenceSessionCount ?? existing.sessionCount) + childCount;
    existing.childSessionCount = (existing.childSessionCount ?? 0) + childCount;
    existing.childFirstSeenAt = existing.childFirstSeenAt == null
      ? marker.childFirstSeenAt ?? marker.firstSeenAt
      : Math.min(existing.childFirstSeenAt, marker.childFirstSeenAt ?? marker.firstSeenAt);
    // `firstSeenAt` is the adoption boundary for top-level outcomes. Child
    // evidence must never move it earlier and create a false before/after split.
    existing.observedIn = "both";
  }
  return [...merged.values()].sort((a, b) => a.firstSeenAt - b.firstSeenAt);
}

/**
 * Full-history points + markers with persisted judge verdicts blended in.
 * Shared by the report builder and the judging pass (which needs the same
 * points to pick its sample). Pass `sessionsIn` (e.g. from
 * `collectAllSessions()`) to reuse an already-parsed collection; judgments
 * are still loaded fresh on every call.
 */
export function collectAllPoints(sessionsIn?: TimelineSession[], limitPerSource = 100_000): { points: SessionPoint[]; markers: Marker[]; excludedSubagentSessions: number } {
  let sessions = sessionsIn;
  if (!sessions) {
    sessions = [];
    for (const def of allCollectionSources()) {
      if (!def.parseable) continue;
      for (const s of collectSourceSessions(defToSpec(def), limitPerSource, { includeArchived: true })) {
        sessions.push({ ...s, sourceLabel: def.label });
      }
    }
  }
  const topLevelSessions = sessions.filter((session) => !isChildSession(session));
  const points = toPoints(topLevelSessions, loadCurrentJudgments());
  // Outcomes use top-level sessions only, but child traces still carry real
  // adoption evidence (a skill/model may first appear inside delegated work).
  // Build markers from the complete corpus so collecting child traces does not
  // make those adoptions disappear from the Timeline.
  const topLevelMarkers = detectMarkers(points);
  const childMarkers = topLevelSessions.length === sessions.length
    ? []
    : detectMarkers(toPoints(sessions.filter(isChildSession)), "child");
  return {
    points,
    markers: mergeMarkerEvidence(topLevelMarkers, childMarkers),
    excludedSubagentSessions: sessions.length - topLevelSessions.length,
  };
}

/**
 * Scan every parseable source (uncapped — the whole history) and assemble the
 * longitudinal report: adoption markers, per-marker before/after impact, and an
 * overall outcome trend. Heavy on a cold cache; the per-file session cache makes
 * repeat calls cheap.
 */
export function buildTimeline(sessionsIn?: TimelineSession[]): TimelineReport {
  const { points, markers, excludedSubagentSessions } = collectAllPoints(sessionsIn);

  const withSignal = points.filter((p) => p.outcomeHasSignal);
  const MIN_OVERALL_SAMPLES = 5;
  const med = (arr: number[]) => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const halves = (series: SessionPoint[]) => {
    const half = Math.floor(series.length / 2);
    return { first: series.slice(0, half), second: series.slice(half) };
  };
  const judged = withSignal.filter((p) => p.outcomeProvenance === "judged");
  const heuristic = withSignal.filter((p) => p.outcomeProvenance === "heuristic");
  const heuristicHalves = halves(heuristic);
  const currentMethods = new Map<string, { method: JudgeMethodIdentity; points: SessionPoint[]; first: SessionPoint[]; second: SessionPoint[] }>();
  const signalSplit = Math.floor(withSignal.length / 2);
  withSignal.forEach((point, index) => {
    if (point.outcomeProvenance !== "judged") return;
    const method = judgeMethodIdentity(point);
    if (!method || method.promptVersion !== JUDGE_PROMPT_VERSION) return;
    const key = judgeMethodKey(method);
    const entry = currentMethods.get(key) ?? { method, points: [], first: [], second: [] };
    entry.points.push(point);
    (index < signalSplit ? entry.first : entry.second).push(point);
    currentMethods.set(key, entry);
  });
  const qualifiedMethod = [...currentMethods.entries()]
    .map(([key, entry]) => ({ key, ...entry }))
    .filter((entry) => entry.first.length >= MIN_OVERALL_SAMPLES && entry.second.length >= MIN_OVERALL_SAMPLES)
    .sort((a, b) => b.points.length - a.points.length || a.key.localeCompare(b.key))[0];
  const currentMethodPoints = [...currentMethods.values()].reduce((count, entry) => count + entry.points.length, 0);
  const allJudgedShareKnownMethod = judged.length > 0
    && currentMethods.size === 1
    && currentMethodPoints === judged.length;
  const fallbackProvenance: OutcomeProvenance | "mixed" = judged.length
    ? heuristic.length || !allJudgedShareKnownMethod ? "mixed" : "judged"
    : heuristic.length ? "heuristic" : "unavailable";
  const selected = qualifiedMethod
    ? { first: qualifiedMethod.first, second: qualifiedMethod.second, provenance: "judged" as const, method: qualifiedMethod.method }
    : heuristicHalves.first.length >= MIN_OVERALL_SAMPLES && heuristicHalves.second.length >= MIN_OVERALL_SAMPLES
      ? { ...heuristicHalves, provenance: "heuristic" as const, method: undefined }
      : { ...halves(withSignal), provenance: fallbackProvenance, method: allJudgedShareKnownMethod ? [...currentMethods.values()][0]?.method : undefined };
  const firstHalf = selected.first;
  const secondHalf = selected.second;
  const seriesPoints = [...firstHalf, ...secondHalf];
  const seriesPool: OutcomeSeriesEvidence["pool"] = selected.provenance === "judged" ? "judged" : "signal";
  const firstHalfOutcome = med(firstHalf.map((p) => p.outcome));
  const secondHalfOutcome = med(secondHalf.map((p) => p.outcome));
  const overallComparable = firstHalf.length >= MIN_OVERALL_SAMPLES
    && secondHalf.length >= MIN_OVERALL_SAMPLES
    && selected.provenance !== "mixed"
    && selected.provenance !== "unavailable";
  const seriesMethod = selected.provenance === "judged" ? selected.method : undefined;
  const excludedMixedJudgeCount = seriesMethod
    ? judged.length - (currentMethods.get(judgeMethodKey(seriesMethod))?.points.length ?? 0)
    : selected.provenance === "heuristic" || selected.provenance === "mixed"
      ? judged.length
      : 0;

  // Impact for adopted skills/plugins/subagents (a model marker's "impact" is
  // trivially confounded by being the model), with enough usage and surrounding
  // history to say anything; sort by outcome improvement, most positive first.
  const impacts = markers
    .filter((m) => m.kind !== "model" && m.observedIn !== "child" && m.sessionCount >= 3)
    .map((m) => markerImpact(points, m, 20, 5))
    .filter((im) => im.nBefore + im.nAfter >= 6)
    .sort((a, b) => {
      if (a.outcomeComparable !== b.outcomeComparable) return a.outcomeComparable ? -1 : 1;
      return b.deltas.outcome - a.deltas.outcome;
    });

  const judgedSessions = points.filter((p) => p.outcomeProvenance === "judged").length;
  const heuristicSignalSessions = withSignal.length - judgedSessions;
  const noSignalSessions = points.length - withSignal.length;

  // Score points deliberately use current-prompt judgments above. The receipt
  // view is broader: retain every persisted judgment that matches a current
  // top-level session, including stale/legacy prompt versions, without letting
  // those rows replace the comparable score.
  const persistedJudgments = loadJudgments();
  const insufficientReviews = loadInsufficientJudgments();
  const insufficientEvidenceCount = points.filter(point => {
    const review = point.path ? insufficientReviews.get(point.path) : undefined;
    return review?.promptVersion === JUDGE_PROMPT_VERSION && judgeRevisionMatches(review.file, review);
  }).length;
  const historical = loadJudgeReceipts();
  const pointByPath = new Map(points.flatMap(point => point.path ? [[point.path, point] as const] : []));
  const matchesIdentity = (record: { file: string; sessionId: string | null; sourceId?: string | null }) => {
    const point = pointByPath.get(record.file);
    return Boolean(point && record.sessionId === point.sessionId && (!record.sourceId || record.sourceId === point.sourceId));
  };
  const historicalReceipts = historical.filter(matchesIdentity);
  const legacy = [...loadLegacyJudgeHistory(), ...persistedJudgments.values(), ...insufficientReviews.values()].filter(matchesIdentity);
  const uniqueLegacy = new Map(legacy.map(judgment => [`${judgment.file}\0${judgment.sessionId}\0${judgment.judgedAt}\0${judgment.judge}`, judgment]));
  const receiptKeys = new Set(historicalReceipts.map(receipt => `${receipt.file}\0${receipt.sessionId}\0${receipt.createdAt}\0${receipt.judge}`));
  const receipts = [...historicalReceipts, ...[...uniqueLegacy].filter(([key]) => !receiptKeys.has(key)).map(([, judgment]) => judgment)];
  const distribution = new Map<string, JudgeSelectionDistribution>();
  for (const judgment of receipts) {
    const selection = judgment.selection;
    const source = selection?.source ?? "unknown";
    const model = selection?.model ?? "unknown";
    const reasoningEffort = selection?.reasoningEffort ?? null;
    const promptVersion = judgment.promptVersion ?? null;
    const key = `${source}\u0000${model}\u0000${reasoningEffort ?? ""}\u0000${promptVersion ?? ""}`;
    const current = distribution.get(key);
    if (current) current.count++;
    else distribution.set(key, { source, model, reasoningEffort, promptVersion, count: 1 });
  }
  const judgeSelectionDistribution = [...distribution.values()].sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
  const receiptMethod = (judgment: (typeof receipts)[number]) => judgeMethodIdentity({
    judgeSelection: judgment.selection,
    judgePromptVersion: judgment.promptVersion,
  } as SessionPoint);
  const incompleteReceiptCount = receipts.filter((judgment) => !receiptMethod(judgment)).length;
  const mixed = judgeSelectionDistribution.length > 1 || incompleteReceiptCount > 0;
  const revisionPaths = new Set(receipts.filter(r => r.revision).map(r => r.file));
  const revisions = judgeQueueMetadata(points.filter(p => p.path && revisionPaths.has(p.path)));
  const matchesRevision = (r: (typeof receipts)[number]) => {
    if (r.revision) {
      const current = revisions.get(r.file)?.revision;
      if (!current || (r.revision !== current && r.revision !== current.split(":").slice(0, 4).join(":"))) return false;
    }
    return "mtimeMs" in r ? judgeRevisionMatches(r.file, r) : Boolean(r.revision);
  };
  const staleReceiptCount = receipts.filter(r => r.promptVersion !== JUDGE_PROMPT_VERSION ||
    (r.evidenceVersion && r.evidenceVersion !== "evidence-packet.v1") || !matchesRevision(r)).length;
  const unknownReceiptCount = receipts.filter(r => r.score === null).length;
  const currentMethodCount = receipts.filter(r => r.score !== null &&
    r.promptVersion === JUDGE_PROMPT_VERSION && Boolean(receiptMethod(r)) && matchesRevision(r)).length;
  const comparableMethodDenominator = Math.max(0, ...[...currentMethods.values()]
    .filter((entry) => entry.first.length > 0 && entry.second.length > 0)
    .map((entry) => entry.points.length));
  const revisionMismatchCount = receipts.filter((judgment) => {
    return !matchesRevision(judgment);
  }).length;
  const judgeComparability: JudgeComparability = {
    homogeneous: !mixed && judgeSelectionDistribution.length <= 1,
    mixed,
    denominator: comparableMethodDenominator,
    receiptDenominator: receipts.length,
    unknownReceiptCount,
    staleReceiptCount,
    currentMethodCount,
    revisionMismatchCount,
    insufficientEvidenceCount,
    warning: mixed
      ? "This judged population mixes or omits backend, model, reasoning, or prompt-version metadata; do not collapse it into one comparable denominator."
      : null,
  };
  const scatterSource = withSignal.filter((p) =>
    p.costAvailable !== false && Number.isFinite(p.costUsd) && p.costUsd > 0 && Number.isFinite(p.outcome));
  const outcomeScatter = downsample(scatterSource, 400).map((p) => {
    const method = p.outcomeProvenance === "judged" ? judgeMethodIdentity(p) : undefined;
    return {
      c: p.costUsd,
      o: p.outcome,
      p: p.outcomeProvenance,
      ...(method ? { methodKey: judgeMethodKey(method) } : {}),
    };
  });
  const selectedJudgeKey = seriesMethod ? judgeMethodKey(seriesMethod) : undefined;
  const changePointPoints = points.map((point) => {
    const includeOutcome = selected.provenance === "judged"
      ? point.outcomeProvenance === "judged"
        && Boolean(selectedJudgeKey)
        && judgeMethodIdentity(point) !== undefined
        && judgeMethodKey(judgeMethodIdentity(point)!) === selectedJudgeKey
      : selected.provenance === "heuristic" && point.outcomeProvenance === "heuristic";
    return includeOutcome ? point : { ...point, outcomeHasSignal: false };
  });

  return {
    totalSessions: points.length,
    excludedSubagentSessions,
    signalSessions: withSignal.length,
    judgedSessions,
    heuristicSignalSessions,
    noSignalSessions,
    signalCoverage: points.length ? withSignal.length / points.length : 0,
    judgedCoverage: points.length ? judgedSessions / points.length : 0,
    dateStart: points[0]?.at ?? null,
    dateEnd: points[points.length - 1]?.at ?? null,
    overall: {
      firstHalfOutcome,
      secondHalfOutcome,
      trend: overallComparable ? secondHalfOutcome - firstHalfOutcome : 0,
      firstHalfN: firstHalf.length,
      secondHalfN: secondHalf.length,
      comparable: overallComparable,
      outcomeProvenance: selected.provenance,
    },
    markers,
    impacts,
    changePoints: detectChangePoints(changePointPoints, markers),
    outcomeSeries: downsample(metricSeries(seriesPoints, (p) => p.outcome, 15), 80),
    outcomeScatter,
    outcomeScatterEvidence: {
      n: scatterSource.length,
      denominator: points.length,
      coverage: points.length ? scatterSource.length / points.length : 0,
      plotted: outcomeScatter.length,
      sampling: scatterSource.length > outcomeScatter.length ? "even-chronological" : "all",
    },
    outcomeSeriesEvidence: {
      n: seriesPoints.length,
      denominator: points.length,
      coverage: points.length ? seriesPoints.length / points.length : 0,
      pool: seriesPool,
      provenance: selected.provenance,
      ...(seriesMethod ? { method: seriesMethod } : {}),
      excludedMixedJudgeCount,
    },
    coverageByMonth: monthCoverage(points),
    judgeSelectionDistribution,
    judgeComparability,
  };
}
