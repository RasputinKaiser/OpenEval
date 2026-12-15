import { redactDisplay } from "../redaction";
const display = (value: string) => redactDisplay(value, { secrets: true });
import type Database from "better-sqlite3";

export class InvalidHistoryQuery extends Error {}

export function parseHistoryQuery(query: string) {
  if (!query.trim() || query.length > 512) throw new InvalidHistoryQuery("Enter 1–512 characters.");
  const clauses: string[] = [];
  const values: (string | number)[] = [];
  let explicitLegacy = false;
  const phrases: string[] = [];
  const tokens = /\s*(?:([a-z]+):)?(?:"([^"]+)"|([^"\s]+))(?=\s|$)/iy;
  const input = query.trim();
  while (tokens.lastIndex < input.length) {
    const token = tokens.exec(input);
    if (!token) throw new InvalidHistoryQuery("Check the quotes around each phrase.");
    const field = token[1]?.toLowerCase();
    const value = (token[2] ?? token[3]).trim();
    if (!value || (/:$/.test(value) && !field)) throw new InvalidHistoryQuery("Each filter needs a value.");
    if (field === "after" || field === "before") {
      const day = Date.parse(value + "T00:00:00Z");
      if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== value)
        throw new InvalidHistoryQuery("Use a valid YYYY-MM-DD date.");
      clauses.push("CAST(at AS INTEGER) " + (field === "after" ? ">= ?" : "< ?"));
      values.push(day);
    } else if (field === "source" || field === "project" || field === "model") {
      const column =
        field === "source"
          ? "source_id"
          : field === "model"
            ? "json_extract(c.session_json,'$.model')"
            : "project";
      if (field === "source" && value.toLowerCase() === "ncode") explicitLegacy = true;
      clauses.push(
        field === "source" && value.toLowerCase() === "ncode"
          ? "lower(source_id)=lower(?)"
          : "instr(lower(" + column + "), lower(?)) > 0",
      );
      values.push(value);
    } else if (field === "has" && value === "error") {
      clauses.push(
        "(json_extract(c.session_json,'$.isError') = 1 OR json_extract(c.session_json,'$.toolErrors') > 0)",
      );
    } else {
      if (field && !["user", "assistant", "title"].includes(field))
        throw new InvalidHistoryQuery(
          "Unknown filter. See Query guide or quote the whole expression to search for literal text.",
        );
      if (!/[\p{L}\p{N}]/u.test(value))
        throw new InvalidHistoryQuery("Include a word or number in each search term.");
      const prefix = !token[2] && value.endsWith("*");
      const name = field === "title" ? "title:" : field ? field + "_text:" : "";
      phrases.push(name + '"' + (prefix ? value.slice(0, -1) : value) + '"' + (prefix ? "*" : ""));
    }
  }
  if (phrases.length) {
    clauses.push("session_fts MATCH ?");
    values.push(phrases.join(" AND "));
  }
  return { clauses, values, ranked: !!phrases.length, explicitLegacy };
}

export interface HistoryHit {
  source: string;
  project: string;
  title: string;
  at: number;
  user: string;
  assistant: string;
  model: string | null;
  sessionId: string | null;
  errors: number | null;
  failed: number | null;
  rowId: number;
  started: number | null;
}

export interface SearchOptions {
  legacy?: boolean;
  sort?: "earliest" | "recent" | "relevance";
  month?: string;
}
const started = "nullif(CAST(json_extract(c.session_json,'$.startedAt') AS INTEGER),0)";
const moment = "coalesce(" + started + ",CAST(at AS INTEGER))";
const bucket = "coalesce(strftime('%Y-%m'," + moment + "/1000,'unixepoch'),'Unknown')";
export function searchHistory(db: Database.Database, query: string, offset = 0, options: SearchOptions = {}) {
  const { clauses, values, ranked, explicitLegacy } = parseHistoryQuery(query);
  if (!explicitLegacy && options.legacy !== true) clauses.push("lower(coalesce(source_id,'')) <> 'ncode'");
  const sort =
    options.sort === "earliest" ? "earliest" : options.sort === "recent" || !ranked ? "recent" : "relevance";
  const month = options.month || "";
  if (month && !/^(?:[0-9]{4}-(?:0[1-9]|1[0-2])|Unknown)$/.test(month))
    throw new InvalidHistoryQuery("Invalid month.");
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10_000_000)
    throw new InvalidHistoryQuery("Invalid page offset.");
  // Stale cache summaries must not confer a model, error, or session identity on a newer hit.
  const ledger=!!db.prepare("SELECT 1 FROM sqlite_master WHERE name='ledger_search'").get();
  if(ledger)clauses.push("(l.file IS NOT NULL OR source_id NOT IN (SELECT DISTINCT json_extract(substr(file,8),'$[0]') FROM ledger_search))");
  // A source-only search otherwise scans every full-text document, including
  // unrelated multi-kilobyte excerpts. Keep partial source-name semantics.
  const sourceOnly=/^source:(opencode|hermes)$/i.exec(query.trim());
  if(sourceOnly && ledger && db.prepare("SELECT 1 FROM sqlite_master WHERE name='fts_meta'").get()
    && db.prepare("SELECT 1 FROM ledger_search WHERE lower(json_extract(substr(file,8),'$[0]'))=lower(?) LIMIT 1").get(sourceOnly[1])
    && !db.prepare("SELECT 1 FROM fts_meta WHERE (source_id='' OR source_id IS NULL OR fts_rowid IS NULL) AND (file LIKE 'ledger:%' OR instr(lower(source_id),lower(?))>0) LIMIT 1").get(sourceOnly[1])){
    clauses.push("session_fts.rowid IN (SELECT fts_rowid FROM fts_meta WHERE instr(lower(source_id),lower(?))>0 OR source_id IS NULL)");
    values.push(sourceOnly[1]);
  }
  const from = `FROM session_fts LEFT JOIN session_cache c
    ON c.file=session_fts.file AND c.mtime_ms=at AND json_valid(c.session_json)
    ${ledger?"LEFT JOIN ledger_search l ON l.file=session_fts.file AND l.mtime_ms=at":""}
    WHERE ${clauses.join(" AND ")} AND (title <> '' OR user_text <> '' OR assistant_text <> '')`;
  const statement=(sql:string)=>db.prepare(ledger?sql.replaceAll("json_extract(c.session_json,", "json_extract(coalesce(l.session_json,c.session_json),"):sql);
  const excerpt = (side: number) =>
    ranked
      ? `substr(snippet(session_fts,${side},'«','»',' … ',28),1,720)`
      : `substr(${side ? "assistant_text" : "user_text"},1,350)`;
  return db.transaction(() => {
    const timeline = statement(
        `SELECT ${bucket} AS month,count(*) AS n,count(${started}) AS starts ${from} GROUP BY 1 ORDER BY 1`,
      )
      .all(...values) as Array<{ month: string; n: number; starts: number }>;
    const total = timeline.reduce((n, b) => n + (!month || month === b.month ? b.n : 0), 0);
    const scope = month ? from + " AND " + bucket + "=?" : from;
    const hits = statement(
        `SELECT session_fts.rowid AS rowId,source_id AS source,project,title,at,${started} AS started,
      ${excerpt(0)} AS user, ${excerpt(1)} AS assistant,
      json_extract(c.session_json,'$.model') AS model,
      json_extract(c.session_json,'$.sessionId') AS sessionId,
      json_extract(c.session_json,'$.toolErrors') AS errors,
      json_extract(c.session_json,'$.isError') AS failed
      ${scope} ORDER BY ${sort === "relevance" ? "rank," : ""} ${moment} ${sort === "earliest" ? "ASC" : "DESC"}, session_fts.rowid DESC LIMIT 50 OFFSET ?`,
      )
      .all(...values, ...(month ? [month] : []), offset) as HistoryHit[];
    return {
      hits: hits.map((hit) => ({
        ...hit,
        project: display(hit.project),
        title: display(hit.title),
        user: display(hit.user),
        assistant: display(hit.assistant),
      })),
      total,
      offset,
      ranked,
      sort,
      month,
      timeline,
    };
  })();
}

export type HistoryResult = ReturnType<typeof searchHistory>;

export function searchReplayEvents(
  db: Database.Database,
  query: string,
  offset = 0,
  options: SearchOptions = {},
) {
  if (!query.trim() || query.length > 512 || !Number.isSafeInteger(offset) || offset < 0 || offset > 10000000)
    throw new InvalidHistoryQuery("Use a literal phrase of 1–512 characters and a valid page.");
  const text = query.trim();
  const legacy = options.legacy === true;
  const filter = legacy ? "" : "lower(source)<>'ncode'";
  const direction = options.sort === "earliest" ? "ASC" : "DESC";
  const from = `FROM replay_events e JOIN replay_sessions s USING(source,session)
    WHERE ${filter || "1"} AND e.generation=json_extract(s.body,'$.generation')
    AND (instr(lower(e.label),lower(?)) OR instr(lower(e.preview),lower(?)))`;
  return db.transaction(() => {
    const total = db
      .prepare("SELECT count(*) " + from)
      .pluck()
      .get(text, text) as number;
    const coverage = db
      .prepare(
        `SELECT count(*) AS sessions, count(CASE WHEN json_extract(body,'$.done') THEN 1 END) AS complete FROM replay_sessions ${filter ? "WHERE " + filter : ""}`,
      )
      .get() as { sessions: number; complete: number };
    const hits = db
      .prepare(
        `SELECT e.id,e.at,e.source,e.session,e.sequence,e.label,
      json_extract(s.body,'$.title') AS title,json_extract(s.body,'$.changed') AS changed,
      substr(e.preview,max(1,instr(lower(e.preview),lower(?))-100),720) AS excerpt
      ${from} ORDER BY e.at IS NULL,e.at ${direction},e.rowid ${direction} LIMIT 25 OFFSET ?`,
      )
      .all(text, text, text, offset) as Array<{
      id: string;
      at: number | null;
      source: string;
      session: string;
      sequence: number;
      label: string;
      title: string;
      changed: number;
      excerpt: string;
    }>;
    return {
      total,
      coverage,
      offset,
      query: text,
      hits: hits.map((hit) => ({
        ...hit,
        excerpt: display(hit.excerpt),
        title: display(hit.title),
        label: display(hit.label),
        href:
          "/collection/replay?" +
          new URLSearchParams({ sourceId: hit.source, sessionId: hit.session, event: hit.id }),
      })),
    };
  })();
}
