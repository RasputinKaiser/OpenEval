import {memoryPressure} from "../reader-budget";
import {journey,lineage} from "./journey";
import {related} from "./related";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { CollectedSession } from "./aggregate";
import type { SnapshotRead, CollectionSnapshotValue } from "./snapshot-service";
import { redactDisplay } from "../redaction";

const DAY = 86_400_000;
export const PAGE_SIZE = 40;
export const telemetryQuery = z.object({
  labelModel:z.string().max(300).optional(),
  history:z.enum(["model","source","project"]).optional(),
  focusSource:z.string().max(180).optional(),
  focusSession:z.string().max(512).optional(),
  basis: z.enum(["start", "active"]).default("start"),
  days: z.enum(["1", "7", "30", "90", "365", "all", "custom"]).default("30"),
  windowStart:z.coerce.number().int().positive().max(253402300799999).optional(),
  windowEnd:z.coerce.number().int().positive().max(253402300799999).optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  interval: z.enum(["auto", "day", "week", "month"]).default("auto"),
  compareBy: z.enum(["project","model","source"]).default("project"),
  left: z.string().max(300).default(""),
  right: z.string().max(300).default(""),
  findGroup: z.string().trim().max(160).default(""),
  legacy: z.enum(["0","1"]).default("0"),
  source: z.string().max(180).default(""),
  model: z.string().max(300).default(""),
  project: z.string().max(64).default(""),
  tool: z.string().max(300).default(""),
  scope: z.enum(["all", "main", "child", "archived", "available"]).default("all"),
  order: z.enum(["recent", "cost", "tokens", "errors", "slow", "calls", "duration"]).default("recent"),
  metric: z.enum(["sessions", "cost", "tokens", "errors", "calls"]).default("tokens"),
  q: z.string().trim().max(200).default(""),
  day: z.union([z.literal(""), z.string().date()]).default(""),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
}).refine(q=>q.windowStart===undefined&&q.windowEnd===undefined||
  q.days==="custom"&&q.basis==="start"&&!!q.windowStart&&!!q.windowEnd&&q.windowEnd>q.windowStart&&
  q.windowEnd-q.windowStart<=120*86400000&&q.from===new Date(q.windowStart).toISOString().slice(0,10)&&q.to===new Date(q.windowEnd-1).toISOString().slice(0,10),
  {message:"Choose a valid range of Collection weeks."}).refine(q => q.days === "custom"
  ? !!q.from && !!q.to && q.from >= "1970-01-01" && q.from <= q.to
  : !q.from && !q.to, {message:"Choose an ordered UTC start and end date for a custom period."});
export type TelemetryQuery = z.infer<typeof telemetryQuery>;
const key = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 24);
const safe = (value: unknown) => redactDisplay(value, { secrets: true });
const valid = (v: number) => Number.isFinite(v) && v >= 0;
const known = (s?: string) => s === "measured" || s === "inferred";
const timestamp = (ms: number) => valid(ms) && ms > 0 && ms <= 253402300799999 ? ms : null;
const counter = (n: number) => Number.isSafeInteger(n) && n >= 0 ? n : null;
const stamp = (ms: number) => timestamp(ms) !== null ? new Date(ms).toISOString().slice(0, 10) : "";
const models = (s: CollectedSession) => new Set((s.modelUsage?.length ? s.modelUsage.map((m) => m.model) : [s.model]).filter((v): v is string => !!v));
const usesTool = (s: CollectedSession, tool: string) =>
  s.toolSummaries.some((t) => t.name === tool) || s.toolDurations.some((t) => t.name === tool);

function measures(s: CollectedSession) {
  const cost = known(s.metricSources.cost) && valid(s.costUsd) ? s.costUsd : null;
  const tokens = known(s.metricSources.tokens) && counter(s.inputTokens) != null && counter(s.outputTokens) != null
    ? counter(s.inputTokens + s.outputTokens) : null;
  return { cost, tokens, calls: counter(s.toolCalls), errors: counter(s.toolErrors) };
}

function totals() {
  return { sessions: 0, cost: null as number | null, tokens: null as number | null, calls: null as number | null, errors: null as number | null,
    priced: 0, estimated: 0, withTokens: 0, cacheRead: null as number | null, cacheWrite: null as number | null, archived: 0, child: 0 };
}
type Totals = ReturnType<typeof totals>;
function add(t: Totals, s: CollectedSession) {
  const m = measures(s);
  t.sessions++;
  if (m.calls != null) t.calls = (t.calls ?? 0) + m.calls;
  if (m.errors != null) t.errors = (t.errors ?? 0) + m.errors;
  if (s.archived) t.archived++;
  if (s.isSubagent) t.child++;
  if (m.cost != null) {
    t.priced++;
    t.cost = (t.cost ?? 0) + m.cost;
    if (s.metricSources.cost === "inferred") t.estimated++;
  }
  if (m.tokens != null) {
    t.withTokens++;
    t.tokens = (t.tokens ?? 0) + m.tokens;
    if (counter(s.cacheReadTokens) != null) t.cacheRead = (t.cacheRead ?? 0) + s.cacheReadTokens;
    if (counter(s.cacheCreateTokens) != null) t.cacheWrite = (t.cacheWrite ?? 0) + s.cacheCreateTokens;
  }
}

function slowest(s: CollectedSession, tool: string) {
  let best: { name: string; ms: number } | null = null;
  for (const t of s.toolDurations) {
    if (t.count > 0 && valid(t.maxMs) && (!tool || t.name === tool) && (!best || t.maxMs > best.ms)) best = { name: t.name, ms: t.maxMs };
  }
  return best;
}

function project(s: CollectedSession, tool: string) {
  const m = measures(s);
  return {
    sourceId: s.sourceId, sessionId: s.sessionId, source: s.sourceLabel,
    title: safe((s.displayTitle || s.lastPromptPreview || s.sessionId).slice(0, 240)),
    project: safe(s.project), model: safe(s.model || "Unknown model"), modelCount: models(s).size,
    modelSource: s.metricSources.model, child: !!s.isSubagent, archived: !!s.archived,
    startedAt: timestamp(s.startedAt), lastEventAt: timestamp(s.lastEventAt), ...m,
    costSource: m.cost == null ? "missing" : s.metricSources.cost,
    tokenSource: m.tokens == null ? "missing" : s.metricSources.tokens,
    input: m.tokens == null ? null : s.inputTokens, output: m.tokens == null ? null : s.outputTokens,
    cacheRead: m.tokens == null ? null : counter(s.cacheReadTokens), cacheWrite: m.tokens == null ? null : counter(s.cacheCreateTokens),
    duration: known(s.metricSources.duration) && valid(s.durationMs) ? s.durationMs : null,
    durationSource: valid(s.durationMs) ? s.metricSources.duration : "malformed", slow: slowest(s, tool),
  };
}

function ranked(s: CollectedSession, q: TelemetryQuery) {
  switch (q.order) {
    case "recent": return timestamp(s.lastEventAt);
    case "duration": return known(s.metricSources.duration) && valid(s.durationMs) ? s.durationMs : null;
    case "slow": return slowest(s, q.tool)?.ms ?? null;
    default: return measures(s)[q.order];
  }
}

function aggregateSelection(sessions: CollectedSession[], q: TelemetryQuery, end: number) {
  const start = q.days === "custom" ? q.windowStart??Date.parse(q.from!) : q.days === "all" ? -Infinity : end - Number(q.days) * DAY;
  const projects = new Map<string, string>();
  const projectId = (name: string) => {
    if (!projects.has(name)) projects.set(name, key(name));
    return projects.get(name)!;
  };
  const current = totals(), previous = totals();
  const breakdowns = {
    project: new Map<string, Totals & { label: string }>(),
    model: new Map<string, Totals & { label: string }>(),
    source: new Map<string, Totals & { label: string }>(),
  };
  const priorGroups = { project: new Map<string,Totals>(), model: new Map<string,Totals>(), source: new Map<string,Totals>() };
  const byTool = new Map<string, { name: string; calls: number; errors: number; sessions: number; longest: number | null }>();
  const byDay = new Map<string, Totals>();
  const query = q.q.toLowerCase();
  const matches: CollectedSession[] = [];
  let undated = 0;
  const legacySource = q.source.toLowerCase()==="ncode";
  for (const s of sessions) {
    if ((q.source && (legacySource ? s.sourceId.toLowerCase()!=="ncode" : s.sourceId !== q.source)) || (q.project && projectId(s.project) !== q.project)
      || (q.scope === "child" && !s.isSubagent) || (q.scope === "main" && s.isSubagent)
      || (q.scope === "archived" && !s.archived) || (q.scope === "available" && s.archived)
      || (q.labelModel!==undefined && (s.model||"__unknown__")!==q.labelModel)
      || (q.model && !models(s).has(q.model)) || (q.tool && !usesTool(s, q.tool))) continue;
    if (query && ![s.displayTitle, s.lastPromptPreview, s.project, s.sessionId, s.model, s.sourceLabel, ...models(s), ...s.toolSummaries.map(t => t.name), ...s.toolDurations.map(t => t.name)]
        .some((value) => value?.toLowerCase().includes(query))) continue;
    const date = q.basis === "start" ? s.startedAt : s.lastEventAt;
    const day = stamp(date);
    if (!day) { undated++; if (q.days !== "all") continue; }
    if (q.days !== "all" && date >= end) continue;
    if (date < start) {
      if (!q.day && date >= start - (end - start)) {
        add(previous, s);
        const record = (map: Map<string,Totals>, id: string) => {
          const target = map.get(id) ?? totals();
          add(target,s);
          map.set(id,target);
        };
        record(priorGroups.project,projectId(s.project));
        record(priorGroups.source,s.sourceId);
        for (const model of models(s)) record(priorGroups.model,model);
      }
      continue;
    }
    if (day) {
      const point = byDay.get(day) ?? totals();
      add(point, s); byDay.set(day, point);
    }
    if (q.day && q.day !== day) continue;
    add(current, s);
    matches.push(s);
    const bucket = (field: keyof typeof breakdowns, id: string, label: string) => {
      const map = breakdowns[field];
      const item = map.get(id) ?? { ...totals(), label: safe(label) };
      add(item, s); map.set(id, item);
    };
    bucket("source", s.sourceId, s.sourceLabel);
    bucket("project", projectId(s.project), s.project || "Unknown project");
    for (const model of models(s)) bucket("model", model, model);
    const toolRows = new Map(s.toolSummaries.map((t) => [t.name, t]));
    const timings = new Map(s.toolDurations.map((t) => [t.name, t]));
    for (const name of new Set([...toolRows.keys(), ...timings.keys()])) {
      const t = toolRows.get(name), timing = timings.get(name);
      const tool = byTool.get(name) ?? { name, calls: 0, errors: 0, sessions: 0, longest: null };
      tool.sessions++;
      tool.calls += counter(t?.calls ?? timing?.count ?? 0) ?? 0;
      tool.errors += counter(t?.errors ?? timing?.errors ?? 0) ?? 0;
      if (timing?.count && valid(timing.maxMs)) tool.longest = Math.max(tool.longest ?? 0, timing.maxMs);
      byTool.set(name, tool);
    }
  }
  return { current, previous, priorGroups, breakdowns, byTool, byDay, undated, matches, start, order: "" };
}

type Selection = ReturnType<typeof aggregateSelection>;
type Partition = { signature: string; indexes: Uint32Array; totals: Selection };
type Store = {read:(key:string)=>Partition[]|undefined;write:(key:string,parts:Partition[])=>void};
let store:Store|undefined;
export function configureTelemetryPartitions(value:Store) { store=value; }
export const partitionStats={diskHits:0,recalculated:0};
const previousPartitions = new Map<string, Partition[]>();
const totalKeys = Object.keys(totals()) as (keyof Totals)[];
function combine(target: Totals, from: Totals) {
  for (const field of totalKeys) {
    const n = from[field];
    if (n != null) target[field] = (target[field] ?? 0) + n;
  }
}

function partitionSessions(sessions: CollectedSession[]) {
  const groups = Array.from({length:64}, () => [] as CollectedSession[]);
  for (const s of sessions) {
    let h = 0;
    for (let i=0; i<s.sessionId.length; i++) h = Math.imul(h,31) + s.sessionId.charCodeAt(i);
    groups[h & 63].push(s);
  }
  return groups.map(group => {
    // Hash only inputs to filters and totals. Ranking and display always
    // use current records. Keep no raw session bodies in the partition cache.
    const signature = key(JSON.stringify(group.map(s=>[
      s.sourceId, s.sourceLabel, s.sessionId, s.project, s.model, s.modelUsage?.map(m=>m.model),
      s.startedAt, s.lastEventAt, s.isSubagent, s.archived, s.metricSources.tokens, s.metricSources.cost,
      s.inputTokens, s.outputTokens, s.cacheReadTokens, s.cacheCreateTokens, s.costUsd,
      s.toolCalls, s.toolErrors, s.toolSummaries, s.toolDurations,
    ])));
    return {group,signature};
  });
}

const partitions = new WeakMap<CollectedSession[], ReturnType<typeof partitionSessions>>();
// A moving session must not shift every subsequent page into a new chunk.
// Stable identity partitions let us replace only the affected subtotals,
// including non-additive maxima when a former longest call disappears.
function incrementalSelection(sessions: CollectedSession[], q: TelemetryQuery, end: number, cacheKey: string) {
  if (sessions.length < 512 || q.q || q.project || q.tool || q.source || q.model || q.day) {
    return aggregateSelection(sessions, q, end);
  }
  let groups = partitions.get(sessions);
  if (!groups) { groups = partitionSessions(sessions); partitions.set(sessions, groups); }
  const persistentKey="totals-v3:"+cacheKey;
  const memory=previousPartitions.get(cacheKey);
  const prior=memory ?? store?.read(persistentKey);
  let modified=false;
  const merged = aggregateSelection([], q, end);
  const parts = groups.map(({group,signature}, i) => {
    let part = prior?.[i];
    if (!part || part.signature !== signature) {
      modified=true;
      partitionStats.recalculated++;
      const totals = aggregateSelection(group, q, end);
      const matched = new Set(totals.matches);
      const indexes = new Uint32Array(matched.size);
      let cursor = 0;
      group.forEach((s,j)=>{if (matched.has(s)) indexes[cursor++]=j;});
      totals.matches = [];
      part = { signature, indexes, totals };
    }
    else if (!memory) partitionStats.diskHits++;
    for (const index of part.indexes) merged.matches.push(group[index]);
    const t = part.totals;
    combine(merged.current,t.current);
    combine(merged.previous,t.previous);
    merged.undated += t.undated;
    for (const [day, point] of t.byDay) {
      const target = merged.byDay.get(day) ?? totals();
      combine(target,point);
      merged.byDay.set(day,target);
    }
    for (const field of ["project","model","source"] as const) {
      for (const [id, item] of t.priorGroups[field]) {
        const target = merged.priorGroups[field].get(id) ?? totals();
        combine(target,item);
        merged.priorGroups[field].set(id,target);
      }
      for (const [id, item] of t.breakdowns[field]) {
        const target = merged.breakdowns[field].get(id) ?? {...totals(),label:item.label};
        combine(target,item);
        merged.breakdowns[field].set(id,target);
      }
    }
    for (const [name, tool] of t.byTool) {
      const target = merged.byTool.get(name);
      if (!target) merged.byTool.set(name,{...tool});
      else {
        target.calls += tool.calls;
        target.errors += tool.errors;
        target.sessions += tool.sessions;
        if (tool.longest != null) target.longest = Math.max(target.longest ?? 0,tool.longest);
      }
    }
    return part;
  });
  if (modified) store?.write(persistentKey,parts);
  previousPartitions.delete(cacheKey);
  previousPartitions.set(cacheKey,parts);
  const keep=memoryPressure()?1:3;
  while(previousPartitions.size>keep)previousPartitions.delete(previousPartitions.keys().next().value!);
  return merged;
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0,10);

// Keep outliers in the chart without allocating a slot for every calendar day.
// Weeks start on Monday. Edge buckets are clipped to the selected UTC range.
function chartSeries(byDay: Map<string,Totals>, first: number, end: number, requested: TelemetryQuery["interval"]) {
  const span = (end - first) / DAY;
  const auto = span <= 90 ? "day" : span <= 630 ? "week" : "month";
  const desired = requested === "auto" ? auto : requested;
  const interval = span > 30 * 360 ? "years" :
    desired === "day" && span > 366 ? auto :
    desired === "week" && span > 7 * 365 ? "month" : desired;
  const points = [...byDay.entries()].sort(([a],[b])=>a.localeCompare(b));
  const series: (Totals & {day:string; through:string})[] = [];
  let index = 0;
  for (let cursor = first; cursor < end;) {
    const date = new Date(cursor);
    const next = Math.min(end, interval === "day" ? cursor + DAY :
      interval === "week" ? cursor + (7 - (date.getUTCDay()+6)%7) * DAY :
      interval === "month" ? Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1) :
      Date.UTC(date.getUTCFullYear()+Math.ceil(span/(365*180)),0,1));
    const bucket = { ...totals(), day:isoDay(cursor), through:isoDay(next-DAY) };
    while (index < points.length && points[index][0] <= bucket.through) {
      combine(bucket,points[index++][1]);
    }
    series.push(bucket);
    cursor = next;
  }
  return {series,interval,from:isoDay(first),to:isoDay(end-DAY)};
}

// Exclude retired sources before deriving dates, prior periods, search
// matches or export rows. Reuse the filtered array for immutable snapshots
// so sorting, paging and chart changes still hit the same selection cache.
const currentSources = new WeakMap<CollectedSession[],CollectedSession[]>();
export function currentSessions(all: CollectedSession[]) {
  let active = currentSources.get(all);
  if (!active) {
    active = all.some(s=>s.sourceId.toLowerCase()==="ncode") ? all.filter(s=>s.sourceId.toLowerCase()!=="ncode") : all;
    currentSources.set(all,active);
  }
  return active;
}
export function includesLegacy(q:TelemetryQuery) {
  return q.legacy === "1" || q.source.toLowerCase() === "ncode";
}
const selections = new WeakMap<CollectedSession[], Map<string, ReturnType<typeof aggregateSelection>>>();
export function sessionTelemetry(snapshot: SnapshotRead<CollectionSnapshotValue>, q: TelemetryQuery, now = Date.now()) {
  const { aggregate, sessions:all } = snapshot.value;
  const active = currentSessions(all);
  const legacyIncluded = includesLegacy(q);
  const sessions = legacyIncluded ? all : active;
  const end = q.days === "custom" ? q.windowEnd??(Date.parse(q.to!) + DAY) : (Math.floor(now / DAY) + 1) * DAY;
  // Ranking, chart resolution and comparison pins are projections of the
  // immutable selection. New selection filters participate by default.
  const projectionKeys = new Set(["history","focusSource","focusSession","order","page","metric","interval","compareBy","left","right","findGroup"]);
  const cacheKey = JSON.stringify([end,Object.entries(q).filter(([k])=>!projectionKeys.has(k))]);
  let cache = selections.get(sessions);
  if (!cache) { cache = new Map(); selections.set(sessions, cache); }
  let entry = cache.get(cacheKey);
  if (!entry) {
    entry = incrementalSelection(sessions, q, end, cacheKey);
    const limit=memoryPressure()?2:4;
    while(cache.size>=limit)cache.delete(cache.keys().next().value!);
    cache.set(cacheKey, entry);
  }
  if (entry.order !== q.order) {
    // Keep the sort keys contiguous. Only the ordering must survive the
    // sort, and an in-flight export retains its own immutable ordering.
    const rows = entry.matches;
    const recent = Float64Array.from(rows,s=>timestamp(s.lastEventAt) ?? -1);
    const rank = q.order === "recent" ? recent : Float64Array.from(rows,s=>ranked(s,q) ?? -1);
    const order = new Uint32Array(rows.length);
    for (let i=0;i<rows.length;i++) order[i]=i;
    order.sort((a,b)=>rank[b]-rank[a] || recent[b]-recent[a]
      || rows[a].sourceId.localeCompare(rows[b].sourceId)
      || rows[a].sessionId.localeCompare(rows[b].sessionId));
    entry.matches = Array.from(order,i=>rows[i]);
    entry.order = q.order;
  }
  const { current, previous, breakdowns, byTool, byDay, undated, matches, start } = entry;
  const page = Math.min(q.page, Math.max(1, Math.ceil(matches.length / PAGE_SIZE)));
  const offset = (page - 1) * PAGE_SIZE;
  const prior = entry.priorGroups;
  const include = (name: string) => name.toLowerCase().includes(q.findGroup.toLowerCase());
  const top = (field: keyof typeof breakdowns) => [...breakdowns[field]]
    .filter(([,t])=>include(t.label))
    .sort(([,a], [,b]) => (b[q.metric] ?? -1) - (a[q.metric] ?? -1) || a.label.localeCompare(b.label))
    .slice(0, 24).map(([id,t])=>({...t,id, previous:prior[field].get(id) ?? null}));
  const comparison = [q.left, q.right].map(id=>{
    const group = breakdowns[q.compareBy].get(id);
    return group ? {...group,id,previous:prior[q.compareBy].get(id) ?? null} : null;
  });
  const tools = [...byTool.values()].filter(t=>include(t.name)).sort((a, b) => (q.order === "slow" ? (b.longest ?? -1) - (a.longest ?? -1)
    : q.metric === "errors" ? b.errors - a.errors : 0) || b.calls - a.calls || a.name.localeCompare(b.name)).slice(0, 12);
  const days = [...byDay.keys()].sort();
  const first = q.days === "all" ? Math.min(end - DAY, Date.parse(days[0] || stamp(now))) : start;
  const until = q.days === "all" && days.length ? Math.max(end, Date.parse(days.at(-1)!) + DAY) : end;
  const range = chartSeries(byDay, Math.floor(first/DAY)*DAY, Math.ceil(until/DAY)*DAY, q.interval);
  const previousRange = q.days === "all" || q.day ? null : {
    from: isoDay(start - (end - start)), to: isoDay(start - DAY),
  };
  const projects = top("project");
  const lead = projects[0];
  const measured = current[q.metric], amount = lead?.[q.metric];
  const insight = !q.findGroup && !q.project && projects.length > 1 && measured && amount
    ? {...lead,share:amount / measured * 100} : null;
  // Group name search changes the ranking pane only. Derive details from
  // all matching sessions so paging and alternate rankings cannot skew them.
  let shared = 0;
  if (q.compareBy === "model" && comparison[0] && comparison[1]) {
    for (const s of matches) {
      const names = models(s);
      if (names.has(q.left) && names.has(q.right)) shared++;
    }
  }
  const projectDetail = q.project && matches.length ? (() => {
    let errors = 0, observed = 0;
    let largest: CollectedSession | undefined;
    let peak = -1;
    for (const s of matches) {
      if (counter(s.toolErrors) != null) {
        observed++;
        if (s.toolErrors > 0) errors++;
      }
      const value = measures(s).tokens;
      if (value != null && value > peak) { peak = value; largest = s; }
    }
    const leading = [...breakdowns.model.values()].sort((a,b)=>b.sessions-a.sessions || a.label.localeCompare(b.label))[0];
    const problem = [...byTool.values()].sort((a,b)=>b.errors-a.errors || b.calls-a.calls)[0];
    return {
      label: breakdowns.project.get(q.project)!.label,
      errors, observed, modelCount:breakdowns.model.size,
      leading:leading ? {name:leading.label,sessions:leading.sessions} : null,
      problem:problem?.errors ? {name:problem.name,errors:problem.errors,calls:problem.calls} : null,
      largest:largest && peak>0 ? project(largest,q.tool) : null,
    };
  })() : null;
  const report = {
    ...(q.history?{journey:journey(matches,q.history)}:{}),
    ...(q.focusSession && q.focusSource?{lineage:lineage(sessions,q.focusSource,q.focusSession)}:{}),
    generatedAtMs: snapshot.generatedAtMs, stale: snapshot.stale, refreshing: snapshot.refreshing,
    partial: !!(aggregate.partial || aggregate.coveragePartial || aggregate.inventoryPartial),
    failedRefresh: !!snapshot.refreshError, population: sessions.length, legacyIncluded, legacySessions: all.length-active.length, current, undated,
    previous: q.days === "all" || q.day || !previous.sessions ? null : previous,
    ...range, previousRange, comparison, shared, projectDetail, clipped: false, projects, insight, sources: top("source"), models: top("model"), tools,
    page, pageSize: PAGE_SIZE, rows: matches.slice(offset, offset + PAGE_SIZE).map(session => ({...project(session, q.tool),related:related(sessions,session)})),
  };
  return { report, matches };
}

export type TelemetryReport = ReturnType<typeof sessionTelemetry>["report"];

/** Deliberately omit raw paths, prompts, titles and event text from data exports. */
export function exportTelemetry(s: CollectedSession) {
  const { sourceId, sessionId, model, modelSource, modelCount, child, archived, startedAt, lastEventAt, cost, costSource,
    tokenSource, input, output, cacheRead, cacheWrite, calls, errors, duration, durationSource } = project(s, "");
  return { sourceId, sessionId, projectId: key(s.project), model, modelSource, modelCount, child, archived, startedAt,
    lastEventAt, costUsd: cost, costSource, tokenSource, input, output, cacheRead, cacheWrite, calls, errors, durationMs: duration, durationSource };
}
