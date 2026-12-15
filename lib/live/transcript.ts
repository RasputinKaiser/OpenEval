import {grokMarkdownRecords} from "./native-events";
import { agentDbRecords } from "./parse-agent-db";
import {openCodeRecords} from "./opencode";
import fs from "node:fs";
import {eventFormat,eventFile,eventRecord,eventFields} from "./event-formats";
import {isHemlock,hemlockMessage,hemlockFields,conversationFile} from "./hemlock";
import { getPath, type FieldMapping } from "../adapters/generic";
import path from "node:path";
import { createHash } from "node:crypto";
import { hermesJsonToRecords } from "../adapters/hermes";
import { hermesDbMessagesToRecords, visitHermesText } from "./parse-hermes-db";
import type { LiveTraceFormat, LiveTranscriptTurn, TranscriptCursorState, TranscriptNormalization, TranscriptResult } from "./types";
import {
  isTruncatedJsonlRecord,
  MAX_JSONL_RECORD_BYTES,
  NON_WS_RE,
  codexToolOutputError,
  jsonPreview as compactPreview,
  parseTimestamp,
  readFileLineRecords,
  readFileLines,
  TRUNCATED_JSONL_RECORD_PREFIX,
} from "./util";

// Preserve the recorded text in a reader window. The JSONL decoder limits
// each record individually and the window budget limits the whole response.
const jsonPreview = (value: unknown, max = MAX_JSONL_RECORD_BYTES) => compactPreview(value, max);
const TRANSCRIPT_TURN_CAP = 20_000;
/** Error context is useful only as a bounded drawer timeline, not a transcript dump. */
export const ERRORING_TURN_CAP = 240;

const HERMES_TRANSCRIPT_MAX_BYTES = 32 * 1024 * 1024;

export const TRANSCRIPT_WINDOW_CAP = 240;
const TRANSCRIPT_WINDOW_BYTES = 8 * 1024 * 1024;

interface TranscriptParseState {
  contextSessionId?: string;
  calls: Map<string, { name: string; at?: number }>;
  lastCodexMessage?: {
    envelope: "event_msg" | "response_item";
    fingerprint: string;
    recordIndex: number;
    role: "user" | "assistant";
  };
}

type Visitor=(turn:LiveTranscriptTurn,obj:unknown,index:number,block?:unknown)=>void;
interface ParseRecordsOptions {
  visit?:Visitor;
  /** A streaming consumer replaces the returned turn list, preserving the same cap and cursor. */
  consume?: (turn: LiveTranscriptTurn) => void;
  sessionId?: string;
  state?: TranscriptParseState;
  startRecordIndex?: number;
  maxTurns?: number;
  expandedOffset?: number;
  location?: () => number;
  fields?: FieldMapping;
}
interface ParseRecordsResult extends TranscriptResult {
  state: TranscriptParseState;
  recordIndex: number;
  resume?: { byteOffset?: number; expandedOffset: number };
}

function mappedRecord(obj: any, fields?: FieldMapping,expected?:string): any {
  const format=eventFormat(fields);
  if(format)return eventRecord(obj,format);
  if(isHemlock(fields)){
    const message=hemlockMessage(obj,expected);
    if(!message)throw Error("Invalid Hemlock conversation record");
    return message;
  }
  if (!fields || !obj || typeof obj !== "object") return obj;
  const name = getPath(obj, fields.toolCallName);
  const output = getPath(obj, fields.toolCallOutput);
  const id = getPath(obj, fields.toolCallId);
  if (output !== undefined) {
    const error = getPath(obj, fields.toolCallError);
    return { ...obj, type: "response_item", payload: { type: "function_call_output", call_id: id, output,
      ...(typeof error === "boolean" ? { is_error: error } : {}) } };
  }
  if (name) return { ...obj, type: "response_item", payload: { type: "function_call", call_id: id, name, arguments: getPath(obj, fields.toolCallInput) } };
  const text = getPath(obj, fields.finalText);
  return typeof text === "string" ? { ...obj, type: "assistant", message: { content: text } } : obj;
}

/** One semantic projection shared by transcripts and replay. */
export function parseTranscriptRecords(records: Iterable<string>, options: ParseRecordsOptions = {}): ParseRecordsResult {
  const turns: LiveTranscriptTurn[] = [];
  let state: TranscriptParseState = options.state ?? { calls: new Map() };
  const normalization: TranscriptNormalization = { rawRecords: 0, suppressedMirrors: 0, compoundRecords: 0 };
  let index = options.startRecordIndex ?? 0;
  let count = 0, truncated = false;
  const limit = options.maxTurns ?? TRANSCRIPT_TURN_CAP;
  let windowBytes = 2;
  let skip = options.expandedOffset ?? 0;
  for (const line of records) {
    if (!NON_WS_RE.test(line)) continue;
    const before = { calls: new Map(state.calls), lastCodexMessage: state.lastCodexMessage, contextSessionId: state.contextSessionId };
    index++;
    normalization.rawRecords++;
    let obj: any;
    let candidates: LiveTranscriptTurn[];
    try {
      if (isTruncatedJsonlRecord(line)) throw new Error("oversized");
      obj = mappedRecord(JSON.parse(line), options.fields, options.sessionId);
      if (obj?.type === "session_meta" && typeof obj.payload?.id === "string") state.contextSessionId = obj.payload.id;
      candidates = expandCompoundTranscriptRecord(obj, state) ?? [toTranscriptTurn(obj, index, state)];
      if (candidates.length > 1) normalization.compoundRecords++;
    } catch {
      candidates = [{ type: isTruncatedJsonlRecord(line) ? "truncated" : "malformed", severity: "warning",
        label: `Malformed/truncated JSONL record ${index}`,
        preview: isTruncatedJsonlRecord(line) ? `Record exceeded the ${MAX_JSONL_RECORD_BYTES}-byte ingestion limit. ${line.slice(TRUNCATED_JSONL_RECORD_PREFIX.length, 420)}` : line.slice(0, 420) }];
    }
    const blocks=options.visit&&obj?compoundBlocks(obj):undefined;
    for (let expansion = 0; expansion < candidates.length; expansion++) {
      const turn = candidates[expansion];
      if (suppressCodexMirror(obj, turn, index, state)) { normalization.suppressedMirrors++; continue; }
      if (expansion < skip) continue;
      // Keep projections compact during indexing and full-text inspection.
      // A visitor has access to the original block regardless of the preview.
      if (options.visit || (options.maxTurns ?? 0) > TRANSCRIPT_WINDOW_CAP) {
        if (turn.preview && turn.preview.length > 420) turn.preview = compactPreview(turn.preview);
      }
      if (options.maxTurns != null && options.maxTurns <= TRANSCRIPT_WINDOW_CAP) {
        windowBytes += Buffer.byteLength(JSON.stringify(turn)) + 1;
      }
      if (count >= limit ||
          (count > 0 && windowBytes > TRANSCRIPT_WINDOW_BYTES)) {
        // Re-read only the unfinished record. Never serialize its potentially large body into a cursor.
        return { turns, normalization, ...(options.consume ? { truncated: true } : {}), state: before, recordIndex: index - 1,
          resume: { byteOffset: options.location?.(), expandedOffset: expansion } };
      }
      turn.record = { index, expansion, ...(options.location ? { byteOffset: options.location() } : {}),
        ...(typeof obj?.__replayRowId === "number" ? { rowId: obj.__replayRowId } : {}) };
      turn.timing = turn.at == null ? "missing" : "recorded";
      if (obj?.inherited === true || obj?.isInherited === true || (options.sessionId && state.contextSessionId && state.contextSessionId !== options.sessionId)) turn.inherited = true;
      const model=obj?.message?.model??obj?.payload?.model??obj?.model;
      if(typeof model==="string"&&/^[a-z0-9._:/-]{1,128}$/i.test(model))turn.recordedModel=model;
      if(expansion===0&&typeof obj?.parentUuid==="string"&&obj.parentUuid)turn.parentKey=createHash("sha256").update(obj.parentUuid).digest("hex").slice(0,20);
      options.visit?.(turn, obj, count, blocks?.[expansion]);
      truncated ||= turn.type === "truncated";
      if (options.consume) options.consume(turn);
      else turns.push(turn);
      count++;
      if (options.consume && count >= limit) truncated = true;
    }
    skip = 0;
    if (count >= limit || (options.maxTurns != null && normalization.rawRecords >= 1000)) break;
  }
  return { turns, truncated, normalization, state, recordIndex: index };
}

function serializeCursorState(parsed: ParseRecordsResult): TranscriptCursorState {
  return { calls: [...parsed.state.calls.entries()].slice(-512), contextSessionId: parsed.state.contextSessionId,
    ...(parsed.state.lastCodexMessage ? { lastCodexMessage: parsed.state.lastCodexMessage } : {}),
    ...(parsed.resume ? { expandedOffset: parsed.resume.expandedOffset, skipCandidates: parsed.resume.expandedOffset } : {}),
    recordIndex: parsed.recordIndex, semanticTurns: parsed.turns.length };
}
function restoreCursorState(state: TranscriptCursorState | undefined): TranscriptParseState {
  return { calls: new Map(state?.calls ?? []), contextSessionId: state?.contextSessionId, ...(state?.lastCodexMessage ? { lastCodexMessage: state.lastCodexMessage } : {}) };
}

export interface TranscriptWindowOptions {
  singleRecord?:boolean;
  visit?:Visitor;
  byteOffset?: number;
  completeOnly?: boolean;
  fields?: FieldMapping;
  state?: TranscriptCursorState;
  /** Session id within a multi-session container (hermes-sqlite DBs). */
  sessionId?: string;
}

export interface TranscriptWindowResult extends TranscriptResult {
  consumedBytes?:number;
  offset: number;
  nextByteOffset: number;
  nextState?: TranscriptCursorState;
  done: boolean;
  revision: { size: number; mtimeMs: number; fingerprint: string };
}

function boundedFileFingerprint(filePath: string, stat: fs.Stats): string {
  const hash = createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  try {
    const sampleSize = Math.min(64 * 1024, stat.size);
    const head = Buffer.alloc(sampleSize);
    if (sampleSize > 0) hash.update(head.subarray(0, fs.readSync(fd, head, 0, sampleSize, 0)));
    if (stat.size > sampleSize) {
      const tailSize = Math.min(64 * 1024, stat.size);
      const tail = Buffer.alloc(tailSize);
      hash.update(tail.subarray(0, fs.readSync(fd, tail, 0, tailSize, Math.max(0, stat.size - tailSize))));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

/** Read one bounded semantic window without reparsing records before the cursor. */
export function readTranscriptWindow(filePath: string, format: LiveTraceFormat | undefined, options: TranscriptWindowOptions = {}): TranscriptWindowResult {
  const stat = fs.statSync(filePath);
  const byteOffset = options.byteOffset ?? 0;
  if (!Number.isInteger(byteOffset) || byteOffset < 0 || byteOffset > stat.size) throw new Error("Invalid transcript cursor position");
  const cursor = options.state;
  const startRecordIndex = cursor?.recordIndex ?? 0;
  const startTurn=cursor?.semanticTurns??0;
  const visit:Visitor|undefined=options.visit?((t,obj,i,block)=>{if(i>=startTurn&&i<startTurn+TRANSCRIPT_WINDOW_CAP)options.visit!(t,obj,i,block);}):undefined;
  const revision = { size: stat.size, mtimeMs: stat.mtimeMs, fingerprint: boundedFileFingerprint(filePath, stat) };
  const isHermesJson = format==="grok-markdown" || format === "hermes-json" || path.extname(filePath).toLowerCase() === ".json";
  if (format==="agent-sqlite" || format==="opencode-sqlite" || format === "hermes-sqlite" || (!isHermesJson && path.extname(filePath).toLowerCase() === ".db")) {
    // One DB file expands to many sessions; `options.sessionId` selects one.
    // The whole message projection is bounded, so a "window" is simply the
    // next slice of the parsed turn list — same shape as the hermes-json path.
    const parsed = format==="opencode-sqlite" || format==="agent-sqlite"?parseSessionTranscript(filePath,format,options.sessionId,visit):parseHermesDbSessionTranscript(filePath, options.sessionId ?? "",visit ? (turn,obj,i,block)=>{
      if(i>=startTurn && i<startTurn+TRANSCRIPT_WINDOW_CAP)
        visitHermesText(filePath,options.sessionId??"",obj,block,(record,part)=>visit(turn,record,i,part));
    }:undefined);
    {
      const wal=fs.statSync(filePath+"-wal",{throwIfNoEntry:false});
      if(wal) revision.fingerprint=createHash("sha256").update([revision.fingerprint,wal.size,wal.mtimeMs,wal.ctimeMs].join("/")).digest("hex");
    }
    const offset = cursor?.semanticTurns ?? 0;
    const turns = parsed.turns.slice(offset, offset + TRANSCRIPT_WINDOW_CAP);
    const done = Boolean(parsed.error) || offset + turns.length >= parsed.turns.length;
    return {
      ...parsed,
      turns,
      offset,
      done,
      nextByteOffset: stat.size,
      ...(!done ? { nextState: { calls: [], recordIndex: parsed.normalization?.rawRecords ?? 0, semanticTurns: offset + turns.length } } : {}),
      revision,
    };
  }
  if (isHermesJson) {
    const parsed = parseSessionTranscript(filePath, format,options.sessionId,visit);
    const offset = cursor?.semanticTurns ?? 0;
    const turns = parsed.turns.slice(offset, offset + TRANSCRIPT_WINDOW_CAP);
    const done = parsed.error ? true : offset + turns.length >= parsed.turns.length;
    return {
      ...parsed,
      turns,
      offset,
      done,
      nextByteOffset: stat.size,
      ...(!done ? { nextState: { calls: [], recordIndex: parsed.normalization?.rawRecords ?? 0, semanticTurns: offset + turns.length } } : {}),
      revision,
    };
  }
  let nextByteOffset = byteOffset;
  let recordOffset = byteOffset;
  let exhausted = false;
  const records = (function* () {
    for (const record of readFileLineRecords(filePath, byteOffset, options.completeOnly)) {
      recordOffset = nextByteOffset;
      nextByteOffset = record.nextOffset;
      yield record.line;
    }
    exhausted = true;
  })();
  const parsed = parseTranscriptRecords(records, {
    state: restoreCursorState(cursor),
    startRecordIndex,
    maxTurns: options.singleRecord ? 1 : TRANSCRIPT_WINDOW_CAP,
    expandedOffset: cursor?.expandedOffset ?? cursor?.skipCandidates,
    location: () => recordOffset,
    visit:options.visit?((t,obj,i,block)=>options.visit!(t,obj,i+startTurn,block)):undefined,
    fields: options.fields??(format==="kimi-wire"||format==="deepseek-jsonl"?eventFields(format):undefined),
    sessionId: options.sessionId,
  });
  const consumedBytes=nextByteOffset;
  if (parsed.resume?.byteOffset != null) nextByteOffset = parsed.resume.byteOffset;
  const done = !parsed.resume && (nextByteOffset >= stat.size || (options.completeOnly === true && exhausted));
  const semanticTurns = (cursor?.semanticTurns ?? 0) + parsed.turns.length;
  return {
    consumedBytes,
    turns: parsed.turns,
    truncated: parsed.truncated,
    normalization: parsed.normalization,
    offset: cursor?.semanticTurns ?? 0,
    nextByteOffset,
    done,
    nextState: { ...serializeCursorState(parsed), semanticTurns },
    revision,
  };
}

/**
 * Transcript projection for one session inside a hermes-sqlite ledger. The
 * DB-backed message rows are projected to Claude-style records and run through
 * the shared semantic-turn pipeline, so drawer rendering, reasoning cards, and
 * tool pairing behave exactly like every other format. An absent/blank
 * sessionId yields an explicit error, never another session's turns.
 */
export function parseHermesDbSessionTranscript(
  filePath: string, sessionId: string, visit?: Visitor, consume?: ParseRecordsOptions["consume"],
): TranscriptResult {
  if (!sessionId) return { turns: [], error: "A session id is required to open a Hermes database transcript." };
  try {
    const records = hermesDbMessagesToRecords(filePath, sessionId);
    if (records.length === 0) return { turns: [], error: "No conversation messages were found for this session in the Hermes ledger." };
    return parseTranscriptRecords(records, { visit, consume });
  } catch (e) {
    return { turns: [], error: e instanceof Error ? e.message : String(e) };
  }
}

export function parseSessionTranscript(filePath: string, format?: LiveTraceFormat, sessionId?: string, visit?: Visitor): TranscriptResult {
  return projectTranscript(filePath, { visit }, format, sessionId);
}

/** Consume the ordinary full-text projection without accumulating a second copy of every turn. */
export function scanSessionTurns(filePath: string, consume: (turn: LiveTranscriptTurn) => void): TranscriptResult {
  return projectTranscript(filePath, { consume });
}

function projectTranscript(
  filePath: string,
  output: Pick<ParseRecordsOptions, "visit" | "consume">,
  format?: LiveTraceFormat,
  sessionId?: string,
): TranscriptResult {
  try {
    if(format==="grok-markdown")return parseTranscriptRecords(grokMarkdownRecords(filePath), output);
    if(format==="opencode-sqlite" || format==="agent-sqlite"){
      const records = format === "agent-sqlite" ? agentDbRecords : openCodeRecords;
      const rows=sessionId?records(filePath,sessionId):[];
      return rows.length?parseTranscriptRecords(rows, output):{turns:[],error:"OpenCode session unavailable"};
    }
    if (format === "hermes-sqlite" || path.extname(filePath).toLowerCase() === ".db") {
      return parseHermesDbSessionTranscript(filePath, sessionId ?? "", output.visit, output.consume);
    }
    const isHermes = format === "hermes-json" || path.extname(filePath).toLowerCase() === ".json";
    if (isHermes) {
      const stat = fs.statSync(filePath);
      if (stat.size > HERMES_TRANSCRIPT_MAX_BYTES) {
        return { turns: [], error: `Hermes transcript exceeds the ${HERMES_TRANSCRIPT_MAX_BYTES / (1024 * 1024)} MiB viewer limit` };
      }
      let raw = "";
      for (const line of readFileLines(filePath)) raw += line + "\n";
      const records = hermesJsonToRecords(raw);
      if (records.length === 0) return { turns: [], error: "Unsupported single-JSON transcript format" };
      return parseTranscriptRecords(records, output);
    }
    // Stream (don't readFileSync a giant string) and cap turns so a multi-hundred-MB
    // JSONL session can be opened without exhausting memory.
    const native=format==="kimi-wire"||format==="deepseek-jsonl"?format:eventFile(filePath);
    const mapping = native ? { fields: eventFields(native) } : conversationFile(filePath)
      ? { fields: hemlockFields, sessionId: path.basename(filePath, ".jsonl") }
      : {};
    return parseTranscriptRecords(readFileLines(filePath), { ...mapping, ...output });
  } catch (e) {
    return { turns: [], error: e instanceof Error ? e.message : String(e) };
  }
}

/** Pick a bounded timeline while reading. Keep each neighbor only once,
 * even when two warnings overlap or a note is also an incident neighbor. */
export function getErroringTurns(
  filePath: string,
  format?: LiveTraceFormat,
  sessionId?: string,
  options: { include?: (turn: LiveTranscriptTurn) => boolean; limit?: number } = {},
): TranscriptResult {
  const limit = Math.min(ERRORING_TURN_CAP, Math.max(1, Math.floor(options.limit || ERRORING_TURN_CAP)));
  const kept: { turn: LiveTranscriptTurn; bytes: number }[] = [];
  let bytes = 1, omitted = false;
  let previous: LiveTranscriptTurn | undefined;
  let afterIncident = false;

  function keep(turn: LiveTranscriptTurn) {
    const size = Buffer.byteLength(JSON.stringify(turn)) + 1;
    kept.push({ turn, bytes: size });
    bytes += size;
    while (kept.length > limit || (kept.length > 1 && bytes > TRANSCRIPT_WINDOW_BYTES)) {
      bytes -= kept.shift()!.bytes;
      omitted = true;
    }
  }

  const result = projectTranscript(filePath, {
    consume(turn) {
      const incident = turn.severity !== "info";
      if (incident && previous) keep(previous);
      const show = incident || afterIncident || options.include?.(turn);
      if (show) keep(turn);
      previous = show ? undefined : turn;
      afterIncident = incident;
    },
  }, format, sessionId);
  if (result.error) return { turns: [], error: result.error };
  return { turns: kept.map(entry => entry.turn), truncated: Boolean(result.truncated || omitted) };
}

/**
 * Joined text of an OpenAI/Anthropic-style content value. Providers have
 * shipped this as a string, a block array, or a wrapper object containing
 * `text`/`content`/`summary`; keep the extractor tolerant while bounding the
 * amount of untrusted reasoning text retained by a single semantic turn.
 */
function contentText(content: unknown, depth = 0): string {
  if (typeof content === "string") return content.slice(0, MAX_JSONL_RECORD_BYTES);
  if (!content || depth > 3) return "";
  if (Array.isArray(content)) {
    let out = "";
    for (const block of content) {
      const text = contentText(block, depth + 1);
      if (!text) continue;
      out += out ? `\n${text}` : text;
      if (out.length >= MAX_JSONL_RECORD_BYTES) break;
    }
    return out.slice(0, MAX_JSONL_RECORD_BYTES);
  }
  if (typeof content !== "object") return "";
  const block = content as Record<string, unknown>;
  if (typeof block.text === "string") return block.text.slice(0, MAX_JSONL_RECORD_BYTES);
  for (const key of ["content", "summary", "thinking", "reasoning", "text"]) {
    const text = contentText(block[key], depth + 1);
    if (text) return text;
  }
  return "";
}

type ReasoningSource = "codex" | "claude" | "generic";
type ReasoningKind = "summary" | "thinking" | "encrypted" | "truncated";

function isReasoningTag(value: unknown): boolean {
  const tag = String(value ?? "").trim().toLowerCase().replace(/[-\s]+/g, "_");
  return tag === "reasoning" || tag === "agent_reasoning" || tag === "thinking" || tag === "agent_thinking"
    || tag === "redacted_thinking" || tag.endsWith("_reasoning");
}

function reasoningTurn(
  type: string,
  subtype: string | undefined,
  at: number | undefined,
  payload: any,
  source: ReasoningSource,
  fallbackKind: ReasoningKind = "summary",
): LiveTranscriptTurn {
  const text = contentText(payload?.summary)
    || contentText(payload?.thinking)
    || contentText(payload?.reasoning)
    || contentText(payload?.content)
    || contentText(payload?.text);
  const rawType = String(payload?.type ?? subtype ?? "").toLowerCase();
  const encrypted = /redacted|encrypted/.test(rawType)
    || payload?.encrypted_content != null
    || payload?.redacted_content != null;
  const kind: ReasoningKind = text
    ? fallbackKind
    : encrypted
      ? "encrypted"
      : /truncated/.test(rawType)
        ? "truncated"
        : fallbackKind;
  const preview = text || (kind === "encrypted" ? "(encrypted reasoning)" : kind === "truncated" ? "(truncated reasoning)" : "(unavailable reasoning)");
  return {
    type,
    subtype: subtype ?? (isReasoningTag(payload?.type) ? String(payload.type) : "reasoning"),
    severity: "info",
    at,
    role: "assistant",
    label: fallbackKind === "thinking" ? "Thinking" : "Reasoning",
    preview: jsonPreview(preview),
    reasoning: { kind, source },
  };
}

function codexMessageProjection(payload: any): { text: string; images: number; files: number } {
  const content = payload?.content;
  if (!Array.isArray(content)) return { text: contentText(content), images: 0, files: 0 };
  const images = content.filter((block: any) => block?.type === "input_image" || block?.type === "output_image").length;
  const files = content.filter((block: any) => block?.type === "input_file" || block?.type === "file").length;
  const textBlocks = content
    .filter((block: any) => typeof block?.text === "string")
    .map((block: any) => block.text as string)
    .filter((text: string) => text.trim() && !/^<\/?(?:image|file)\b/i.test(text.trim()));
  // Multimodal Codex records repeat the human prompt as the longest text block
  // and add paths/tags around image payloads. Keep that semantic prompt once;
  // image/file counts preserve the omitted attachment evidence explicitly.
  const text = images > 0 || files > 0
    ? textBlocks.reduce((longest, candidate) => candidate.length > longest.length ? candidate : longest, "")
    : textBlocks.join("\n");
  return { text, images, files };
}

/** Tool-call arguments as a compact one-liner (parsed when JSON, verbatim otherwise). */
function argsPreview(args: unknown, max = 420): string {
  if (typeof args !== "string") return jsonPreview(args ?? {}, max);
  try { return jsonPreview(JSON.parse(args), max); } catch { return jsonPreview(args, max); }
}

const CODEX_TOOL_CALL_TYPES = new Set(["function_call", "custom_tool_call", "tool_call", "tool_search_call"]);
const CODEX_TOOL_OUTPUT_TYPES = new Set(["function_call_output", "custom_tool_call_output", "tool_result", "tool_output", "tool_search_output"]);

function callId(payload: any): string | undefined {
  return typeof payload?.call_id === "string"
    ? payload.call_id
    : typeof payload?.tool_use_id === "string"
      ? payload.tool_use_id
      : typeof payload?.id === "string"
        ? payload.id
        : undefined;
}

function toolName(payload: any): string {
  return String(payload?.name ?? (payload?.type === "tool_search_call" ? "tool_search" : "(unknown)"));
}

function toolOutputPreview(payload: any, max = 420): string {
  if (payload?.type === "tool_search_output" && Array.isArray(payload.tools)) {
    const names: string[] = [];
    const visit = (value: unknown): void => {
      if (!value || names.length >= 24) return;
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
        return;
      }
      if (typeof value !== "object") return;
      const record = value as Record<string, unknown>;
      if (record.type === "function" && typeof record.name === "string") names.push(record.name);
      if (Array.isArray(record.tools)) visit(record.tools);
    };
    visit(payload.tools);
    return names.length > 0
      ? jsonPreview(`Discovered ${names.length}${names.length >= 24 ? "+" : ""} tools: ${names.join(", ")}`, max)
      : jsonPreview(payload.tools, max);
  }
  const value = payload?.output ?? payload?.result ?? payload?.content ?? payload?.tools ?? "";
  if (Array.isArray(value)) {
    const text = value
      .map((block: any) => typeof block === "string" ? block : typeof block?.text === "string" ? block.text : "")
      .filter(Boolean)
      .join("\n");
    if (text) return jsonPreview(text, max);
  }
  return jsonPreview(value, max);
}

function rawToolOutput(payload: any): string {
  const value = payload?.output ?? payload?.result ?? payload?.content ?? payload?.tools ?? "";
  if (typeof value === "string") return value;
  try { return JSON.stringify(value); } catch { return String(value); }
}

function messageFingerprint(text: string): string {
  return `${text.length}:${createHash("sha256").update(text).digest("hex")}`;
}

function codexConversationRecord(obj: any): {
  envelope: "event_msg" | "response_item";
  role: "user" | "assistant";
  text: string;
} | null {
  if (obj?.type === "event_msg") {
    const payload = obj.payload ?? {};
    if (payload.type === "user_message" || payload.type === "agent_message") {
      return {
        envelope: "event_msg",
        role: payload.type === "user_message" ? "user" : "assistant",
        text: typeof payload.message === "string" ? payload.message : "",
      };
    }
  }
  if (obj?.type === "response_item") {
    const payload = obj.payload ?? {};
    if (payload.type === "message" && (payload.role === "user" || payload.role === "assistant")) {
      return {
        envelope: "response_item",
        role: payload.role,
        text: codexMessageProjection(payload).text,
      };
    }
  }
  return null;
}

function suppressCodexMirror(
  obj: any,
  turn: LiveTranscriptTurn,
  recordIndex: number,
  state: TranscriptParseState,
): boolean {
  const message = codexConversationRecord(obj);
  if (!message || turn.role !== message.role) return false;
  const fingerprint = messageFingerprint(message.text);
  const previous = state.lastCodexMessage;
  const mirrored = Boolean(
    previous
    && previous.envelope !== message.envelope
    && previous.role === message.role
    && previous.fingerprint === fingerprint
    && recordIndex - previous.recordIndex <= 3,
  );
  if (!mirrored) {
    state.lastCodexMessage = {
      envelope: message.envelope,
      fingerprint,
      recordIndex,
      role: message.role,
    };
  }
  return mirrored;
}

function toolCallTurn(payload: any, type: string, at: number | undefined, state: TranscriptParseState): LiveTranscriptTurn {
  const id = callId(payload);
  const name = toolName(payload);
  if (id && (state.calls.size < 512 || state.calls.has(id))) state.calls.set(id, { name, at: state.calls.has(id) ? undefined : at });
  return {
    type,
    subtype: payload.type,
    severity: /error|fail|abort/i.test(String(payload.status ?? "")) ? "error" : "info",
    at,
    role: "tool",
    label: `Tool: ${name}`,
    preview: argsPreview(payload.arguments ?? payload.input),
    tool: {
      ...(id ? { callId: id } : {}),
      name,
      phase: "call",
      ...(typeof payload.status === "string" ? { status: payload.status } : {}),
    },
  };
}

function toolResultTurn(payload: any, type: string, at: number | undefined, state: TranscriptParseState): LiveTranscriptTurn {
  const id = callId(payload);
  const pending = id ? state.calls.get(id) : undefined;
  const name = pending?.name ?? (typeof payload?.name === "string" ? toolName(payload) : "Tool");
  const preview = toolOutputPreview(payload);
  const recordedError = payload.is_error === true || payload.isError === true || /error|fail|abort/i.test(String(payload.status ?? ""));
  const inferredError = codexToolOutputError(rawToolOutput(payload));
  const errored = recordedError || inferredError;
  const durationMs = pending?.at != null && at != null && at >= pending.at ? at - pending.at : undefined;
  if (id) state.calls.delete(id);
  return {
    type,
    subtype: payload.type,
    severity: errored ? "error" : "info",
    at,
    role: "tool",
    label: `${name} result${errored ? " — error" : ""}`,
    preview,
    tool: {
      ...(id ? { callId: id } : {}),
      name,
      phase: "result",
      statusSource: payload.__statusSource === "inferred" ? "inferred" : recordedError ? "recorded" : inferredError ? "inferred" : payload.is_error != null || payload.isError != null || payload.status != null ? "recorded" : "inferred",
      ...(typeof payload.status === "string" ? { status: payload.status } : {}),
      ...(durationMs != null ? { durationMs } : {}),
    },
  };
}

/**
 * Claude/ncode stores prose, thinking, and one or more tool blocks inside one
 * JSONL record. Expand that compound envelope into semantic viewer turns so
 * each call/result keeps its own ID, name, status, duration, and searchable
 * bounded preview. Raw transcript files remain untouched.
 */
function compoundBlocks(obj: any): any[] {
  const type = obj?.type;
  if ((type !== "assistant" && type !== "user") || !Array.isArray(obj.message?.content)) return [];
  return obj.message.content.filter((block: any) => block && typeof block === "object" && (
    (type === "assistant" && (isReasoningTag(block.type) || block.type === "tool_use"))
    || ((block.type === "text" || block.type === "input_text") && typeof block.text === "string" && block.text)
    || (type === "user" && block.type === "tool_result")
  ));
}

/** Expand only the selected semantic block; sibling tool/assistant contents stay separate. */
export function transcriptEventContent(line: string, expansion: number, fields?: FieldMapping): { text: string; label: string; truncated: boolean } | undefined {
  let obj: any;
  try { obj = mappedRecord(JSON.parse(line), fields); } catch { return undefined; }
  const blocks = compoundBlocks(obj);
  const payload = blocks.length ? blocks[expansion] : obj.payload ?? obj.item ?? obj;
  if (!payload || (blocks.length === 0 && expansion !== 0)) return undefined;
  if (/redacted|encrypted/.test(String(payload.type ?? "")) || payload.encrypted_content != null || payload.redacted_content != null) return undefined;
  let value: unknown, label = "Recorded content";
  if (CODEX_TOOL_CALL_TYPES.has(payload.type) || payload.type === "tool_use") {
    value = payload.arguments ?? payload.input; label = "Recorded input";
  } else if (CODEX_TOOL_OUTPUT_TYPES.has(payload.type)) {
    value = payload.output ?? payload.result ?? payload.content ?? payload.tools; label = "Recorded output";
  } else if (isReasoningTag(payload.type)) {
    value = payload.summary ?? payload.thinking ?? payload.reasoning ?? payload.content ?? payload.text;
    label = "Recorded reasoning";
  } else if (payload.type === "message" && obj.type === "response_item") value = typeof payload.content === "string" ? payload.content : codexMessageProjection(payload).text;
  else value = payload.text ?? payload.message?.content ?? (typeof payload.message === "string" ? payload.message : undefined) ?? payload.content;
  if (value == null) return undefined;
  if (Array.isArray(value)) {
    const texts = value.map(block => typeof block === "string" ? block : typeof block?.text === "string" ? block.text : typeof block?.content === "string" ? block.content : undefined);
    if (texts.every(text => text !== undefined)) value = texts.join("\n");
  }
  // Pretty-print structured inputs without treating executable text as code.
  if (label === "Recorded input" && typeof value === "string") { try { value = JSON.parse(value); } catch { /* verbatim input */ } }
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  if (text == null) return undefined;
  const bytes = Buffer.from(text);
  return { text: new TextDecoder().decode(bytes.subarray(0, 64 * 1024), { stream: bytes.length > 64 * 1024 }), label, truncated: bytes.length > 64 * 1024 };
}

function expandCompoundTranscriptRecord(obj: any, state: TranscriptParseState): LiveTranscriptTurn[] | null {
  const type = String(obj?.type ?? "");
  const content = obj?.message?.content;
  if ((type !== "assistant" && type !== "user") || !Array.isArray(content)) return null;
  const at = parseTimestamp(obj?.timestamp) ?? undefined;
  const turns: LiveTranscriptTurn[] = [];
  // Preserve block order, including prose between tool calls. Grouping all
  // reasoning/prose/tools by kind changes what the source actually recorded.
  for (const block of compoundBlocks(obj)) {
    if (!block || typeof block !== "object") continue;
    if (type === "assistant" && isReasoningTag(block.type)) {
      turns.push(reasoningTurn(type, "thinking", at, block, "claude", "thinking"));
    } else if ((block.type === "text" || block.type === "input_text") && typeof block.text === "string" && block.text) {
      turns.push({ type, subtype: "text", severity: "info", at, role: type,
        label: type === "assistant" ? "Assistant" : "You", preview: jsonPreview(block.text) });
    } else if (type === "assistant" && block.type === "tool_use") {
      turns.push(toolCallTurn(block, type, at, state));
    } else if (type === "user" && block.type === "tool_result") {
      turns.push(toolResultTurn(block, type, at, state));
    }
  }
  return turns.length > 0 ? turns : null;
}

function toTranscriptTurn(obj: any, index: number, state: TranscriptParseState): LiveTranscriptTurn {
  const type = typeof obj?.type === "string" ? obj.type : "unknown";
  const subtype = typeof obj?.subtype === "string" ? obj.subtype : undefined;
  const at = parseTimestamp(obj?.timestamp) ?? undefined;

  if (type === "session_meta") {
    const sub = obj.payload?.source?.subagent;
    return {
      type,
      subtype,
      severity: "info",
      at,
      role: "meta",
      label: sub ? `Codex session — subagent ${sub.thread_spawn?.agent_nickname ?? ""}`.trim() : "Codex session",
      preview: jsonPreview({
        id: obj.payload?.id ?? obj.payload?.session_id,
        cwd: obj.payload?.cwd,
        originator: obj.payload?.originator,
        cliVersion: obj.payload?.cli_version,
        modelProvider: obj.payload?.model_provider,
        source: obj.payload?.source,
      }),
    };
  }

  if (type === "event_msg") {
    const payload = obj.payload ?? {};
    if (isReasoningTag(payload.type)) return reasoningTurn(type, payload.type, at, payload, "codex");
    if (payload.type === "agent_message") {
      return { type, subtype: payload.type, severity: "info", at, role: "assistant", label: "Assistant", preview: jsonPreview(payload.message ?? "") };
    }
    if (payload.type === "user_message") {
      return { type, subtype: payload.type, severity: "info", at, role: "user", label: "You", preview: jsonPreview(payload.message ?? "") };
    }
    // Misc events are quiet meta — EXCEPT genuine failure events (error,
    // stream_error, turn_aborted, turn_failed…), which must stay visible and
    // counted in the viewer's warning tally.
    const failureEvent = /error|abort|fail/i.test(String(payload.type ?? ""));
    return {
      type,
      subtype: payload.type,
      severity: failureEvent ? "warning" : "info",
      at,
      role: "meta",
      label: payload.type === "token_count" ? "Usage" : `Event: ${payload.type ?? index}`,
      preview: jsonPreview(payload.type === "token_count" ? payload.info?.total_token_usage ?? payload.info : payload.message ?? payload),
    };
  }

  // Some newer adapters emit a flat reasoning record rather than wrapping it
  // in response_item/item.completed. Normalize it before generic meta output.
  if (isReasoningTag(type) || isReasoningTag(subtype)) {
    return reasoningTurn(type, subtype, at, obj, "generic");
  }

  // New Codex thread/item rollouts use flat lifecycle records instead of the
  // legacy response_item envelope. Keep the viewer faithful to the same
  // user/assistant/tool evidence that the summary parser sees, while still
  // returning bounded previews rather than raw record bodies.
  if (type === "thread.started") {
    return {
      type,
      subtype,
      severity: "info",
      at,
      role: "meta",
      label: "Codex thread",
      preview: jsonPreview({
        id: obj.thread_id ?? obj.session_id,
        cwd: obj.cwd,
        source: obj.source,
        version: obj.cli_version ?? obj.version,
      }),
    };
  }

  if (type === "turn.completed" || type === "turn_complete") {
    const payload = obj.payload ?? obj;
    const failed = payload.is_error === true || payload.isError === true || /error|fail|abort/i.test(String(payload.status ?? ""));
    return {
      type,
      subtype,
      severity: failed ? "error" : "info",
      at,
      role: "meta",
      label: failed ? "Turn completed — error" : "Turn completed",
      preview: jsonPreview({
        status: payload.status,
        stopReason: payload.stop_reason ?? payload.stopReason,
        durationMs: payload.duration_ms ?? payload.durationMs,
      }),
    };
  }

  if (type === "item.completed" || type === "item") {
    const item = obj.item ?? obj.payload ?? {};
    const itemType = String(item.type ?? "");
    const itemAt = parseTimestamp(item.timestamp) ?? at;
    if (itemType === "user_message" || item.role === "user") {
      return { type, subtype: itemType || subtype, severity: "info", at: itemAt, role: "user", label: "You", preview: jsonPreview(item.text ?? contentText(item.content) ?? "") };
    }
    if (itemType === "agent_message" || itemType === "message" || item.role === "assistant") {
      const text = typeof item.text === "string" ? item.text : contentText(item.content);
      return { type, subtype: itemType || subtype, severity: "info", at: itemAt, role: "assistant", label: "Assistant", preview: jsonPreview(text) };
    }
    if (isReasoningTag(itemType)) return reasoningTurn(type, itemType, itemAt, item, "codex");
    if (CODEX_TOOL_CALL_TYPES.has(itemType)) return toolCallTurn(item, type, itemAt, state);
    if (CODEX_TOOL_OUTPUT_TYPES.has(itemType)) return toolResultTurn(item, type, itemAt, state);
    return { type, subtype: itemType || subtype, severity: "info", at: itemAt, role: "meta", label: `Item: ${itemType || "record"}`, preview: jsonPreview(item) };
  }

  if (type === "response_item") {
    const payload = obj.payload ?? {};
    if (payload.type === "message") {
      const role = String(payload.role ?? "");
      const projection = codexMessageProjection(payload);
      const text = projection.text;
      if (role === "assistant") return { type, subtype: "message", severity: "info", at, role: "assistant", label: "Assistant", preview: jsonPreview(text) };
      if (role === "user") return {
        type,
        subtype: "message",
        severity: "info",
        at,
        role: "user",
        label: "You",
        preview: jsonPreview(text),
        ...((projection.images > 0 || projection.files > 0) ? {
          media: {
            ...(projection.images > 0 ? { images: projection.images } : {}),
            ...(projection.files > 0 ? { files: projection.files } : {}),
          },
        } : {}),
      };
      // developer/system prompts are plumbing, not conversation
      return { type, subtype: "message", severity: "info", at, role: "meta", label: `${role || "message"} prompt`, preview: jsonPreview(text) };
    }
    if (CODEX_TOOL_CALL_TYPES.has(payload.type)) return toolCallTurn(payload, type, at, state);
    if (CODEX_TOOL_OUTPUT_TYPES.has(payload.type)) return toolResultTurn(payload, type, at, state);
    if (isReasoningTag(payload.type)) return reasoningTurn(type, payload.type, at, payload, "codex");
    return { type, subtype: payload.type, severity: "info", at, role: "meta", label: `Response: ${payload.type ?? "item"}`, preview: jsonPreview(payload) };
  }

  if (type === "system") {
    const warnings = Number(obj.hookErrors ?? 0) || 0;
    return {
      type,
      subtype,
      severity: warnings > 0 ? "warning" : "info",
      at,
      role: "meta",
      label: subtype ? `System / ${subtype}` : "System event",
      preview: jsonPreview({ cwd: obj.cwd, sessionId: obj.sessionId ?? obj.session_id, stopReason: obj.stopReason, hookErrors: obj.hookErrors, messageCount: obj.messageCount }),
    };
  }

  if (type === "assistant" && Array.isArray(obj.message?.content)) {
    const tools = obj.message.content.filter((b: any) => b.type === "tool_use");
    const text = obj.message.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join(" ");
    const thinkingCount = obj.message.content.filter((b: any) => b.type === "thinking").length;
    if (tools.length) {
      const names = tools.map((b: any) => b.name).filter(Boolean);
      // Keep the assistant's prose — a record often carries intent text AND
      // the tool call, and this is the only turn that text appears in.
      const parts = [text, ...tools.map((b: any) => argsPreview(b.input))].filter(Boolean);
      return {
        type, subtype, severity: "info", at, role: "tool",
        label: `Tool: ${names.join(", ") || "(unknown)"}`,
        preview: parts.join("\n"),
      };
    }
    return {
      type,
      subtype,
      severity: "info",
      at,
      role: "assistant",
      label: thinkingCount && !text ? "Thinking" : "Assistant",
      preview: jsonPreview(text || `(${thinkingCount} thinking block${thinkingCount === 1 ? "" : "s"})`),
    };
  }

  if (type === "user" && obj.message) {
    const c = obj.message.content;
    if (typeof c === "string") {
      return { type, subtype, severity: "info", at, role: "user", label: "You", preview: jsonPreview(c) };
    }
    if (Array.isArray(c)) {
      const results = c.filter((b: any) => b.type === "tool_result");
      if (results.length) {
        const errored = results.some((b: any) => b.is_error);
        return {
          type, subtype, severity: errored ? "error" : "info", at, role: "tool",
          label: errored ? "Tool result — error" : "Tool result",
          preview: jsonPreview(results.map((b: any) => contentText(b.content)).join("\n") || results),
        };
      }
      const text = contentText(c);
      if (text) return { type, subtype, severity: "info", at, role: "user", label: "You", preview: jsonPreview(text) };
      return { type, subtype, severity: "info", at, role: "meta", label: "User event", preview: jsonPreview(c) };
    }
  }

  if (type === "result") {
    return {
      type,
      subtype,
      severity: obj.is_error ? "error" : "info",
      at,
      role: "meta",
      label: obj.is_error ? "Final result error" : "Final result",
      preview: jsonPreview({ stopReason: obj.stop_reason, durationMs: obj.duration_ms, numTurns: obj.num_turns, usage: obj.usage, costUsd: obj.total_cost_usd }),
    };
  }

  return {
    type,
    subtype,
    severity: type === "queue-operation" ? "warning" : "info",
    at,
    role: "meta",
    label: `${type || "Trace"} event ${index}`,
    preview: jsonPreview(obj),
  };
}
