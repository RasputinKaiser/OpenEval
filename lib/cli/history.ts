import { parseArgs } from "node:util";
import { redactDisplay } from "../redaction";
import { retainedLocation, retainedPageSize } from "../transcript-location";

const schema = "openeval.history.v1";
const commands = {
  projects: "[--query project-name] [--limit 1..40] [--page n]",
  project: "--id project-id [--limit 1..40] [--page n] [--text]",
  saved:
    "Read the last saved Collection and Museum counts without scanning. Missing views return null.",
  summary: "Return snapshot generation, population, coverage and inventory.",
  sessions:
    "[--query text] [--generation id --offset n] [--limit 1..40] [--text]",
  search:
    "--query phrase [--corpus combined|archive|live|tail] [--source id] [--literal] [--page n] [--text]",
  inspect: "--ref reference-from-results [--text] [--page n]",
};
const allowed: Record<string, string[]> = {
  projects: ["query", "limit", "page"],
  project: ["id", "limit", "page", "text"],
  saved: [],
  summary: [],
  sessions: ["query", "limit", "generation", "offset", "text"],
  search: ["query", "source", "corpus", "literal", "page", "text"],
  inspect: ["ref", "page", "text"],
};
class Failure extends Error {
  constructor(
    public code: string,
    message: string,
    public retryable = false,
  ) {
    super(message);
  }
}
function invalid(message: string): never {
  throw new Failure("invalid_arguments", message);
}
function integer(
  value: string | undefined,
  fallback: number,
  max = Number.MAX_SAFE_INTEGER,
  min = 1,
) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max)
    invalid("Numeric argument outside the permitted range.");
  return n;
}
const excerpt = (value: string) =>
  redactDisplay(value, { secrets: true }).slice(0, 1200);
function preview(value: string) {
  const full = redactDisplay(value, { secrets: true });
  return { excerpt: full.slice(0, 1200), truncated: full.length > 1200 };
}
async function run() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    strict: true,
    options: {
      help: { type: "boolean" },
      text: { type: "boolean" },
      literal: { type: "boolean" },
      query: { type: "string" },
      port: { type: "string" },
      source: { type: "string" },
      page: { type: "string" },
      corpus: { type: "string" },
      limit: { type: "string" },
      offset: { type: "string" },
      generation: { type: "string" },
      ref: { type: "string" },
      id: { type: "string" },
    },
  });
  const [command] = positionals;
  if (v.help || !command || command === "help")
    return {
      commands,
      global: "--port 1..65535 (default 3000)",
      privacy:
        "Local server only. --text includes private excerpts. References identify local records.",
      projectPaging:
        "Project lists and chapters are unpinned. Use inspect on a chapter ref for its original evidence.",
      paging:
        "Page numbers start at 1. Reuse generation and nextOffset for sessions. Search pagination covers exact matches only.",
      exitCodes: { success: 0, error: 1, invalidArguments: 2 },
    };
  if (
    positionals.length !== 1 ||
    !Object.hasOwn(allowed, command) ||
    Object.keys(v).some((k) => k !== "port" && !allowed[command].includes(k))
  )
    invalid("Unknown command or option. Use help.");
  const origin = "http://127.0.0.1:" + integer(v.port, 3000, 65535);
  async function api(path: string, body?: object) {
    let r: Response;
    try {
      r = await fetch(origin + "/api/" + path, {
        redirect: "error",
        signal: AbortSignal.timeout(45000),
        ...(body
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {}),
      });
    } catch (reason) {
      if (reason instanceof Error && reason.name === "TimeoutError")
        throw new Failure(
          "timeout",
          "Local history took longer than 45 seconds.",
          true,
        );
      throw new Failure(
        "server_unavailable",
        "Check the local OpenEval server and port.",
        true,
      );
    }
    if (r.status === 202)
      throw new Failure(
        "snapshot_warming",
        "History is still loading. Retry shortly.",
        true,
      );
    if (!r.ok) {
      if (r.status === 404 && command === "saved")
        throw new Failure(
          "unsupported_server",
          "This server does not provide saved views. Check the OpenEval version and port.",
        );
      if (r.status === 409 && command === "sessions")
        throw new Failure(
          "snapshot_expired",
          "Restart with offset zero and no generation.",
        );
      if (r.status === 404 || r.status === 409)
        throw new Failure(
          "evidence_unavailable",
          "Reference unavailable or changed. Refresh the search.",
        );
      if (r.status === 400) invalid("The server rejected these filters.");
      throw new Failure(
        "read_failed",
        "Local history request returned HTTP " + r.status,
        r.status >= 500,
      );
    }
    return r.json();
  }
  if (command === "saved") {
    const data = await api("history/landing");
    if (data?.schema !== "openeval.landing.v1")
      throw new Failure(
        "unexpected_response",
        "Expected an OpenEval landing summary.",
      );
    return {
      command,
      savedOnly: true,
      collection: data.collection,
      museum: data.museum,
    };
  }
  const page = integer(v.page, 1, 50000);
  const query = v.query?.trim() ?? "";
  if (command === "projects" || command === "project") {
    const limit = integer(v.limit, 12, 40);
    if (query.length > 128) invalid("Project query exceeds 128 characters.");
    if (command === "project" && !/^[a-f0-9]{20}$/.test(v.id ?? ""))
      invalid("Use --id with a project ID returned by projects.");
    const overview = await api("atlas", {
      view: "history",
      overviewOnly: true,
    });
    type Project = {
      id: string;
      name: string;
      first: number;
      last: number;
      n: number;
      sources: string[];
      days: { at: number; href: string; source: string; n: number }[];
    };
    const all: Project[] = overview.tree?.timeline?.projects;
    if (!Array.isArray(all))
      throw new Failure("unexpected_response", "Missing project history.");
    const rows = all.filter(
      (x) =>
        /^[a-f0-9]{20}$/.test(x.id) &&
        redactDisplay(x.name, { secrets: true })
          .toLowerCase()
          .includes(query.toLowerCase()),
    );
    const depth = overview.tree.depth;
    const partial =
      !depth ||
      !!(
        depth.failed ||
        depth.capped ||
        depth.short ||
        depth.covered !== depth.sessions
      );
    const describe = (x: Project) => ({
      id: x.id,
      name: redactDisplay(x.name, { secrets: true }),
      first: x.first,
      last: x.last,
      prompts: x.n,
      sources: x.sources,
      history: "/studio#history?group=" + x.id,
      files: "/research#files?group=" + x.id,
      biography: "/atlas#biography/" + x.id,
    });
    const offset = (page - 1) * limit;
    if (command === "projects")
      return {
        command,
        partial,
        total: rows.length,
        page,
        nextPage: offset + limit < rows.length ? page + 1 : null,
        projects: rows.slice(offset, offset + limit).map(describe),
      };
    const item = rows.find((x) => x.id === v.id);
    if (!item)
      throw new Failure(
        "project_unavailable",
        "Refresh the project list. This project is not in the current overview.",
      );
    const response = await api("atlas", { view: "biography", group: item.id });
    const book = response.tree?.book;
    type Chapter = {
      month: string;
      n: number;
      sources: string[];
      anchor: { at: number; source: string; href: string; text: string };
      narrative: string;
    };
    const chapters: Chapter[] = book?.chapters;
    if (!Array.isArray(chapters))
      throw new Failure("unexpected_response", "Project chapters unavailable.");
    return {
      command,
      project: describe(item),
      partial,
      pinned: false,
      page,
      paginationScope: "chapters",
      total: chapters.length,
      nextPage: offset + limit < chapters.length ? page + 1 : null,
      chapters: chapters
        .slice(offset, offset + limit)
        .map(({ month, n, sources, anchor, narrative }) => ({
          month,
          prompts: n,
          sources,
          at: anchor.at,
          source: anchor.source,
          ref: anchor.href,
          ...(v.text
            ? { summary: excerpt(narrative), ...preview(anchor.text) }
            : {}),
        })),
    };
  }
  if (command === "summary" || command === "sessions") {
    const limit = integer(v.limit, 12, 40),
      offset = integer(v.offset, 0, Number.MAX_SAFE_INTEGER, 0);
    if (offset && !v.generation)
      invalid("Pass the generation from the first page.");
    if (query.length > 256) invalid("Metadata search exceeds 256 characters.");
    const pin = integer(v.generation, 0);
    const scope = await api(
      "collection/analysis?view=landscape" + (pin ? "&generation=" + pin : ""),
    );
    const { generation, population, inventory, partial } = scope;
    if (
      !Number.isSafeInteger(generation) ||
      generation <= 0 ||
      typeof partial !== "boolean"
    )
      throw new Failure("unexpected_response", "Missing snapshot metadata.");
    if (command === "summary")
      return { command, generation, population, inventory, partial };
    const result = await api(
      "collection/evidence/sessions?" +
        new URLSearchParams({
          q: query,
          generation: String(generation),
          offset: String(offset),
          limit: String(limit),
        }),
    );
    if (generation !== result.generation)
      throw new Failure("snapshot_changed", "Retry with a fresh snapshot.");
    return {
      command,
      generation,
      partial,
      totalMatched: result.totalMatched,
      offset,
      nextOffset: result.nextOffset,
      sessions: result.sessions.map(
        (s: {
          sessionId: string;
          sourceId: string;
          model: string;
          title: string;
          startedAt: number;
          archived: boolean;
          isSubagent: boolean;
        }) => {
          const {
            sourceId,
            sessionId,
            model,
            startedAt,
            archived,
            isSubagent,
          } = s;
          return {
            sourceId,
            sessionId,
            model,
            startedAt,
            archived,
            isSubagent,
            ref:
              "/collection/session?" +
              new URLSearchParams({ sourceId, sessionId }),
            ...(v.text ? { title: excerpt(s.title) } : {}),
          };
        },
      ),
    };
  }
  if (command === "search") {
    if (query.length < 2 || query.length > 160)
      invalid("Use a phrase of 2–160 characters.");
    const corpus = v.corpus ?? "combined";
    if (!["combined", "live", "archive", "tail"].includes(corpus))
      invalid("Unknown corpus.");
    const { passages: p } = await api("atlas", {
      view: "passages",
      corpus,
      feature: query,
      deep: true,
      semantic: !v.literal,
      source: v.source,
      page,
    });
    if (!p?.stats || !Array.isArray(p.exact))
      throw new Failure("unexpected_response", "Missing search evidence.");
    const project = (row: {
      href: string;
      source: string;
      at: number;
      role: string;
      offset?: number;
      similarity?: number;
      text: string;
    }) => ({
      ref: row.href,
      source: row.source,
      at: row.at,
      role: row.role,
      matchOffset: row.offset,
      similarity: row.similarity,
      ...(v.text ? preview(row.text) : {}),
    });
    const { covered, sessions, failed, capped, short, spans } = p.stats;
    const degraded = !v.literal && (!spans || p.stats.sentenceUnavailable);
    return {
      command,
      corpus,
      mode: v.literal ? "literal" : degraded ? "literal_fallback" : "semantic",
      page,
      exactCount: p.total,
      nextPage: p.page === page && page * 24 < p.total ? page + 1 : null,
      coverage: {
        covered,
        sessions,
        failed,
        capped,
        abbreviated: short,
        spans,
        growing: p.growing,
      },
      partial: Boolean(
        !sessions ||
        failed ||
        capped ||
        short ||
        covered !== sessions ||
        degraded ||
        p.growing?.failed ||
        p.growing?.covered !== p.growing?.logs,
      ),
      exact: p.page === page ? p.exact.map(project) : [],
      related: page === 1 ? p.related.map(project) : [],
    };
  }
  if (!v.ref?.startsWith("/") || v.ref.length > 16000)
    invalid("Use the local ref returned by search or sessions.");
  const url = new URL(v.ref, origin);
  if (url.origin !== origin) invalid("Expected a local reference.");
  const ref = v.ref;
  if (url.pathname === "/passages/read") {
    const parsed = retainedLocation.safeParse(
      Object.fromEntries(new URLSearchParams(url.hash.slice(1))),
    );
    if (!parsed.success) invalid("Invalid retained turn reference.");
    const loc = parsed.data;
    const offset = v.page ? (page - 1) * retainedPageSize : loc.offset;
    const result = await api("atlas/retained", { ...loc, offset });
    if (result.turn !== loc.turn)
      throw new Failure("turn_mismatch", "Requested turn unavailable.");
    if (v.page && result.start !== offset) invalid("Turn page unavailable.");
    return {
      command,
      ref,
      kind: "retained",
      turn: result.turn,
      source: result.source,
      role: result.role,
      at: result.at,
      start: result.start,
      length: result.length,
      nextPage:
        result.start + retainedPageSize < result.length
          ? Math.floor(result.start / retainedPageSize) + 2
          : null,
      ...(v.text ? { text: result.text } : {}),
    };
  }
  if (url.pathname !== "/collection/session") invalid("Unknown reference.");
  const q = url.searchParams,
    sourceId = q.get("sourceId"),
    sessionId = q.get("sessionId");
  if (!sourceId || !sessionId) invalid("Missing session identity.");
  const revision = q.get("revision") ?? q.get("hermesRevision");
  if (!revision) {
    if (
      v.page ||
      [...q.keys()].some((k) => !["sourceId", "sessionId"].includes(k))
    )
      invalid("Expected an exact revision for a turn reference.");
    const window = await api(
      "collection/transcript?" + new URLSearchParams({ sourceId, sessionId }),
    );
    return {
      command,
      ref,
      kind: "current_session_preview",
      pinned: false,
      hasMore: window.hasMore || window.turns.length > 12,
      turns: window.turns
        .slice(0, 12)
        .map((t: { role: string; at: number; preview: string }) => ({
          role: t.role,
          at: t.at,
          ...(v.text ? preview(t.preview ?? "") : {}),
        })),
    };
  }
  const turn = integer(q.get("seek") ?? q.get("turn") ?? "", 0, 10000000);
  const result = await api("atlas/passage", {
    source: sourceId,
    session: sessionId,
    revision,
    turn,
    page: page - 1,
  });
  if (page > result.pages) invalid("Turn page unavailable.");
  return {
    command,
    kind: "indexed_turn",
    ref,
    turn,
    page,
    pages: result.pages,
    nextPage: page < result.pages ? page + 1 : null,
    ...(v.text ? { text: result.text } : {}),
  };
}
run()
  .then((data) => console.log(JSON.stringify({ schema, ok: true, ...data })))
  .catch((reason) => {
    const error =
      reason instanceof Failure
        ? reason
        : new Failure(
            reason instanceof TypeError
              ? "invalid_arguments"
              : "unexpected_response",
            "Check the arguments and local server response.",
          );
    console.log(
      JSON.stringify({
        schema,
        ok: false,
        error: {
          code: error.code,
          message: error.message,
          retryable: error.retryable,
        },
      }),
    );
    process.exitCode = error.code === "invalid_arguments" ? 2 : 1;
  });
