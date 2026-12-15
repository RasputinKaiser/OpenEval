"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import type {
  HistoryHit,
  HistoryResult,
  searchReplayEvents,
  SearchOptions,
} from "@/lib/collection/history-search";

const storageKey = "openeval.history.saved.v1";
const control =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-bd px-3 text-sm hover:bg-bg-elev disabled:opacity-50";
const examples = [
  'user:"fix the" assistant:test*',
  "source:codex has:error",
  "title:review",
  "project:app after:2026-01-01",
];

function date(value: number) {
  return value
    ? new Date(Number(value)).toLocaleDateString("en-US", {
        timeZone: "UTC",
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "Unknown date";
}

function Evidence({ hit }: { hit: HistoryHit }) {
  const ref =
    hit.sessionId && hit.source
      ? new URLSearchParams({ sourceId: hit.source, sessionId: hit.sessionId })
      : null;
  return (
    <article className="min-w-0 space-y-4 p-5 [overflow-wrap:anywhere]">
      <div className="text-xs text-fg-muted">
        {hit.source || "Unknown source"} · {hit.project || "Unknown project"} ·{" "}
        {hit.started ? "Session start" : "File modified"} {date(hit.started ?? hit.at)}
      </div>
      <h2 className="text-lg font-semibold leading-7">{hit.title || "Untitled session"}</h2>
      <p className="text-sm text-fg-muted">
        {hit.model || "Model unknown"} · {hit.errors ?? "Unknown"} tool errors ·{" "}
        {hit.failed == null
          ? "Session status unknown"
          : hit.failed
            ? "Session error"
            : "No session error flagged"}
      </p>
      {(["user", "assistant"] as const).map((side) => (
        <section key={side}>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-fg-muted">
            {side === "user" ? "User" : "Assistant and tool evidence"}
          </h3>
          <p className="whitespace-pre-wrap rounded-lg bg-bg-subtle p-4 text-base leading-7">
            {hit[side]?.split(/(«[^»]+»)/g).map((part, i) =>
              i % 2 ? (
                <mark key={i} className="rounded bg-accent/20 text-fg">
                  {part.slice(1, -1)}
                </mark>
              ) : (
                part
              ),
            ) || "No indexed excerpt"}
          </p>
        </section>
      ))}
      {ref ? (
        <div className="flex flex-wrap gap-2">
          <a className={control} target="_blank" rel="noreferrer" href={"/collection/session?" + ref}>
            Open transcript ↗
          </a>
          <a className={control} target="_blank" rel="noreferrer" href={"/collection/replay?" + ref}>
            Replay session ↗
          </a>
        </div>
      ) : (
        <p className="text-sm text-fg-muted">
          No matching cached session ID. Only indexed excerpts are available here.
        </p>
      )}
      <p className="text-xs text-fg-muted">
        Excerpts can outlive their source files. Replay and transcript access depend on the original
        recording.
      </p>
    </article>
  );
}

export default function SearchPage() {
  const [sort, setSort] = useState<NonNullable<SearchOptions["sort"]>>("recent");
  const [legacy, setLegacy] = useState(false);
  const [project, setProject] = useState("");
  const [query, setQuery] = useState("");
  const [saved, setSaved] = useState<string[]>([]);
  const [storageError, setStorageError] = useState(false);
  const [result, setResult] = useState<(HistoryResult & { query: string }) | null>(null);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [coverage, setCoverage] = useState("Coverage unchecked");
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    try {
      const entries: unknown = JSON.parse(localStorage.getItem(storageKey) || "[]");
      if (Array.isArray(entries)) setSaved(entries.filter((s) => typeof s === "string" && s.length <= 512));
    } catch {
      setStorageError(true);
    }
    const restore=()=>{
      request.current?.abort();
      setQuery(new URLSearchParams(location.hash.slice(1)).get("q")??"");
      setProject("");setResult(null);setBusy(false);
    };
    restore();window.addEventListener("hashchange",restore);
    return () => {request.current?.abort();window.removeEventListener("hashchange",restore);};
  }, []);

  function persist(next: string[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setSaved(next);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }

  async function run(text: string, offset = 0, month = "", order = sort) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    // Keep the project editable when paging and sorting. Saved searches restore
    // their complete expression in the query field.
    if (text !== terms) {
      setProject("");
      setQuery(text);
    }
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: text, offset, legacy, sort: order, month }),
        signal: controller.signal,
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Search failed.");
      if (!controller.signal.aborted) {
        setSelected(0);
        setResult({ ...data, query: text });
        const q=text===terms?query.trim():text;
        history.replaceState(null,"",location.pathname+location.search+(q?"#"+new URLSearchParams({q}):""));
        window.dispatchEvent(new Event("oe:workspace"));
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Search failed.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function checkCoverage() {
    setCoverage("Checking…");
    try {
      const response = await fetch("/api/collection/search?limit=1", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const { index,ledgerSessions } = await response.json();
      setCoverage(
        index.indexedFiles.toLocaleString() +
          " of " +
          index.totalFiles.toLocaleString() +
          " files indexed · "+(ledgerSessions??0).toLocaleString()+" SQLite sessions",
      );
    } catch {
      setCoverage("Coverage unavailable");
    }
  }

  const hits = result?.hits ?? [];
  const known = hits.filter((h) => h.failed != null && h.errors != null);
  const terms = [query.trim(), project.trim() ? 'project:"' + project.trim() + '"' : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="mx-auto max-w-screen-2xl p-4 sm:p-6">
      <PageHeader
        icon={Search}
        title="Search history"
        subtitle="Trace a topic across sessions. Choose a month, then open a transcript or replay in a new tab without losing your place."
        actions={
          <><a href="/atlas#explore" className={control}>Search by meaning</a>
          <a href="/collection" className={control}>
            Manage index
          </a></>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          Order
          <select
            className={control + " bg-bg"}
            value={sort}
            onChange={(e) => {
              const order = e.target.value as typeof sort;
              setSort(order);
              if (result)
                void run(terms || result.query, 0, terms === result.query ? result.month : "", order);
            }}
          >
            <option value="recent">Most recent</option>
            <option value="earliest">Earliest first</option>
            <option value="relevance">Relevance</option>
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            className="size-4"
            checked={legacy}
            onChange={(e) => {
              request.current?.abort();
              setBusy(false);
              setResult(null);
              setLegacy(e.target.checked);
            }}
          />{" "}
          Include legacy nCode
        </label>
      </div>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(terms);
        }}
      >
        <input
          aria-label="Search history"
          autoComplete="off"
          spellCheck={false}
          maxLength={512}
          className="min-h-11 min-w-0 flex-[1_1_20rem] rounded-lg border border-bd bg-bg-subtle px-3 text-base"
          placeholder='Topic, phrase or filter, e.g. "cache invalidation"'
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <input
          className="min-h-11 min-w-0 flex-[1_1_10rem] rounded-lg border border-bd bg-bg-subtle px-3"
          aria-label="Project name"
          placeholder="Project (optional)"
          autoComplete="off"
          maxLength={150}
          value={project}
          onChange={(e) => setProject(e.target.value.replaceAll('"', ""))}
        />
        <button className={control + " bg-accent/10 text-accent-soft"} disabled={!terms}>
          Search
        </button>
        <button
          type="button"
          className={control}
          disabled={!terms || terms.length > 512 || saved.includes(terms)}
          onClick={() => persist([terms, ...saved])}
        >
          Save locally
        </button>
        <button
          type="button"
          className={control}
          onClick={() => {
            request.current?.abort();
            setBusy(false);
            setProject("");
            setQuery("");
            setError("");
            setResult(null);
          }}
        >
          Clear
        </button>
      </form>
      <div className="my-3 flex flex-wrap items-center gap-x-4 text-xs text-fg-muted">
        <span aria-live="polite">{coverage}</span>
        <button
          className="min-h-11 text-accent-soft"
          disabled={coverage === "Checking…"}
          onClick={checkCoverage}
        >
          Check coverage across all sources
        </button>
        <span>
          Long transcripts use head and tail excerpts. Only saved queries persist in this browser’s local
          storage.
        </span>
      </div>
      <EventSearch key={String(legacy) + sort} legacy={legacy} sort={sort} />
      <details className="mb-4 rounded-lg border border-bd px-4 text-sm">
        <summary className="cursor-pointer py-3 font-medium">Query guide</summary>
        <div className="space-y-2 pb-4 leading-6 text-fg-muted">
          <p>Use <code>source:hermes</code> or <code>source:opencode</code> for SQLite sessions. Refresh excerpts with <code>npm run mine:ledgers</code> after changing session visibility.</p>
          <p>
            All terms must match. Use straight quotes for phrases and a trailing * for prefixes. Scope text
            with user:, assistant: (includes tools), or title:.
          </p>
          <p>
            source:, project: and model: match part of a name. Use source:ncode to search only legacy nCode.
            has:error includes session and tool errors. Model and error filters require a cached summary with
            matching index timestamps.
          </p>
          <p>
            Filter by file modification or SQLite last activity date in UTC with after:YYYY-MM-DD (inclusive) and before:YYYY-MM-DD
            (exclusive).
          </p>
        </div>
      </details>
      {storageError && (
        <p role="alert">Browser storage unavailable. Saved searches could not be read or updated.</p>
      )}
      {saved.length > 0 && (
        <section className="mb-4 flex flex-wrap items-center gap-2">
          <h2 className="text-sm">Saved</h2>
          {saved.map((s) => (
            <div className="flex min-w-0 max-w-full rounded-lg border border-bd text-sm" key={s}>
              <button className="min-h-11 truncate px-3 text-accent-soft" onClick={() => run(s)}>
                {s}
              </button>
              <button
                className="min-h-11 min-w-11"
                aria-label={"Remove saved query " + s}
                onClick={() => persist(saved.filter((q) => q !== s))}
              >
                ×
              </button>
            </div>
          ))}
        </section>
      )}
      {busy && <p role="status">Searching local index…</p>}
      {error && (
        <p role="alert" className="text-err">
          {error}
        </p>
      )}
      {!busy && !result && !error && (
        <section className="rounded-xl border border-bd bg-bg-subtle p-5">
          <h2 className="mb-3 font-medium">Try a search</h2>
          <div className="flex flex-wrap gap-2">
            {examples.map((s) => (
              <button className={control + " max-w-full font-mono [overflow-wrap:anywhere]"} key={s} onClick={() => run(s)}>
                {s}
              </button>
            ))}
          </div>
        </section>
      )}
      {result && (
        <>
          {result.timeline.length > 0 && (
            <section className="mb-5 rounded-xl border border-bd bg-bg-subtle p-4">
              <h2 className="font-semibold">Matching sessions by month</h2>
              <p className="my-2 text-sm leading-6 text-fg-muted">
                UTC · Session start from the cached summary where available.{" "}
                {result.timeline.reduce((n, b) => n + b.n - b.starts, 0)} matches use last activity or file modification time.
                Some parsers also estimate starts from file dates.
              </p>
              <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
                <button
                  className={control + " shrink-0"}
                  aria-pressed={!result.month}
                  onClick={() => run(result.query)}
                >
                  All months ({result.timeline.reduce((n, b) => n + b.n, 0)})
                </button>
                {result.timeline.map((b) => (
                  <button
                    key={b.month}
                    className={
                      "min-w-24 rounded-lg border p-2 text-left text-sm tabular-nums " +
                      (result.month === b.month ? "border-accent bg-accent/10" : "border-bd hover:bg-bg-elev")
                    }
                    aria-pressed={result.month === b.month}
                    onClick={() => run(result.query, 0, b.month)}
                  >
                    {b.month}
                    <span className="my-2 block h-1.5 rounded bg-bd" aria-hidden="true">
                      <span
                        className="block h-full rounded bg-accent-soft"
                        style={{ width: (100 * b.n) / Math.max(...result.timeline.map((x) => x.n)) + "%" }}
                      />
                    </span>
                    <strong>{b.n}</strong>
                  </button>
                ))}
              </div>
            </section>
          )}
          <p role="status" className="mb-3 break-words font-medium">
            {result.total.toLocaleString()} search results for “{result.query}”{" "}
            {result.month && " · " + result.month}
          </p>
          {!hits.length ? (
            <p className="text-fg-muted">
              Try fewer filters or check index coverage. An empty page does not rule out evidence in unindexed
              text.
            </p>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-3 text-sm text-fg-muted">
                <span>
                  Page {result.offset + 1}–{result.offset + hits.length} ·{" "}
                  {result.sort === "earliest"
                    ? "Earliest first"
                    : result.sort === "recent"
                      ? "Most recent"
                      : "Relevance"}
                </span>
                <span>{new Set(hits.map((h) => h.source).filter(Boolean)).size} known sources</span>
                <span>{new Set(hits.map((h) => h.project).filter(Boolean)).size} known projects</span>
                <span>
                  {known.filter((h) => h.failed || h.errors).length} sessions with errors among {known.length}{" "}
                  with status
                </span>
                <button
                  className={control}
                  disabled={!result.offset}
                  onClick={() => run(result.query, result.offset - 50, result.month)}
                >
                  Previous
                </button>
                <button
                  className={control}
                  disabled={result.offset + hits.length >= result.total}
                  onClick={() => run(result.query, result.offset + 50, result.month)}
                >
                  Next
                </button>
              </div>
              <div className="grid overflow-hidden rounded-xl border border-bd lg:grid-cols-[40%_60%]">
                <div className="max-h-[36vh] overflow-y-auto border-b border-bd lg:max-h-[70vh] lg:border-b-0 lg:border-r">
                  {hits.map((h, i) => (
                    <button
                      key={h.rowId}
                      aria-pressed={selected === i}
                      onClick={() => setSelected(i)}
                      className={
                        "block w-full border-b border-bd p-4 text-left hover:bg-bg-elev " +
                        (selected === i ? "bg-accent/10 shadow-[inset_3px_0_var(--color-accent)]" : "")
                      }
                    >
                      <span className="block truncate text-xs text-fg-muted">
                        {date(h.started ?? h.at)}
                        {!h.started ? " (modified)" : ""} · {h.source || "Unknown"} · {h.project || "Unknown"}
                      </span>
                      <span className="mt-1 line-clamp-2 break-words text-base font-medium leading-6">
                        {h.title || "Untitled session"}
                      </span>
                    </button>
                  ))}
                </div>
                <Evidence hit={hits[selected]} />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function EventSearch({ legacy, sort }: { legacy: boolean; sort: SearchOptions["sort"] }) {
  const [text, setText] = useState("");
  const [page, setPage] = useState<ReturnType<typeof searchReplayEvents> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function find(query: string, offset = 0) {
    setBusy(true);
    setError("");
    setPage(null);
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "events", query, offset, legacy, sort }),
        cache: "no-store",
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setPage(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Replay search failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="mb-4 rounded-lg border border-bd px-4 text-sm">
      <summary className="cursor-pointer py-3 font-medium">Deep search · Replay events</summary>
      <p className="text-fg-muted">
        Search a literal phrase in event labels and previews, including the middle of long sessions. Only
        events already indexed in Replay are covered. Previews can be truncated.{" "}
        {sort === "earliest" ? "Earliest" : "Most recent"} events first.
      </p>
      <form
        className="my-3 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void find(text);
        }}
      >
        <input
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-bd bg-bg-subtle px-3"
          aria-label="Literal event phrase"
          placeholder="Literal event phrase"
          autoComplete="off"
          maxLength={512}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className={control} disabled={!text.trim() || busy}>
          {busy ? "Searching…" : "Find events"}
        </button>
        <button
          type="button"
          className={control}
          disabled={busy}
          onClick={() => {
            setText("");
            setPage(null);
            setError("");
          }}
        >
          Clear events
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {page && (
        <>
          <div role="status" className="flex flex-wrap items-center gap-3 pb-3 [overflow-wrap:anywhere]">
            <span>
              {page.total} events matching “{page.query}” · {page.coverage.complete} of{" "}
              {page.coverage.sessions} replay sessions fully indexed
            </span>
            <button
              className={control}
              disabled={!page.offset}
              onClick={() => find(page.query, page.offset - 25)}
            >
              Previous events
            </button>
            <span>Page {page.offset / 25 + 1}</span>
            <button
              className={control}
              disabled={page.offset + 25 >= page.total}
              onClick={() => find(page.query, page.offset + 25)}
            >
              Next events
            </button>
          </div>
          <div className="max-h-[55vh] overflow-auto">
            {page.hits.map((hit) => (
              <a
                key={hit.id}
                target="_blank"
                rel="noreferrer"
                href={hit.href}
                className="block border-t border-bd py-3 hover:bg-bg-subtle [overflow-wrap:anywhere]"
              >
                <span className="text-accent-soft">
                  {hit.at ? date(hit.at) : "Unknown date"} · {hit.source} · {hit.title || hit.session} · Event{" "}
                  {hit.sequence + 1} · {hit.label} ↗
                </span>
                {hit.changed ? <strong> · Source changed</strong> : null}
                <p className="mt-1 whitespace-pre-wrap text-fg-muted">{hit.excerpt}</p>
              </a>
            ))}
          </div>
        </>
      )}
    </details>
  );
}
