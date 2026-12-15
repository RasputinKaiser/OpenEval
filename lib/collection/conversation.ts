import {grokMarkdownRecords} from "../live/native-events";
import {eventFile,eventRecord} from "../live/event-formats";
import {conversationFile,hemlockMessage} from "../live/hemlock";
import fs from "node:fs";
import path from "node:path";
import { hermesJsonToRecords } from "../adapters/hermes";
import { readFileLines, stripIdeContextWrapper } from "../live";

export interface ConversationMessage {
  role: "user" | "assistant";
  text: string;
}

export type ConversationEvidence = (ConversationMessage | {
  role: "tool";
  text: string;
  name: string;
  input: string;
  isError?: boolean;
}) & { record: number };

function boundedText(value: unknown, limit: number): string {
  let text = contentText(value);
  if (!text && value != null) text = typeof value === "string" ? value : JSON.stringify(value);
  // Codex may encode a list of text blocks inside its output string.
  if (text.length < 512 * 1024 && text.trimStart().startsWith("[")) {
    try { const decoded = contentText(JSON.parse(text)); if (decoded) text = decoded; } catch {}
  }
  return text.length <= limit ? text : `${text.slice(0, Math.floor(limit / 3))}\n[excerpt clipped]\n${text.slice(-(limit - Math.floor(limit / 3)))}`;
}

type ConversationRecordMessage = ConversationMessage & {
  source: "native" | "event_msg" | "response_item" | "legacy";
};

const HERMES_MAX_BYTES = 32 * 1024 * 1024;

function contentText(content: unknown, dropAngleBlocks = false): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (typeof block === "string") return block;
      if (!block || typeof block !== "object") return "";
      const text = (block as { text?: unknown }).text;
      return typeof text === "string" ? text : "";
    })
    .filter((text) => text && !(dropAngleBlocks && text.trimStart().startsWith("<") && !/<command-name>\s*\/[^<]+<\/command-name>/.test(text)))
    .join(" ");
}

function normalizeUserText(text: string): string {
  const normalized = stripIdeContextWrapper(text).trim();
  const command = normalized.match(/<command-name>\s*(\/[^<]+)<\/command-name>/);
  if (command && /^<command-(message|name)>/.test(normalized)) {
    const args = normalized.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1]?.trim();
    return `User invoked ${command[1].trim()}${args ? `\n${args}` : ""}`;
  }
  return normalized;
}

function messagesFromRecord(obj: Record<string, unknown>): ConversationRecordMessage[] {
  if ((obj as { isSidechain?: boolean }).isSidechain) return [];
  const type = obj.type;
  const message = obj.message as { content?: unknown } | undefined;

  if (type === "user" && message && !(obj as { isMeta?: boolean }).isMeta) {
    const text = normalizeUserText(contentText(message.content, true));
    return text && !text.startsWith("<") ? [{ role: "user", text, source: "native" }] : [];
  }
  if (type === "assistant" && message) {
    const text = contentText(message.content).trim();
    return text ? [{ role: "assistant", text, source: "native" }] : [];
  }
  if (type === "event_msg") {
    const payload = obj.payload as { type?: string; message?: unknown } | undefined;
    const text = typeof payload?.message === "string" ? payload.message.trim() : "";
    if (payload?.type === "user_message" && text) return [{ role: "user", text: normalizeUserText(text), source: "event_msg" }];
    if (payload?.type === "agent_message" && text) return [{ role: "assistant", text, source: "event_msg" }];
    return [];
  }
  if (type === "response_item") {
    const payload = obj.payload as { type?: string; role?: string; content?: unknown } | undefined;
    if (payload?.type !== "message") return [];
    const rawText = contentText(payload.content, payload.role === "user").trim();
    const text = payload.role === "user" ? normalizeUserText(rawText) : rawText;
    if (!text) return [];
    if (payload.role === "user") return [{ role: "user", text, source: "response_item" }];
    if (payload.role === "assistant") return [{ role: "assistant", text, source: "response_item" }];
    return [];
  }
  if (type === "user_msg" || type === "user_message") {
    const payload = obj.payload as { message?: unknown; text?: unknown } | undefined;
    const raw = payload?.message ?? payload?.text ?? obj.message ?? obj.text;
    const text = typeof raw === "string" ? normalizeUserText(raw) : "";
    return text ? [{ role: "user", text, source: "legacy" }] : [];
  }
  return [];
}

function hermesRecords(file: string): string[] {
  // The file was discovered earlier in the scan; it can vanish or shrink
  // before this read. A vanished transcript means "no evidence here", not
  // "abort mining the whole directory".
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return [];
  }
  if (stat.size > HERMES_MAX_BYTES) return [];
  let raw = "";
  for (const line of readFileLines(file)) raw += line + "\n";
  return hermesJsonToRecords(raw);
}

/** Stream normalized user/assistant prose across supported transcript formats. */
export function* readConversationEvidence(file: string): Generator<ConversationEvidence> {
  const records: Iterable<string> = eventFile(file)==="grok-markdown"?grokMarkdownRecords(file):path.extname(file).toLowerCase() === ".json"
    ? hermesRecords(file)
    : readFileLines(file);
  const hemlock=conversationFile(file);
  const format=eventFile(file);
  let previous: ConversationRecordMessage | null = null;
  let record = 0;
  const calls = new Map<string, { name: string; input: string }>();

  for (const line of records) {
    record++;
    if (!line.trim()) continue;
    let obj: Record<string, unknown>;
    try { obj = JSON.parse(line); } catch { continue; }
    // "null" is valid JSON — a bare scalar must skip, not throw on property access.
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
    if(format)obj=eventRecord(obj,format);
    if(hemlock){
      const message=hemlockMessage(obj,path.basename(file,".jsonl"));
      if(message && !message.inherited) yield {record,role:message.message.role as "user"|"assistant",text:message.message.content[0].text};
      continue;
    }
    if (obj.isSidechain) continue;
    const payload = obj.payload as Record<string, unknown> | undefined;
    const message = obj.message as { content?: unknown } | undefined;
    const blocks = Array.isArray(message?.content) ? message.content : [];
    const nativeCalls = obj.type === "assistant" ? blocks.filter(b => b?.type === "tool_use") : [];
    const nativeResults = obj.type === "user" ? blocks.filter(b => b?.type === "tool_result") : [];
    const codexCall = obj.type === "response_item" && ["function_call", "custom_tool_call", "tool_call"].includes(String(payload?.type));
    const codexResult = obj.type === "response_item" && ["function_call_output", "custom_tool_call_output", "tool_result", "tool_output"].includes(String(payload?.type));
    for (const call of [...nativeCalls, ...(codexCall && payload ? [payload] : [])]) {
      const id = call.call_id ?? call.id;
      if (typeof id !== "string") continue;
      const name = String(call.name ?? "unknown");
      let input = call.arguments ?? call.input ?? "";
      if (typeof input === "string" && input.length < 512 * 1024) { try { input = JSON.parse(input); } catch {} }
      // Show the material written, rather than spending the excerpt on both
      // old/new copies. One edit can implement several distinct corrections.
      if (input && typeof input === "object" && !Array.isArray(input) && /edit|write|patch/i.test(name)) {
        const fields = input as Record<string, unknown>;
        const written = fields.new_string ?? fields.content;
        if (typeof written === "string") input = { file: fields.file_path ?? fields.path, written };
      }
      calls.set(id, { name, input: boundedText(input, /edit|write|patch/i.test(name) ? 3000 : 600) });
      if (calls.size > 256) calls.delete(calls.keys().next().value!);
    }
    for (const result of [...nativeResults, ...(codexResult && payload ? [payload] : [])]) {
      const id = result.call_id ?? result.tool_use_id;
      const call = typeof id === "string" ? calls.get(id) : undefined;
      const text = boundedText(result.output ?? result.content ?? result.result ?? "", 1200);
      if (text) yield { role: "tool", record, text, name: call?.name ?? "unknown", input: call?.input ?? "", ...(typeof result.is_error === "boolean" ? { isError: result.is_error } : {}) };
    }
    for (const message of messagesFromRecord(obj)) {
      // New Codex rollouts echo a turn as an adjacent event_msg/response_item
      // pair. Source-aware suppression keeps that protocol duplicate out while
      // preserving genuinely repeated prompts, even when they occur nearby.
      const isProtocolPair = previous && (
        (previous.source === "event_msg" && message.source === "response_item") ||
        (previous.source === "response_item" && message.source === "event_msg")
      );
      if (previous && isProtocolPair && previous.role === message.role && previous.text === message.text) {
        previous = message;
        continue;
      }
      yield { role: message.role, text: message.text, record };
      previous = message;
    }
  }
}

/** Conversation-only projection keeps search and existing consumers unchanged. */
export function* readConversationMessages(file: string): Generator<ConversationMessage> {
  for (const message of readConversationEvidence(file)) {
    if (message.role !== "tool") yield { role: message.role, text: message.text };
  }
}
