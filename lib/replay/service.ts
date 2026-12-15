import {openCodeRecords} from "../live/opencode";
import fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { TRANSCRIPT_PARSER_VERSION } from "../live-cache";
import { collectSourceSessions } from "../live";
import { allCollectionSources, defToSpec } from "../collection/sources";
import { resolveCollectionSession, resolveLegacyCollectionFile, type ResolvedCollectionSession } from "../collection/resolver";
import { transcriptDescriptorHash } from "../collection/transcript-cursor";
import { readTranscriptWindow, parseTranscriptRecords, transcriptEventContent } from "../live/transcript";
import { readFileLineRecords, MAX_JSONL_RECORD_BYTES } from "../live/util";
import { hermesDbMessagesToRecords } from "../live/parse-hermes-db";
import { hermesJsonToRecords } from "../adapters/hermes";
import { replayDb, loadReplay, saveReplay, decodeEvent, type ReplayRow } from "./store";
import { replayKind, type ReplayManifest, type ReplayPage, type ReplayEvent, type ReplayDetail, type ReplayTrack } from "./types";

export class ReplayError extends Error { constructor(message: string, public status = 400) { super(message); } }
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function fileSignature(file: string): string {
  const stat = fs.statSync(file);
  let wal = "";
  try { const w = fs.statSync(`${file}-wal`); wal = `${w.size}:${w.mtimeMs}:${w.ctimeMs}`; } catch { /* not a WAL source */ }
  return `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${wal}`;
}
/** Streaming integrity check, not semantic reparsing. Hash only the indexed prefix. */
const prefixMemo = new Map<string, { bytes: number; digest: ReturnType<typeof createHash> }>();
function prefixDigest(file: string, bytes: number, reuse = false): string {
  const previous = reuse ? prefixMemo.get(file) : undefined;
  const digest = previous && previous.bytes <= bytes ? previous.digest.copy() : createHash("sha256");
  const start = previous && previous.bytes <= bytes ? previous.bytes : 0;
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(Math.min(1024 * 1024, Math.max(1, bytes)));
    for (let offset = start; offset < bytes;) {
      const n = fs.readSync(fd, buffer, 0, Math.min(buffer.length, bytes - offset), offset);
      if (!n) throw new ReplayError("Source was truncated during verification.", 409);
      digest.update(buffer.subarray(0, n)); offset += n;
    }
  } finally { fs.closeSync(fd); }
  if (prefixMemo.size > 16) prefixMemo.delete(prefixMemo.keys().next().value!);
  prefixMemo.set(file, { bytes, digest: digest.copy() });
  return digest.digest("hex");
}
function snapshotRecords(resolved: ResolvedCollectionSession): string[] {
  if(resolved.spec.format==="opencode-sqlite")return openCodeRecords(resolved.file,resolved.sessionId);
  if (resolved.spec.format === "hermes-sqlite") return hermesDbMessagesToRecords(resolved.file, resolved.sessionId);
  if (resolved.size > 32 * 1024 * 1024) throw new ReplayError("Hermes JSON exceeds the existing 32 MiB transcript limit.", 422);
  const records = hermesJsonToRecords(fs.readFileSync(resolved.file, "utf8"));
  // Session totals and synthetic final summaries are not immutable message records.
  if (records.length) {
    const header = JSON.parse(records[0]);
    records[0] = JSON.stringify({ type: header.type, session_id: header.session_id, timestamp: header.timestamp, model: header.model });
  }
  return records.slice(0, -1);
}
function pendingRecordDigest(file: string, offset: number): string | undefined {
  const reader = readFileLineRecords(file, offset, true);
  try { const record = reader.next().value; return record ? hash(record.line) : undefined; }
  finally { reader.return(undefined); }
}
function recordDigest(records: string[], initial = hash("")): string {
  return records.reduce((digest, record) => hash(`${digest}\n${record}`), initial);
}
function dbPrefixDigest(resolved: ResolvedCollectionSession, lastId: number): string {
  let afterId = 0, digest = hash("");
  while (afterId < lastId) {
    const records = hermesDbMessagesToRecords(resolved.file, resolved.sessionId, { afterId, limit: 240 });
    if (!records.length) break;
    const prefix = records.filter(record => JSON.parse(record).__replayRowId <= lastId);
    digest = recordDigest(prefix, digest);
    afterId = JSON.parse(records[records.length - 1]).__replayRowId;
  }
  return digest;
}
function isSnapshot(row: ReplayRow): boolean { return (row.format === "hermes-json" || row.format==="opencode-sqlite") || row.format === "hermes-sqlite"; }
function resolve(sourceId: string, sessionId: string, row?: ReplayRow) {
  return resolveCollectionSession({ sourceId, sessionId, ...(row ? { pathHint: row.file, trustedPathHint: true } : {}) });
}
export function canonicalReplayReference(sourceId: string, sessionId: string, legacyFile?: string): { sourceId: string; sessionId: string } {
  if (sourceId && sessionId) return { sourceId, sessionId };
  const found = legacyFile ? resolveLegacyCollectionFile(legacyFile) : null;
  if (!found) throw new ReplayError("A discovered source-qualified session is required.", 404);
  return { sourceId: found.sourceId, sessionId: found.sessionId };
}
function emptyRow(resolved: ResolvedCollectionSession): ReplayRow {
  const stat = fs.statSync(resolved.file);
  return { sourceId: resolved.sourceId, sessionId: resolved.sessionId, generation: randomUUID(), file: resolved.file,
    format: resolved.spec.format, descriptor: transcriptDescriptorHash(resolved.sourceId, resolved.spec), parserVersion: TRANSCRIPT_PARSER_VERSION,
    identity: `${stat.dev}:${stat.ino}`, signature: "", title: resolved.session?.displayTitle || resolved.sessionId,
    offset: 0, count: 0, done: false, digest: hash(""), snapshotCount: 0, rawAvailable: true, changed: false,
    sourceBytes: stat.size, lastIndexedAt: 0, firstAt: null, lastAt: null, timingReliable: true };
}
function appendEvents(row: ReplayRow, turns: ReturnType<typeof readTranscriptWindow>["turns"]): void {
  const db = replayDb();
  const insert = db.prepare("INSERT INTO replay_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)");
  for (const turn of turns) {
    const sequence = row.count++;
    const id = `${encodeURIComponent(row.sourceId)}:${encodeURIComponent(row.sessionId)}:${row.generation}:${turn.record?.index ?? sequence}:${turn.record?.expansion ?? 0}`;
    const event: ReplayEvent = { ...turn, sequence, id, generation: row.generation, sourceId: row.sourceId, sessionId: row.sessionId, kind: replayKind(turn),
      provenance: { parserVersion: TRANSCRIPT_PARSER_VERSION, content: "derived-projection", timing: turn.at == null ? "unavailable" : "recorded" } };
    if (turn.at == null || (row.lastAt != null && turn.at < row.lastAt)) row.timingReliable = false;
    if (turn.at != null) { row.firstAt ??= turn.at; row.lastAt = turn.at; }
    let paired: { id: string } | undefined;
    if (turn.tool?.phase === "result" && turn.tool.callId) {
      const candidates = db.prepare("SELECT id FROM replay_events WHERE source=? AND session=? AND generation=? AND call_id=? AND phase='call' AND pair_id IS NULL ORDER BY sequence DESC LIMIT 2")
        .all(row.sourceId, row.sessionId, row.generation, turn.tool.callId) as { id: string }[];
      // Multiple outstanding calls with the same recorded identity are ambiguous.
      // Do not turn source order into a fabricated pair or duration.
      paired = candidates.length === 1 ? candidates[0] : undefined;
      if (!paired && event.tool) delete event.tool.durationMs;
      if (paired) db.prepare("UPDATE replay_events SET pair_id=? WHERE source=? AND session=? AND generation=? AND id=?")
        .run(id, row.sourceId, row.sessionId, row.generation, paired.id);
    }
    insert.run(row.sourceId, row.sessionId, row.generation, sequence, id, event.kind, turn.at ?? null, turn.label, turn.preview,
      turn.tool?.callId ?? null, turn.tool?.phase ?? null, paired?.id ?? null, JSON.stringify(event));
  }
}

export function advanceReplay(sourceId: string, sessionId: string, options: { refresh?: boolean; generation?: string; tree?: boolean } = {}): ReplayManifest {
  let row = loadReplay(sourceId, sessionId);
  if (options.generation && row && options.generation !== row.generation && !options.refresh) throw new ReplayError("This replay generation changed. Refresh to continue.", 409);
  const source = allCollectionSources().find(s => s.id === sourceId && s.parseable);
  if (!source) throw new ReplayError("This source is unavailable or detect-only; no replay parser is available.", 404);
  // An explicit rebuild must re-establish the source-qualified identity.
  // A file at the old path may now belong to an entirely different session.
  const resolved = resolve(sourceId, sessionId, options.refresh ? undefined : row);
  if (!resolved || !("file" in resolved)) {
    if (!row) throw new ReplayError("Raw transcript unavailable; only a summary may remain.", 410);
    row.rawAvailable = false; saveReplay(row); return manifest(row, options.tree);
  }
  if (!row || options.refresh) { prefixMemo.delete(resolved.file); row = emptyRow(resolved); }
  row.rawAvailable = true;
  const stat = fs.statSync(resolved.file);
  const signature = fileSignature(resolved.file);
  const incompatible = row.parserVersion !== TRANSCRIPT_PARSER_VERSION || row.descriptor !== transcriptDescriptorHash(sourceId, resolved.spec)
    || row.identity !== `${stat.dev}:${stat.ino}`;
  let records: string[] | undefined;
  if (!row.changed && (incompatible || signature !== row.signature || !row.done)) {
    records = (row.format === "hermes-json" || row.format==="opencode-sqlite") ? snapshotRecords(resolved) : undefined;
    const prefix = signature === row.signature ? row.digest : row.format === "hermes-sqlite" ? dbPrefixDigest(resolved, row.snapshotLastId ?? 0)
      : records ? recordDigest(records.slice(0, row.snapshotCount)) : prefixDigest(resolved.file, Math.min(row.offset, stat.size));
    let pending: string | undefined;
    if (row.pendingDigest && signature !== row.signature) {
      if (row.format === "hermes-sqlite") {
        const record = hermesDbMessagesToRecords(resolved.file, sessionId, { afterId: row.snapshotLastId ?? 0, limit: 1 })[0];
        pending = record == null ? undefined : hash(record);
      } else pending = records ? (records[row.snapshotCount] == null ? undefined : hash(records[row.snapshotCount])) : pendingRecordDigest(resolved.file, row.offset);
    }
    if ((row.pendingDigest && signature !== row.signature && pending !== row.pendingDigest) || incompatible || stat.size < row.offset || (row.signature && prefix !== row.digest) || (records && records.length < row.snapshotCount)) row.changed = true;
  }
  if (row.changed) { saveReplay(row); return manifest(row, options.tree); }
  if (row.signature === signature && row.done) return manifest(row, options.tree);
  const next = { ...row };
  let turns: ReturnType<typeof readTranscriptWindow>["turns"];
  const dbSnapshot = row.format === "hermes-sqlite";
  if (dbSnapshot) records = hermesDbMessagesToRecords(resolved.file, sessionId, { afterId: row.snapshotLastId ?? 0, limit: 240 });
  if (records) {
    const cursor = next.state;
    const start = cursor?.recordIndex ?? 0;
    const parsed = parseTranscriptRecords(dbSnapshot ? records : records.slice(start), {
      state: { calls: new Map(cursor?.calls ?? []), lastCodexMessage: cursor?.lastCodexMessage, contextSessionId: cursor?.contextSessionId },
      sessionId,
      startRecordIndex: start, expandedOffset: cursor?.expandedOffset, maxTurns: 240,
    });
    turns = parsed.turns;
    next.snapshotCount = parsed.recordIndex;
    next.state = { calls: [...parsed.state.calls], lastCodexMessage: parsed.state.lastCodexMessage, contextSessionId: parsed.state.contextSessionId,
      recordIndex: parsed.recordIndex, semanticTurns: next.count + turns.length,
      ...(parsed.resume ? { expandedOffset: parsed.resume.expandedOffset } : {}) };
    const consumed = parsed.recordIndex - start;
    next.done = !parsed.resume && (dbSnapshot ? consumed === records.length && records.length < 240 : parsed.recordIndex >= records.length);
    if (dbSnapshot && consumed > 0) next.snapshotLastId = JSON.parse(records[consumed - 1]).__replayRowId;
    next.offset = 0;
    next.digest = dbSnapshot ? recordDigest(records.slice(0, consumed), row.digest) : recordDigest(records.slice(0, next.snapshotCount));
    next.pendingDigest = parsed.resume ? hash(records[dbSnapshot ? consumed : next.snapshotCount]) : undefined;
  } else {
    const window = readTranscriptWindow(resolved.file, resolved.spec.format, { byteOffset: next.offset, state: next.state,
      completeOnly: true, fields: resolved.spec.fields, sessionId });
    if (window.error) throw new ReplayError(window.error, 422);
    turns = window.turns;
    next.offset = window.nextByteOffset; next.state = window.nextState; next.done = window.done;
    next.digest = prefixDigest(resolved.file, next.offset, true);
    next.pendingDigest = next.state?.expandedOffset ? pendingRecordDigest(resolved.file, next.offset) : undefined;
  }
  // A concurrent writer may append after this check; the next poll verifies continuity before advancing.
  if (fileSignature(resolved.file) !== signature) throw new ReplayError("Source is changing; retry this window.", 409);
  next.signature = signature; next.sourceBytes = stat.size; next.lastIndexedAt = Date.now();
  replayDb().transaction(() => {
    if (options.refresh) replayDb().prepare("DELETE FROM replay_events WHERE source=? AND session=?").run(sourceId, sessionId);
    appendEvents(next, turns!); saveReplay(next);
  })();
  return manifest(next, options.tree);
}

// Indexed event rows are immutable within a generation, except for pair IDs,
// which cannot change a timeline bin. Source checks still run on every poll.
const timelines = new Map<string, ReplayManifest["timeline"]>();
function manifest(row: ReplayRow, tree = false): ReplayManifest {
  const key = JSON.stringify([row.sourceId, row.sessionId, row.generation, row.count]);
  let timeline = timelines.get(key);
  if (!timeline) {
    const width = Math.max(1, Math.ceil(row.count / 100));
    timeline = replayDb().prepare("SELECT CAST(sequence / ? AS INTEGER) * ? AS sequence, COUNT(*) AS count, SUM(kind='errors') AS errors, MIN(at) AS at FROM replay_events WHERE source=? AND session=? AND generation=? GROUP BY CAST(sequence / ? AS INTEGER) ORDER BY sequence")
      .all(width, width, row.sourceId, row.sessionId, row.generation, width) as ReplayManifest["timeline"];
    if (timelines.size >= 32) timelines.delete(timelines.keys().next().value!);
    timelines.set(key, timeline);
  }
  return { sourceId: row.sourceId, sessionId: row.sessionId, generation: row.generation, title: row.title, count: row.count,
    indexedBytes: row.offset, sourceBytes: row.sourceBytes, status: !row.rawAvailable ? "unavailable" : row.changed ? "source_changed" : row.done ? "ready" : "indexing",
    ...(row.changed ? { message: "The source changed incompatibly. This indexed generation is retained; refresh to rebuild." } : {}),
    ...(!row.rawAvailable ? { message: "Raw source unavailable. Showing retained, derived event projections only." } : {}),
    timing: row.timingReliable ? "recorded" : "event-paced", firstAt: row.firstAt, lastAt: row.lastAt, timeline,
    coverage: row.done ? "complete" : "partial", continuation: !row.done && !row.changed && row.rawAvailable,
    capabilities: { rawDetail: row.rawAvailable && !row.changed, timing: row.timingReliable ? "recorded" : "event-paced", lineage: "recorded-relationships", artifactHistory: false },
    rawAvailable: row.rawAvailable, lastIndexedAt: row.lastIndexedAt, ...(tree ? replayTree(row.sourceId, row.sessionId) : {}) };
}
export function replayTree(sourceId: string, sessionId: string): { tracks: ReplayTrack[]; lineageNotice?: string } {
  const source = allCollectionSources().find(s => s.id === sourceId && s.parseable);
  if (!source) return { tracks: [], lineageNotice: "Source unavailable." };
  const sessions = collectSourceSessions(defToSpec(source), 100_000, { includeArchived: true });
  const byId = new Map<string, typeof sessions>();
  for (const session of sessions) byId.set(session.sessionId, [...(byId.get(session.sessionId) ?? []), session]);
  const included = new Set([sessionId]);
  let parent = byId.get(sessionId)?.[0]?.parentSessionId;
  while (parent && !included.has(parent) && included.size < 100) { included.add(parent); parent = byId.get(parent)?.[0]?.parentSessionId; }
  for (let changed = true; changed && included.size < 100;) {
    changed = false;
    for (const s of sessions) if (s.parentSessionId && included.has(s.parentSessionId) && !included.has(s.sessionId) && included.size < 100) { included.add(s.sessionId); changed = true; }
  }
  const tracks = [...included].map(id => {
    const matches = byId.get(id) ?? []; const s = matches[0];
    return { sourceId, sessionId: id, label: s?.agentLabel || s?.displayTitle || id, parentSessionId: s?.parentSessionId ?? null,
      available: Boolean(s && !s.archived), relation: id === sessionId ? "selected" as const : s?.parentSessionId && included.has(s.parentSessionId) ? "child" as const : "parent" as const,
      ...(matches.length > 1 || s?.identityAmbiguous ? { ambiguous: true } : {}) };
  });
  const ordered: ReplayTrack[] = [], visited = new Set<string>();
  function visit(track: ReplayTrack, depth: number) {
    if (visited.has(track.sessionId)) return;
    visited.add(track.sessionId); ordered.push({ ...track, depth });
    for (const child of tracks) if (child.parentSessionId === track.sessionId) visit(child, depth + 1);
  }
  for (const track of tracks) if (!track.parentSessionId || !included.has(track.parentSessionId)) visit(track, 0);
  for (const track of tracks) visit(track, 0);
  return { tracks: ordered, lineageNotice: included.size >= 100 ? "Showing the first 100 linked tracks; open a child as its own replay to explore further."
    : "Only recorded parent relationships are linked. Missing child transcripts and unknown lineage cannot be reconstructed." };
}
function current(sourceId: string, sessionId: string, generation: string): ReplayRow {
  const row = loadReplay(sourceId, sessionId);
  if (!row) throw new ReplayError("Open this session's replay first.", 404);
  if (generation !== row.generation) throw new ReplayError("Stale replay generation; refresh the workspace.", 409);
  return row;
}
export function replayEvents(sourceId: string, sessionId: string, generation: string, options: { offset?: number; cursor?: string; kind?: string; q?: string; eventId?: string; afterSequence?: number } = {}): ReplayPage {
  const row = current(sourceId, sessionId, generation);
  let offset = options.offset ?? 0;
  if (options.cursor) {
    try { const c = JSON.parse(Buffer.from(options.cursor, "base64url").toString());
      if (c.g !== generation || c.s !== sourceId || c.i !== sessionId || c.k !== (options.kind ?? "all") || c.q !== (options.q ?? "") || c.a !== options.afterSequence) throw new Error(); offset = c.o;
    } catch { throw new ReplayError("Invalid or stale replay cursor.", 409); }
  }
  if (!Number.isSafeInteger(offset) || offset < 0) throw new ReplayError("Invalid event offset.");
  const params: (string | number)[] = [sourceId, sessionId, generation];
  let where = "source=? AND session=? AND generation=?";
  if (options.afterSequence != null) {
    if (!Number.isSafeInteger(options.afterSequence) || options.afterSequence < -1) throw new ReplayError("Invalid sequence.");
    where += " AND sequence>?"; params.push(options.afterSequence);
  }
  if (options.kind === "activity") where += " AND kind IN ('chat','tools','errors')";
  else if (options.kind && options.kind !== "all") { where += " AND kind=?"; params.push(options.kind); }
  if (options.q) { where += " AND (instr(lower(preview), lower(?)) > 0 OR instr(lower(label), lower(?)) > 0)"; params.push(options.q.slice(0, 300), options.q.slice(0, 300)); }
  const dense = params.length === 3 && (!options.kind || options.kind === "all");
  if (options.eventId) {
    const target = replayDb().prepare(`SELECT sequence FROM replay_events WHERE ${where} AND id=?`).get(...params, options.eventId) as { sequence: number } | undefined;
    if (!target) throw new ReplayError("That event is not in this generation or filter.", 404);
    const position = dense ? target.sequence : (replayDb().prepare(`SELECT COUNT(*) AS n FROM replay_events WHERE ${where} AND sequence<?`).get(...params, target.sequence) as { n: number }).n;
    offset = Math.max(0, position - 6);
  }
  const total = dense ? row.count : (replayDb().prepare(`SELECT COUNT(*) AS n FROM replay_events WHERE ${where}`).get(...params) as { n: number }).n;
  const events = (replayDb().prepare(`SELECT body,pair_id FROM replay_events WHERE ${where} ${dense ? "AND sequence>=? ORDER BY sequence LIMIT 240" : "ORDER BY sequence LIMIT 240 OFFSET ?"}`).all(...params, offset) as Array<{ body: string; pair_id: string | null }>).map(decodeEvent);
  const nextCursor = offset + events.length < total ? Buffer.from(JSON.stringify({ g: generation, s: sourceId, i: sessionId, k: options.kind ?? "all", q: options.q ?? "", a: options.afterSequence, o: offset + events.length })).toString("base64url") : null;
  return { events, total, offset, nextCursor, coverage: row.done ? "complete" : "partial", generation };
}
export function replayDetail(sourceId: string, sessionId: string, generation: string, id: string): ReplayDetail {
  const row = current(sourceId, sessionId, generation);
  const stored = replayDb().prepare("SELECT body,pair_id FROM replay_events WHERE source=? AND session=? AND generation=? AND id=?").get(sourceId, sessionId, generation, id) as { body: string; pair_id: string | null } | undefined;
  if (!stored) throw new ReplayError("Event not found in this replay generation.", 404);
  const event = decodeEvent(stored);
  const paired = event.pairId ? replayDb().prepare("SELECT body,pair_id FROM replay_events WHERE source=? AND session=? AND generation=? AND id=?")
    .get(sourceId, sessionId, generation, event.pairId) as { body: string; pair_id: string | null } | undefined : undefined;
  const result: ReplayDetail = { event, rawAvailable: false, contentLabel: "Retained derived projection",
    ...(paired ? { pairedEvent: decodeEvent(paired) } : {}),
    transcriptHref: `/collection/session?sourceId=${encodeURIComponent(sourceId)}&sessionId=${encodeURIComponent(sessionId)}&generation=${encodeURIComponent(generation)}&turn=${event.sequence+1}&record=${event.record?.index ?? 0}&expansion=${event.record?.expansion ?? 0}${event.record?.rowId != null ? `&row=${event.record.rowId}` : ""}` };
  const resolved = resolve(sourceId, sessionId, row);
  if (!resolved || !("file" in resolved) || row.changed || fileSignature(resolved.file) !== row.signature) return result;
  if (event.reasoning?.kind === "encrypted") return { ...result, contentLabel: "Encrypted reasoning is unavailable" };
  let content: string | undefined;
  if (row.format === "hermes-sqlite" && event.record?.rowId != null) content = hermesDbMessagesToRecords(resolved.file, sessionId, { afterId: event.record.rowId - 1, limit: 1 }).find(record => JSON.parse(record).__replayRowId === event.record?.rowId);
  else if (isSnapshot(row)) content = snapshotRecords(resolved)[(event.record?.index ?? 1) - 1];
  else if (event.record?.byteOffset != null) {
    const reader = readFileLineRecords(resolved.file, event.record.byteOffset);
    try { content = reader.next().value?.line; } finally { reader.return(undefined); }
  }
  if (content == null) return result;
  const limit = Math.min(MAX_JSONL_RECORD_BYTES, 64 * 1024);
  const bytes = Buffer.from(content);
  return { ...result, rawAvailable: true, content: new TextDecoder().decode(bytes.subarray(0, limit), { stream: bytes.length > limit }), truncated: bytes.length > limit,
    eventContent: transcriptEventContent(content, event.record?.expansion ?? 0, resolved.spec.fields),
    contentLabel: isSnapshot(row) ? "Normalized source record (derived from the source snapshot)" : "Recorded source envelope (may contain multiple events)" };
}

// Replay sequences are dense within a generation. Never apply a position
// from an earlier generation to a replacement transcript.
export function seekTranscript(sourceId:string, sessionId:string, hint:{
  generation?:string; turn?:string; record?:string; row?:string; expansion?:string
}) {
  const row = loadReplay(sourceId,sessionId);
  if (!row || row.changed || !row.count || row.parserVersion !== TRANSCRIPT_PARSER_VERSION ||
      (hint.generation !== undefined && hint.generation !== row.generation)) return null;
  if (!fs.existsSync(row.file)) return null;
  const resolved = resolve(sourceId,sessionId,row);
  if (!resolved || !("file" in resolved) || resolved.file !== row.file ||
      transcriptDescriptorHash(sourceId,resolved.spec) !== row.descriptor) return null;
  const stat = fs.statSync(row.file,{throwIfNoEntry:false});
  if (!stat || row.identity !== `${stat.dev}:${stat.ino}` || fileSignature(row.file)!==row.signature) return null;
  const keys = [sourceId, sessionId, row.generation];
  let target = Number(hint.turn)-1;
  if (hint.turn === undefined && hint.record) {
    const id = [encodeURIComponent(sourceId),encodeURIComponent(sessionId),row.generation,hint.record,hint.expansion ?? "0"].join(":");
    const hit = replayDb().prepare("SELECT sequence FROM replay_events WHERE source=? AND session=? AND generation=? AND id=?")
      .get(...keys,id) as {sequence:number}|undefined;
    if (!hit) return null;
    target = hit.sequence;
  }
  if (!Number.isSafeInteger(target) || target<0 || target>=row.count) return null;
  const start = Math.floor(target/120)*120;
  const turns = (replayDb().prepare("SELECT body,pair_id FROM replay_events WHERE source=? AND session=? AND generation=? AND sequence>=? ORDER BY sequence LIMIT 120")
    .all(...keys,start) as Array<{body:string;pair_id:string|null}>).map(decodeEvent);
  const event = turns[target-start];
  if (!event || event.sequence!==target || (hint.record!==undefined && (String(event.record?.index)!==hint.record ||
      String(event.record?.expansion ?? 0)!==(hint.expansion ?? "0"))) ||
      (hint.row!==undefined && String(event.record?.rowId)!==hint.row) || fileSignature(row.file)!==row.signature) return null;
  return {resolved, turns, start, target, count:row.count, complete:row.done, generation:row.generation};
}
