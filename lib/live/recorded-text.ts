import { evidenceKey } from "../../components/transcript-reader";
import {
  literalPattern,
  developmentCue,
  type RecordedRow,
} from "./reader-text";
import type { LiveTranscriptTurn } from "./types";
import { redactDisplay } from "../redaction";

const noteTypes =
  /^(?:(?:agent|user|assistant|session|working|developer|memory|internal)[._ -])?(?:scratch[ _-]?pad|notes?|annotation|notepad|memo|commentary|plan|todo(?:_list)?|work_log)$/i;
const noteTools =
  /(?:^|[._-])(?:update_plan|write_plan|todowrite|todo_write|write_note|add_note|scratchpad|notepad)$/i;
const marker =
  /^\s*(?:#{1,4}\s+|<|\[)(scratch[ _-]?pad|notes?|working notes?|plan|commentary)(?:\b|[>\]])/i;
function text(value: unknown, depth = 0): string {
  if (depth > 6) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value))
    return value
      .map((x) => text(x, depth + 1))
      .filter(Boolean)
      .join("\n");
  if (value && typeof value === "object") {
    const item = value as Record<string, unknown>;
    if (
      !/encrypted|redacted|image|audio|file/i.test(String(item.type ?? "")) &&
      item.encrypted_content == null &&
      item.redacted_content == null
    )
      return text(
        item.text ??
          item.content ??
          item.summary ??
          item.note ??
          item.notes ??
          item.scratchpad,
        depth + 1,
      );
  }
  return "";
}
export function recordedNote(obj: any, turn: LiveTranscriptTurn) {
  const p = obj?.payload ?? obj?.item ?? obj;
  const kind = String(p?.type ?? "");
  if (turn.reasoning) return "Reasoning";
  if (turn.tool?.phase === "call" && noteTools.test(turn.tool.name))
    return "Plan or note";
  if (
    noteTypes.test(kind) ||
    noteTypes.test(String(p?.role ?? "")) ||
    noteTypes.test(String(p?.subtype ?? "")) ||
    p?.phase === "commentary"
  )
    return /scratch/i.test(kind)
      ? "Scratchpad"
      : p?.phase === "commentary"
        ? "Commentary"
        : "Note";
  return marker.test(turn.preview) ? "Note" : undefined;
}
export const recordSize = 12000;
export function recordScanner(
  query: string,
  notes: boolean,
  target?: number,
  page = 0,
  changes = false,
) {
  const rows: RecordedRow[] = [];
  let detail: string | undefined,
    unavailable = 0,
    limited = 0,
    budget = 196608;
  const needle = query.trim();
  const pattern = needle ? literalPattern(needle) : undefined;
  function scan(t: LiveTranscriptTurn, obj: any, index: number, block?: any) {
    if (target != null && index !== target) return;
    const candidate = obj?.payload ?? obj?.item ?? obj;
    const namedRole =
      candidate?.role ?? candidate?.message?.role ?? candidate?.type;
    const role =
      t.role === "meta" && (namedRole === "user" || namedRole === "assistant")
        ? namedRole
        : t.role;
    if (changes && (role === "tool" || !!t.tool || role === "meta")) return;
    if (!obj || t.type === "truncated" || t.type === "malformed") {
      limited++;
      return;
    }
    const envelope = obj.payload ?? obj.item ?? obj;
    const p = block ?? envelope;
    let kind = recordedNote(obj, t);
    const protectedText =
      /redacted|encrypted/i.test(String(p.type ?? "")) ||
      p.encrypted_content != null ||
      p.redacted_content != null;
    const extra: string[] = [];
    if (!t.record?.expansion && !protectedText) {
      for (const x of [envelope, obj.message]) {
        if (!x) continue;
        for (const key of [
          "scratchpad",
          "scratch_pad",
          "note",
          "notes",
          "working_notes",
        ]) {
          const v = text(x[key]);
          if (v) extra.push(v);
        }
        if (Array.isArray(x.content))
          for (const b of x.content) {
            if (
              noteTypes.test(String(b?.type)) &&
              !b?.encrypted_content &&
              !b?.redacted_content
            ) {
              const value = text(b.text ?? b.content ?? b.note ?? b.scratchpad);
              if (value) extra.push(value);
            }
          }
      }
    }
    let body = "";
    if (t.reasoning) {
      // Some logs have both an opaque blob and a separate readable summary.
      body =
        text(p.summary) ||
        (!protectedText
          ? text(p.thinking ?? p.reasoning ?? p.text ?? p.content)
          : "");
      if (!body) unavailable++;
    } else if (!protectedText) {
      if (t.tool) {
        const raw =
          t.tool.phase === "call"
            ? (p.arguments ?? p.input)
            : (p.output ?? p.result ?? p.content);
        body =
          text(raw) ||
          (!Array.isArray(raw) && raw && typeof raw === "object"
            ? JSON.stringify(raw, null, 2)
            : "");
      } else if (kind || role === "assistant" || role === "user") {
        body = text(
          p.text ??
            p.message?.content ??
            p.message ??
            p.content ??
            p.note ??
            p.notes ??
            p.scratchpad ??
            p.summary,
        );
      }
      if (!body) body = t.role === "meta" ? t.label : t.preview;
    }
    const side = [...new Set(extra)].filter((x) => x !== body).join("\n\n");
    if (side) {
      body = notes && !kind ? side : [body, side].filter(Boolean).join("\n\n");
      kind ??= "Attached note";
    }
    if ((notes && !kind) || !body) return;
    if (
      (body === t.preview && body.endsWith("...")) ||
      body.endsWith("…") ||
      /transcript truncated/i.test(body)
    )
      limited++;
    const clean = redactDisplay(body, { secrets: true });
    const label = redactDisplay(
      role !== t.role ? (role === "user" ? "You" : "Assistant") : t.label,
      { secrets: true },
    ).slice(0, 130);
    const cue = changes ? developmentCue(clean) : undefined;
    if (changes && !cue) return;
    const pos = pattern ? clean.search(pattern) : (cue?.index ?? 0);
    if (
      pos < 0 &&
      pattern &&
      [kind, label, cue?.label].join(" ").search(pattern) < 0
    )
      return;
    const hit = Math.max(0, pos);
    // Keep surrogate pairs intact across page boundaries.
    const edge = (at: number) =>
      at > 0 && /[\uDC00-\uDFFF]/.test(clean.charAt(at)) ? at - 1 : at;
    const pages = Math.max(1, Math.ceil(clean.length / recordSize));
    const available = Math.min(recordSize, Math.max(360, budget));
    const more = clean.length > available;
    const excerpt =
      more && (needle || cue)
        ? clean.slice(
            edge(Math.max(0, hit - 100)),
            edge(hit + Math.max(300, needle.length + 90)),
          )
        : clean.slice(0, edge(available));
    budget -= excerpt.length;
    rows.push({
      index,
      label,
      kind,
      cue: cue?.label,
      role,
      key: evidenceKey(t),
      at: t.at,
      record: t.record?.index,
      excerpt,
      more,
      page: Math.floor(hit / recordSize),
      pages,
    });
    if (target === index && page < pages)
      detail = clean.slice(
        edge(page * recordSize),
        edge((page + 1) * recordSize),
      );
  }
  return { scan, result: () => ({ rows, detail, unavailable, limited }) };
}
