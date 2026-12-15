import { z } from "zod";
import { searchTerms } from "../live/reader-text";
import { loadReplay, replayDb, decodeEvent } from "./store";
import { ReplayError } from "./service";
import type { ReplayEvent } from "./types";

export const investigationQuery = z.object({
  sourceId: z.string().min(1).max(256),
  sessionId: z.string().min(1).max(1024),
  generation: z.string().min(1).max(128),
  mode: z.enum(["all", "prompts", "chat", "errors", "tools", "slow"]).default("all"),
  tool: z.string().max(300).default(""),
  q: z.string().trim().max(512).default(""),
  fallback: z.literal("terms").optional(),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  focus: z.string().max(4096).default(""),
});

type Query = z.infer<typeof investigationQuery>;
export type InvestigationMode = Query["mode"];
const PAGE = 12;
const modes = {
  all: "1",
  prompts: "json_extract(e.body,'$.role')='user'",
  chat: "e.kind='chat'",
  tools: "e.phase IN ('call','result')",
  errors: "e.kind='errors'",
  slow: "e.phase='result' AND p.id IS NOT NULL",
};

// Do not infer a duration from nearest neighbors. Missing, reversed, ambiguous
// or cross-generation pairs do not enter the ranked timing view.
const paired = `LEFT JOIN replay_events p ON
  p.source=e.source AND p.session=e.session AND p.generation=e.generation
  AND p.id=e.pair_id AND p.pair_id=e.id AND p.call_id=e.call_id AND length(p.call_id)>0
  AND p.phase='call' AND e.phase='result' AND p.sequence<e.sequence
  AND p.at>=0 AND e.at>=p.at AND e.at<=8640000000000000
  AND json_extract(p.body,'$.tool.name')=json_extract(e.body,'$.tool.name')`;

function compact(event: ReplayEvent, terms: string[]) {
  const preview = event.reasoning ? "" : event.preview;
  const lower = preview.toLowerCase();
  let first = -1;
  for (const term of terms) {
    const at = lower.indexOf(term.toLowerCase());
    if (at >= 0 && (first < 0 || at < first)) first = at;
  }
  const start = Math.max(0, first - 75);
  return {
    id: event.id, sequence: event.sequence, kind: event.kind, role: event.role, at: event.at,
    label: event.label, statusSource: event.tool?.statusSource, inherited: event.inherited,
    preview: (start ? "…" : "") + preview.slice(start, start + 480) + (preview.length > start + 480 ? "…" : ""),
    reasoning: !!event.reasoning,
  };
}

type Hits = Array<ReturnType<typeof compact> & { elapsed: number | null }>;
const pages = new Map<string, { hits: Hits; total: number; page: number; terms?: string[] }>();

export function investigate(params: Query) {
  const { sourceId, sessionId, generation, q, mode, tool, focus } = params;
  const db = replayDb();
  return db.transaction(() => {
    const row = loadReplay(sourceId, sessionId);
    if (!row || row.generation !== generation) throw new ReplayError("This session index changed. Reload to inspect the current generation.", 409);
    const ids = [sourceId, sessionId, generation];
    const key = JSON.stringify([...ids, row.count, row.lastIndexedAt, mode, tool, q, params.fallback, params.page]);
    let cached = pages.get(key);
    if (!cached) {
      const values = [...ids];
      let where = "e.source=? AND e.session=? AND e.generation=? AND " + modes[mode];
      if (tool) { where += " AND json_extract(e.body,'$.tool.name')=?"; values.push(tool); }
      const contains = "(instr(lower(e.label), lower(?)) OR (e.kind!='reasoning' AND instr(lower(e.preview), lower(?))))";
      const count = () => db.prepare(`SELECT count(*) FROM replay_events e ${mode === "slow" ? paired : ""} WHERE ${where}`).pluck().get(...values) as number;
      const scope = where;
      if (q) {
        where += " AND " + contains;
        values.push(q, q);
      }
      let total = count();
      let terms: string[] | undefined;
      // Collection matches across messages. Fall back only for a short
      // multi-term query explicitly handed off from that search.
      if (!total && q && params.fallback === "terms") {
        const words = searchTerms(q);
        if (words.length) {
          where = scope + " AND (" + words.map(() => contains).join(" OR ") + ")";
          values.splice(-2, 2, ...words.flatMap(word => [word, word]));
          total = count();
          if (total) terms = words;
        }
      }
      const from = `FROM replay_events e ${paired} WHERE ${where}`;
      const page = Math.min(params.page, Math.max(1, Math.ceil(total / PAGE)));
      const order = mode === "slow" ? "elapsed DESC, e.sequence" : "e.sequence";
      const matches = total === 0 ? [] : db.prepare(`SELECT e.body, e.pair_id, e.at - p.at AS elapsed ${from}
        ORDER BY ${order} LIMIT ? OFFSET ?`).all(...values, PAGE, (page - 1) * PAGE) as Array<{ body: string; pair_id: string | null; elapsed: number | null }>;
      const hits = matches.map((item) => ({ ...compact(decodeEvent(item), terms ?? [q]), elapsed: item.elapsed }));
      cached = { hits, total, page, terms };
      if (pages.size >= 24) pages.delete(pages.keys().next().value!);
      pages.set(key, cached);
    }
    const { hits, total, page, terms } = cached;
    const target = hits.find((h) => h.id === focus) ?? hits[0];
    const nearby = target ? db.prepare(`SELECT body, pair_id FROM replay_events
      WHERE source=? AND session=? AND generation=? AND sequence BETWEEN ? AND ? ORDER BY sequence`)
      .all(...ids, target.sequence - 3, target.sequence + 3) as { body: string; pair_id: string | null }[] : [];
    return {
      generation, count: row.count, complete: row.done, retained: !row.rawAvailable || row.changed,
      hits, terms, page, pages: Math.ceil(total / PAGE), total, target: target?.id,
      context: nearby.map((e) => compact(decodeEvent(e), terms ?? [q])),
    };
  })();
}
export type Investigation = ReturnType<typeof investigate>;
