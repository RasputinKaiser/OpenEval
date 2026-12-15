"use client";
import { createContext, Fragment, useContext, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  ArrowUpRight,
  Bookmark,
  BookOpen,
  NotebookPen,
  GitPullRequest,
  Search,
  X,
} from "lucide-react";
import { positionUrl } from "./transcript-reader";
import {
  literalPattern,
  searchTerms,
  type RecordedResult as Result,
} from "@/lib/live/reader-text";

export function HighlightText({
  text,
  query,
}: {
  text: string;
  query: string | RegExp;
}) {
  if (!query) return <>{text}</>;
  const output: React.ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(typeof query === "string" ? literalPattern(query) : query)) {
    const start = match.index!;
    output.push(
      <Fragment key={start}>
        {text.slice(at, start)}
        <mark>{match[0]}</mark>
      </Fragment>,
    );
    at = start + match[0].length;
    if (output.length >= 100) break;
  }
  return (
    <>
      {output}
      {text.slice(at)}
    </>
  );
}
const modes = {
  all: {
    label: "Full transcript",
    icon: BookOpen,
    help: "Messages, tool activity and saved notes in source order.",
  },
  notes: {
    label: "Notes & scratchpads",
    icon: NotebookPen,
    help: "Recorded notes, plans, commentary and readable reasoning.",
  },
  changes: {
    label: "Decisions & changes",
    icon: GitPullRequest,
    help: "Suggested by wording in this session. Open the original turn to check what happened.",
  },
};
type Mode = keyof typeof modes;
type Place = { cursor: string; turn: number; mode: Mode; top: number };
type Request = {
  mode: Mode;
  q: string;
  cursor?: string;
  target?: number;
  page?: number;
  restore?: Place;
  back?: boolean;
};
const choices = Object.keys(modes) as Mode[];
const sizes = ["Small", "Standard", "Large"];
const shelf = "oe.reader.place.v1";
function loadPlace(id: string) {
  try {
    const all = JSON.parse(localStorage.getItem(shelf) ?? "[]");
    const p = all.find((v: any) => v?.id === id);
    if (
      p &&
      typeof p.cursor === "string" &&
      p.cursor.length < 64000 &&
      choices.includes(p.mode) &&
      Number.isSafeInteger(p.turn) &&
      Number.isFinite(p.top)
    )
      return p as Place;
  } catch {}
}
type OpenText = { open: (mode: "all" | "notes", phrase: string) => void };
const TextReader = createContext<RefObject<OpenText> | null>(null);

// Both entry points open the same reader, with one scan and one saved place.
export function TranscriptTools({ children }: { children: ReactNode }) {
  const reader = useRef<OpenText>(null);
  return <TextReader.Provider value={reader}>{children}</TextReader.Provider>;
}

export function RecordedSearchLinks({ query }: { query: string }) {
  const reader = useContext(TextReader);
  if (!reader) return null;
  if (query.length > 256) return <span>Shorten the query to 256 characters to search recorded text.</span>;
  return <span className="recorded-search-links">
    <button type="button" aria-haspopup="dialog" onClick={() => reader.current?.open("all", query)}>
      <BookOpen size={14} aria-hidden />{query ? "Search full text" : "Read full text"}
    </button>
    <button type="button" aria-haspopup="dialog" onClick={() => reader.current?.open("notes", query)}>
      <NotebookPen size={14} aria-hidden />{query ? "Search notes" : "Read notes"}
    </button>
  </span>;
}

export function TranscriptSearch({
  sourceId,
  sessionId,
  show,
  count,
}: {
  sourceId: string;
  sessionId: string;
  show: (s: unknown) => string;
  count: number;
}) {
  const [options, settings] = useState(false);
  const [jump, choose] = useState("");
  const [mode, setMode] = useState<Mode>("all");
  const [draft, setDraft] = useState(""),
    [query, setQuery] = useState("");
  const [result, setResult] = useState<Result>();
  const [expanded, open] = useState<{
    index: number;
    page: number;
    text: string;
  }>();
  const [busy, setBusy] = useState(false),
    [error, fail] = useState("");
  const [size, resize] = useState(1),
    [tools, toggle] = useState(true);
  const [saved, save] = useState<Place>(),
    [notice, notify] = useState("");
  const [trail, setTrail] = useState<Place[]>([]);
  const id = useRef("");
  const retry = useRef<Request>();
  const controller = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  // At the end of a window the target cannot always align to the top.
  const landed = useRef<HTMLElement>();

  useEffect(() => {
    let active = true;
    try {
      const n = Number(localStorage.getItem("oe.reader.text") ?? 1);
      if (Number.isInteger(n) && sizes[n]) resize(n);
      void crypto.subtle
        .digest(
          "SHA-256",
          new TextEncoder().encode(JSON.stringify([sourceId, sessionId])),
        )
        .then((bytes) => {
          if (!active) return;
          id.current = Array.from(new Uint8Array(bytes)).join("-");
          save(loadPlace(id.current));
        })
        .catch(() => {});
    } catch {}
    return () => {
      active = false;
      controller.current?.abort();
    };
  }, [sourceId, sessionId]);
  function stop() {
    controller.current?.abort();
    setBusy(false);
  }
  function place(): Place | undefined {
    if (!result || !scroll.current) return;
    const el = scroll.current;
    const bounds = el.getBoundingClientRect();
    const pinned = landed.current;
    const rect = pinned?.getBoundingClientRect();
    // Browser anchoring changes scrollTop when deferred text is laid out.
    // Preserve an explicit jump while its heading is still in the viewport.
    const current =
      pinned &&
      rect &&
      el.contains(pinned) &&
      rect.top >= bounds.top - 2 &&
      rect.top < bounds.bottom
        ? pinned
        : [...el.querySelectorAll<HTMLElement>("article")].find(
            (a) => a.getBoundingClientRect().bottom > bounds.top + 1,
          );
    return {
      mode,
      cursor: result.windowCursor,
      turn: Number(current?.dataset.turn ?? result.offset + 1),
      top: el.scrollTop,
    };
  }
  function mark() {
    const p = place();
    if (!p) return;
    try {
      if (!id.current || p.cursor.length >= 64000) throw Error();
      const prior = JSON.parse(localStorage.getItem(shelf) ?? "[]");
      localStorage.setItem(
        shelf,
        JSON.stringify(
          [
            { ...p, id: id.current },
            ...prior.filter((x: any) => x?.id !== id.current),
          ].slice(0, 12),
        ),
      );
      save(p);
      notify("Saved turn " + p.turn + " on this device");
    } catch {
      notify("Couldn’t save this position in browser storage.");
    }
  }
  function focusTurn(turn?: number, top?: number) {
    requestAnimationFrame(() => {
      const el = scroll.current;
      if (!el || !dialog.current?.open) return;
      const article = turn
        ? el.querySelector<HTMLElement>('[data-turn="' + turn + '"]')
        : null;
      if (article) {
        landed.current = article;
        article.focus({ preventScroll: true });
        article.scrollIntoView({ block: "start", behavior: "instant" });
        requestAnimationFrame(() => {
          if (article === document.activeElement && turn) {
            article.scrollIntoView({ block: "start", behavior: "instant" });
          }
        });
      } else {
        landed.current = undefined;
        el.scrollTop = top ?? 0;
        el.focus({ preventScroll: true });
      }
    });
  }
  async function read(req: Request) {
    const { mode: next, q, target, page = 0, restore, back } = req;
    let cursor = req.cursor;
    const last =
      req.cursor && !req.restore && target == null ? place() : undefined;
    if (target == null) {
      choose("");
      settings(false);
    }
    stop();
    fail("");
    notify("");
    retry.current = req;
    const ctrl = (controller.current = new AbortController());
    setBusy(true);
    setMode(next);
    setQuery(q);
    if (target == null) {
      open(undefined);
      if (!cursor) {
        setResult(undefined);
        setTrail([]);
      }
    }
    try {
      let missing = 0,
        limited = 0,
        cut = false;
      for (let n = 0; n < 20; n++) {
        const r = await fetch("/api/collection/transcript", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceId,
            sessionId,
            notes: next === "notes",
            changes: next === "changes",
            query: q,
            cursor,
            target,
            page,
          }),
          signal: ctrl.signal,
          cache: "no-store",
        });
        if (ctrl.signal.aborted) return;
        if (!r.ok) {
          if (r.status === 409) {
            retry.current = { mode: next, q };
            throw Error("The source changed. Restart to read the new version.");
          }
          if (r.status === 410)
            throw Error("Only the archived summary remains for this session.");
          throw Error("Couldn’t read this part of the session.");
        }
        const data: Result = await r.json();
        if (ctrl.signal.aborted) return;
        if (data.continued) notify("Session grew. Earlier records verified.");
        if (target != null) {
          if (data.detail == null) throw Error("This page is unavailable.");
          open({ index: target, page, text: data.detail });
          focusTurn(target + 1);
          return;
        }
        missing += data.unavailable;
        limited += data.limited;
        cut ||= data.truncated;
        if (
          req.cursor && req.cursor === result?.follow &&
          !data.continued &&
          data.complete &&
          !data.rows.length
        ) {
          notify("No new turns yet.");
          return;
        }
        if (data.rows.length || !data.nextCursor || n === 19 || restore) {
          if (back) setTrail((t) => t.slice(0, -1));
          else if (req.cursor && last && !restore)
            setTrail((t) => [...t, last].slice(-12));
          notify((v) => (v.startsWith("Searching") ? "" : v));
          setResult({ ...data, unavailable: missing, limited, truncated: cut });
          focusTurn(restore?.turn, restore?.top);
          return;
        }
        notify("Searching past turn " + data.scanned + "…");
        cursor = data.nextCursor;
      }
    } catch (e) {
      if (!ctrl.signal.aborted)
        fail(e instanceof Error ? e.message : "Scan interrupted.");
    } finally {
      if (!ctrl.signal.aborted) {
        setBusy(false);
        notify((v) => (v.startsWith("Searching") ? "" : v));
      }
    }
  }
  const reader = useContext(TextReader);
  useImperativeHandle(reader, () => ({
    open: (next, phrase) => start(next, undefined, phrase),
  }));
  function start(next: Mode, restore?: Place, phrase = "") {
    if (!dialog.current?.open) dialog.current?.showModal();
    setDraft(phrase);
    setTrail([]);
    setResult(undefined);
    toggle(true);
    void read({ mode: next, q: phrase, cursor: restore?.cursor, restore });
  }
  const rows =
    result?.rows.filter((r) => tools || mode !== "all" || r.role !== "tool") ??
    [];
  const prompts = rows.filter((r) => r.role === "user" || r.cue);
  function tabs(inner: boolean) {
    return choices.map((m) => {
      const { label, icon: Icon } = modes[m];
      return (
        <button
          type="button"
          key={m}
          aria-haspopup={inner ? undefined : "dialog"}
          aria-pressed={inner ? mode === m : undefined}
          onClick={() => start(m, undefined, inner ? query : "")}
        >
          <Icon size={16} aria-hidden />
          {label}
        </button>
      );
    });
  }
  return (
    <section className="source-notes" aria-label="Recorded transcript text">
      <div className="source-actions">
        {tabs(false)}
        {saved && (
          <button onClick={() => start(saved.mode, saved)}>
            <Bookmark aria-hidden size={15} />
            Resume turn {saved.turn}
          </button>
        )}
        <small>Agent reasoning and saved plans appear in Notes &amp; scratchpads when recorded.
          {!!count && <> {count} reasoning {count === 1 ? "record" : "records"} loaded.</>}
        </small>
      </div>
      <dialog
        className="record-reader"
        ref={dialog}
        aria-labelledby="record-title"
        onKeyDown={(e) => e.stopPropagation()}
        onClose={() => {
          stop();
          settings(false);
          setResult(undefined);
          landed.current = undefined;
          open(undefined);
          setTrail([]);
          setDraft("");
          setQuery("");
          fail("");
        }}
      >
        <header>
          <div className="source-actions reader-top">
            <h2 id="record-title" className="sr-only">
              Session reader
            </h2>
            <div className="source-actions record-modes">{tabs(true)}</div>
            <select
              className="reader-mode"
              aria-label="Reading view"
              value={mode}
              onChange={(e) => start(e.target.value as Mode, undefined, query)}
            >
              {choices.map((m) => (
                <option key={m} value={m}>
                  {modes[m].label}
                </option>
              ))}
            </select>
            <button
              aria-label="Reading options"
              aria-expanded={options}
              onClick={() => settings(!options)}
              className="ml-auto"
            >
              Options
            </button>
            <button
              onClick={() => dialog.current?.close()}
              aria-label="Close session reader"
            >
              <X size={18} />
            </button>
          </div>
          {mode === "changes" && (
            <p>
              Suggestions from wording alone. Check the linked turn for context.
            </p>
          )}
          <form
            className="source-actions"
            onSubmit={(e) => {
              e.preventDefault();
              void read({ mode, q: draft.trim() });
            }}
          >
            <input
              type="search"
              aria-label="Search recorded text"
              placeholder="Search this session"
              className="analysis-input"
              maxLength={256}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button aria-label="Search from start">
              <Search size={16} aria-hidden />
              <span className="record-search-label">Search from start</span>
            </button>
            {busy && (
              <button type="button" onClick={stop}>
                Stop
              </button>
            )}
          </form>
          {options && (
            <div className="record-settings">
              <p>{modes[mode].help} Source limits and redactions apply.</p>
              <div className="source-actions record-options">
                {mode === "all" && (
                  <label>
                    <input
                      type="checkbox"
                      checked={tools}
                      onChange={(e) => toggle(e.target.checked)}
                    />{" "}
                    Tool activity
                  </label>
                )}
                <select
                  aria-label="Reading size"
                  value={size}
                  onChange={(e) => {
                    resize(+e.target.value);
                    try {
                      localStorage.setItem("oe.reader.text", e.target.value);
                    } catch {}
                  }}
                >
                  {sizes.map((s, i) => (
                    <option key={s} value={i}>
                      {s} text
                    </option>
                  ))}
                </select>
                {!!prompts.length && (
                  <>
                    <select
                      aria-label="Jump to a passage"
                      value={jump}
                      onChange={(e) => choose(e.target.value)}
                    >
                      <option value="">
                        Jump to {mode === "changes" ? "a change" : "a prompt"}
                      </option>
                      {prompts.map((r) => (
                        <option key={r.index} value={r.index + 1}>
                          {r.index + 1} · {show(r.excerpt).slice(0, 65)}
                        </option>
                      ))}
                    </select>
                    <button
                      disabled={!jump}
                      onClick={() => {
                        settings(false);
                        focusTurn(Number(jump));
                      }}
                    >
                      Go
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
          <div className="record-summary">
            <p role="status">
              {busy
                ? "Reading… "
                : result
                  ? `${rows.length} shown · Through turn ${result.scanned}${result.complete ? " · End of readable source" : ""}`
                  : ""}{" "}
              {notice}
              {!!result?.unavailable &&
                " · " + result.unavailable + " without readable reasoning"}
              {(!!result?.limited || result?.truncated) &&
                " · Some records are limited"}
            </p>
            <button
              disabled={busy || !rows.length}
              onClick={mark}
              aria-label="Save position"
            >
              <Bookmark size={15} aria-hidden />
              <span className="record-search-label">Save position</span>
            </button>
          </div>
          {error && (
            <div role="alert">
              {error}{" "}
              <button onClick={() => retry.current && void read(retry.current)}>
                {retry.current?.cursor ? "Retry" : "Restart"}
              </button>
            </div>
          )}
        </header>
        <div
          className="source-records"
          ref={scroll}
          tabIndex={0}
          aria-label="Recorded messages"
          role="region"
          aria-busy={busy}
          data-size={size}
        >
          {result && !rows.length && !busy && !error && (
            <div className="record-empty">
              {result.rows.length ? <>
                <p>These results are tool activity.</p>
                <button type="button" onClick={() => toggle(true)}>Show tool activity</button>
              </> : <>
                <p>{!result.complete
                  ? "No matches in this section. Continue to search farther."
                  : query
                    ? "No exact match in the remaining readable text."
                    : mode === "notes" ? "No readable notes in this section."
                    : mode === "changes" ? "No decisions or changes identified in this section."
                    : "No readable messages in this section."}</p>
                {query && <div className="source-actions">
                  {searchTerms(query).map(term => (
                    <button type="button" key={term} onClick={() => start(mode, undefined, term)}>
                      <Search size={14} aria-hidden />{show(term)}
                    </button>
                  ))}
                  <button type="button" onClick={() => start(mode)}>Clear search</button>
                </div>}
              </>}
            </div>
          )}
          {rows.map((row) => {
            const active = expanded?.index === row.index ? expanded : undefined;
            const detail = (page: number) => {
              if (!busy && result)
                void read({
                  mode,
                  q: query,
                  cursor: result.windowCursor,
                  target: row.index,
                  page,
                });
            };
            const href = positionUrl(sourceId, sessionId, row.key);
            return (
              <article
                key={row.index}
                data-role={row.role}
                data-turn={row.index + 1}
                data-record={row.record}
                tabIndex={-1}
              >
                <h3>
                  <span>{row.cue ?? row.kind ?? show(row.label)}</span>
                  {row.kind && row.role && <small>{row.role}</small>}
                  {href && (
                    <a
                      href={href}
                      aria-label={"Open original turn " + (row.index + 1)}
                    >
                      Turn {row.index + 1}{" "}
                      <ArrowUpRight aria-hidden size={14} />
                    </a>
                  )}
                  {!href && <small>Turn {row.index + 1}</small>}
                </h3>
                <div className="source-record-text" dir="auto">
                  <HighlightText
                    text={show(active?.text ?? row.excerpt)}
                    query={query}
                  />
                </div>
                {row.more &&
                  (active ? (
                    <div className="source-actions">
                      <button
                        aria-disabled={busy || !active.page}
                        onClick={() => active.page && detail(active.page - 1)}
                      >
                        Previous page
                      </button>
                      <span>
                        {active.page + 1} / {row.pages}
                      </span>
                      <button
                        aria-disabled={busy || active.page + 1 >= row.pages}
                        onClick={() =>
                          active.page + 1 < row.pages && detail(active.page + 1)
                        }
                      >
                        Next page
                      </button>
                      <button
                        onClick={() => {
                          stop();
                          open(undefined);
                          requestAnimationFrame(() =>
                            scroll.current
                              ?.querySelector<HTMLButtonElement>(
                                '[data-turn="' + (row.index + 1) + '"] button',
                              )
                              ?.focus(),
                          );
                        }}
                      >
                        Collapse
                      </button>
                    </div>
                  ) : (
                    <button
                      aria-disabled={busy}
                      onClick={() => detail(row.page)}
                    >
                      Read full record
                    </button>
                  ))}
              </article>
            );
          })}
        </div>
        {(!!trail.length || result?.nextCursor || result?.follow) && (
          <footer className="source-actions">
            {!!trail.length && (
              <button
                aria-disabled={busy}
                onClick={() => {
                  const restore = trail.at(-1)!;
                  if (!busy)
                    void read({
                      mode,
                      q: query,
                      cursor: restore.cursor,
                      restore,
                      back: true,
                    });
                }}
              >
                Back to turn {trail.at(-1)?.turn}
              </button>
            )}
            {result?.follow && (
              <button
                className="ml-auto"
                aria-disabled={busy}
                onClick={() =>
                  !busy && void read({ mode, q: query, cursor: result.follow! })
                }
              >
                Check for new turns
              </button>
            )}
            {result?.nextCursor && (
              <button
                className="ml-auto"
                aria-disabled={busy}
                onClick={() =>
                  !busy &&
                  void read({ mode, q: query, cursor: result.nextCursor! })
                }
              >
                Continue after turn {result.scanned} →
              </button>
            )}
          </footer>
        )}
      </dialog>
    </section>
  );
}
