import type { ReplayEvent } from "../replay/types";

export const resolutions = { minute: 60_000, hour: 3_600_000, day: 86_400_000 };
export type Resolution = keyof typeof resolutions;
export function evidenceLink(e: ReplayEvent) {
  return (
    "/collection/replay?" +
    new URLSearchParams({
      sourceId: e.sourceId,
      sessionId: e.sessionId,
      event: e.id,
    })
  );
}
function fields(preview: string) {
  try {
    return JSON.parse(preview);
  } catch {
    return null;
  }
}
function bucket(at: number, event: ReplayEvent) {
  return {
    at,
    first: evidenceLink(event),
    events: 0,
    calls: 0,
    results: 0,
    recorded: 0,
    inferred: 0,
    sessions: new Set<string>(),
    tokens: null as number | null,
    usage: "",
    errors: [] as {
      href: string;
      at: number;
      recorded: boolean;
      name: string;
    }[],
  };
}
export function activityReport(
  tracks: Iterable<Iterable<ReplayEvent>>,
  resolution: Resolution,
) {
  const width = resolutions[resolution];
  const bins = new Map<number, ReturnType<typeof bucket>>();
  const models = new Map<
    string,
    { tokens: number; readings: number; href: string }
  >();
  const spans: [number, number, string, ReplayEvent][] = [];
  const heat = Array.from({ length: 168 }, () => ({ count: 0, href: "" }));
  const markers: { at: number; tag: string; href: string; model: string }[] =
    [];
  let compactions = 0;
  let scanned = 0,
    inherited = 0,
    timed = 0,
    measured = 0,
    readings = 0,
    deltas = 0;
  let recorded = 0,
    inferred = 0,
    results = 0,
    calls = 0;
  for (const track of tracks) {
    let baseline: number | undefined;
    let model = "Unknown model",
      previousModel = model;
    const times: { at: number; e: ReplayEvent }[] = [];
    for (const e of track) {
      scanned++;
      const usage = e.type === "event_msg" && e.subtype === "token_count";
      const payload =
        usage || e.type === "turn_context" ? fields(e.preview) : null;
      if (e.type === "turn_context") {
        const value = payload?.payload?.model;
        model =
          typeof value === "string" && /^[\w.:/-]{1,100}$/.test(value)
            ? value
            : "Unknown model";
      }
      const prior = baseline;
      const attribution = model === previousModel ? model : "Unknown model";
      if (usage) {
        const total = payload?.total_tokens;
        baseline =
          Number.isSafeInteger(total) && total >= 0 ? total : undefined;
        previousModel = model;
      }
      if (e.inherited) {
        inherited++;
        continue;
      }
      const at = e.at;
      if (
        e.provenance.timing !== "recorded" ||
        at == null ||
        !Number.isFinite(new Date(at).getTime())
      )
        continue;
      timed++;
      times.push({ at, e });
      const date = new Date(at);
      const cell = heat[((date.getUTCDay() + 6) % 7) * 24 + date.getUTCHours()];
      if (!cell.count++) cell.href = evidenceLink(e);
      const tag = [e.type, e.subtype].find(
        (t) =>
          t &&
          /^(turn_context|compact_boundary|compacted|context_compacted|context_compaction|compaction)$/.test(
            t,
          ),
      );
      if (tag) {
        if (tag !== "turn_context") compactions++;
        markers.push({ at, tag, href: evidenceLink(e), model });
      }
      const start = Math.floor(at / width) * width;
      const b = bins.get(start) ?? bucket(start, e);
      bins.set(start, b);
      b.events++;
      b.sessions.add(JSON.stringify([e.sourceId, e.sessionId]));
      if (e.tool?.phase === "call") {
        b.calls++;
        calls++;
      }
      if (e.tool?.phase === "result") {
        b.results++;
        results++;
        if (e.kind === "errors") {
          const direct = e.tool.statusSource === "recorded";
          if (direct) {
            b.recorded++;
            recorded++;
          } else {
            b.inferred++;
            inferred++;
          }
          b.errors.push({
            href: evidenceLink(e),
            at,
            recorded: direct,
            name: /^[\w.-]{1,90}$/.test(e.tool.name)
              ? e.tool.name
              : "Tool result",
          });
        }
      }
      if (usage) {
        readings++;
        if (baseline === undefined || prior === undefined || baseline < prior)
          continue;
        const change = baseline - prior;
        deltas++;
        measured += change;
        b.tokens = (b.tokens ?? 0) + change;
        if (!b.usage || change) b.usage = evidenceLink(e);
        const m = models.get(attribution) ?? {
          tokens: 0,
          readings: 0,
          href: evidenceLink(e),
        };
        m.tokens += change;
        m.readings++;
        models.set(attribution, m);
      }
    }
    times.sort((a, b) => a.at - b.at);
    for (let i = 1; i < times.length; i++) {
      const gap = times[i].at - times[i - 1].at;
      const event = times[i - 1].e;
      if (gap > 0 && gap <= 300_000)
        spans.push([
          times[i - 1].at,
          times[i].at,
          JSON.stringify([event.sourceId, event.sessionId]),
          event,
        ]);
    }
  }
  // Merge concurrency across sessions so wall time cannot double count.
  let activeMs = 0,
    end = -Infinity,
    intervals = 0;
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) {
    if (a > end) intervals++;
    activeMs += Math.max(0, b - Math.max(a, end));
    end = Math.max(end, b);
  }
  const edges = spans
    .flatMap(([start, stop, id, event]) => [
      { at: start, id, event, enter: true },
      { at: stop, id, event, enter: false },
    ])
    .sort((a, b) => a.at - b.at || Number(a.enter) - Number(b.enter));
  const active = new Map<string, ReplayEvent>();
  let overlapMs = 0,
    peak = 0,
    last = 0;
  let peakAt: number | null = null;
  let witnesses: string[] = [];
  for (const edge of edges) {
    if (active.size > 1) overlapMs += edge.at - last;
    last = edge.at;
    if (edge.enter) active.set(edge.id, edge.event);
    else active.delete(edge.id);
    if (active.size > peak) {
      peak = active.size;
      peakAt = edge.at;
      witnesses = Array.from(active.values()).slice(0, 10).map(evidenceLink);
    }
  }
  return {
    heat,
    markers: markers.sort((a, b) => b.at - a.at),
    compactions,
    overlapMs,
    peak,
    peakAt,
    witnesses,
    scanned,
    inherited,
    timed,
    recorded,
    inferred,
    calls,
    results,
    activeMs,
    intervals,
    readings,
    deltas,
    tokens: deltas ? measured : null,
    models,
    bins: [...bins.values()].sort((a, b) => b.at - a.at),
  };
}
