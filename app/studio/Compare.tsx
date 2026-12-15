"use client";
import {Collect} from "@/app/research/Notebook";
import {
  useDeferredValue,
  useEffect,
  useState,
  useRef,
  type RefObject,
} from "react";
import {
  ArrowLeftRight,
  Link2,
  Search,
  Bookmark,
  ArrowUpRight,
} from "lucide-react";
import { PassagePages } from "@/components/ReadingRoom";
import { sessionEvidenceHref } from "@/lib/transcript-location";
import { identityColor } from "@/lib/identity-color";
import type { AtlasReport } from "@/lib/atlas/query";
import s from "./studio.module.css";

type Pair = [string, string];
type Turn = {
  num: number;
  role: string;
  text: string;
  at?: number;
  error: boolean;
};
type WindowData = {
  turns: Turn[];
  count: number;
  complete: boolean;
  snapshot?: boolean;
  previous?: number | null;
  next?: number | null;
  error?: string;
};
function refFor(href: string) {
  if (
    typeof href !== "string" ||
    !href.startsWith("/collection/session?") ||
    href.length > 5000
  )
    return;
  const p = new URLSearchParams(href.split("?")[1]);
  const sourceId = p.get("sourceId"),
    sessionId = p.get("sessionId"),
    revision = p.get("revision") || p.get("hermesRevision"),
    turn = Number(p.get("seek") || p.get("turn"));
  if (
    sourceId &&
    sessionId &&
    revision &&
    Number.isSafeInteger(turn) &&
    turn > 0
  )
    return { sourceId, sessionId, revision, turn };
}
function jump(href: string, num: number) {
  const ref = refFor(href);
  if (!ref || !Number.isSafeInteger(num) || num < 1) return "";
  return sessionEvidenceHref({
    source: ref.sourceId, session: ref.sessionId, revision: ref.revision,
  }, num);
}
type Scroll = RefObject<HTMLDivElement>;
function Pane({
  href,
  go,
  box,
  sync,
  side,
  highlight,
}: {
  highlight: string;
  href: string;
  go: (n: number) => void;
  box: Scroll;
  sync: () => void;
  side: string;
}) {
  const [data, set] = useState<WindowData>(),
    [retry, again] = useState(0),
    [filter, find] = useState(""),
    [chat, toggle] = useState(false),
    [expanded, expand] = useState(0);
  const ref = refFor(href);
  useEffect(() => {
    const payload = refFor(href);
    if (!payload) return;
    const ctrl = new AbortController();
    fetch("/api/studio", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, live: retry > 0 }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (!ctrl.signal.aborted) set(d);
      })
      .catch(() => {
        if (!ctrl.signal.aborted)
          set({ error: "Unable to read transcript." } as WindowData);
      });
    return () => ctrl.abort();
  }, [href, retry]);
  useEffect(() => {
    const el = box.current,
      target = el?.querySelector<HTMLElement>('[data-focus="true"]');
    if (el && target) el.scrollTop = target.offsetTop - 12;
  }, [data, box]);
  if (!ref) return <p>Choose a passage for {side}.</p>;
  const { sourceId, sessionId, revision, turn } = ref;
  const rows = data?.turns ?? [],
    matches = rows.filter(
      (t) =>
        (!chat || ["user", "assistant"].includes(t.role)) &&
        t.text.toLowerCase().includes(filter.toLowerCase()),
    );
  const first = rows[0]?.num,
    last = rows.at(-1)?.num ?? turn;
  return (
    <section
      className={s.pane}
      style={{ borderTopColor: identityColor(sourceId) }}
    >
      <div className={s.toolbar}>
        <strong>
          {side} · {sourceId}
        </strong>
        <a
          href={sessionEvidenceHref({ source: sourceId, session: sessionId, revision }, turn)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Reader <ArrowUpRight size={14} />
        </a>
      </div>
      {data?.snapshot && (
        <p role="status">
          Indexed excerpts · Gaps omit unindexed turns.{" "}
          {retry > 0 ? (
            "The live window is unavailable for this revision."
          ) : (
            <button
              onClick={() => {
                set(undefined);
                again(1);
              }}
            >
              Try live window
            </button>
          )}
        </p>
      )}
      {data?.error ? (
        <p role="alert">
          {data.error}{" "}
          <button
            onClick={() => {
              set(undefined);
              again(retry + 1);
            }}
          >
            Retry
          </button>
        </p>
      ) : !data ? (
        <p role="status">Seeking turn {turn}…</p>
      ) : (
        <>
          <form
            className={s.toolbar}
            onSubmit={(e) => {
              e.preventDefault();
              go(Number(new FormData(e.currentTarget).get("turn")));
            }}
          >
            <button
              type="button"
              disabled={data.snapshot ? data.previous == null : first <= 1}
              onClick={() => go(data.previous ?? first - 1)}
            >
              Earlier
            </button>
            <input
              aria-label={side + " turn"}
              name="turn"
              type="number"
              min={1}
              max={data.complete ? data.count : 10000000}
              defaultValue={turn}
              required
            />
            <button>Go</button>
            <button
              type="button"
              disabled={
                data.snapshot
                  ? data.next == null
                  : data.complete && last >= data.count
              }
              onClick={() => go(data.next ?? last + 1)}
            >
              Later
            </button>
          </form>
          <div className={s.ribbon} aria-label="Turn sequence">
            {rows.map((t) => (
              <button
                key={t.num}
                title={t.role + " · " + t.num}
                aria-label={"Jump to " + t.role + " turn " + t.num}
                aria-pressed={t.num === turn}
                style={{
                  height: t.num === turn ? 28 : t.role === "user" ? 21 : 12,
                  background: t.error
                    ? "#e46456"
                    : t.role === "user"
                      ? identityColor(sourceId)
                      : "currentColor",
                }}
                onClick={() => go(t.num)}
              />
            ))}
          </div>
          <div className={s.toolbar}>
            <input
              type="search"
              aria-label={side + " filter"}
              value={filter}
              onChange={(e) => find(e.target.value)}
              placeholder={"Filter turns " + first + "–" + last}
            />
            <button onClick={() => toggle(!chat)} aria-pressed={chat}>
              Chat only
            </button>
          </div>
          <div
            ref={box}
            className={s.scroll}
            onScroll={sync}
            tabIndex={0}
            aria-label={side + " transcript"}
          >
            {!matches.length && <p>No matching turns in this window.</p>}
            {matches.map((t) => (
              <article key={t.num} data-focus={t.num === turn}>
                <button onClick={() => go(t.num)}>
                  {t.num} · {t.role}{" "}
                  {t.at ? new Date(t.at).toLocaleDateString() : ""}
                </button>
                <blockquote>
                  {highlight.trim()
                    ? t.text
                        .split(
                          new RegExp(
                            "(" +
                              highlight
                                .trim()
                                .replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
                              ")",
                            "gi",
                          ),
                        )
                        .map((chunk, j) =>
                          j % 2 ? <mark key={j}>{chunk}</mark> : chunk,
                        )
                    : t.text}
                </blockquote>
                {["user", "assistant"].includes(t.role) &&
                  !revision.includes(":") && (
                    <>
                      <button
                        onClick={() => expand(expanded === t.num ? 0 : t.num)}
                      >
                        {expanded === t.num
                          ? "Close passage"
                          : "Full indexed passage"}
                      </button>
                      {expanded === t.num && (
                        <PassagePages
                          source={sourceId}
                          session={sessionId}
                          revision={revision}
                          turn={t.num}
                        />
                      )}
                    </>
                  )}
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

const key = "openeval.workspace.v1";
type Saved = { name: string; pair: Pair };
function valid(pair: unknown): pair is Pair {
  return (
    Array.isArray(pair) &&
    pair.length === 2 &&
    pair.every((x) => !x || !!refFor(x))
  );
}
export default function Compare() {
  const [highlight, mark] = useState("");
  const phrase = useDeferredValue(highlight.trim());
  const [pair, set] = useState<Pair>(["", ""]),
    [saved, save] = useState<Saved[]>([]),
    [name, title] = useState(""),
    [linked, link] = useState(false),
    [open, picker] = useState(false),
    [query, type] = useState(""),
    [request, search] = useState({ query: "" }),
    [hits, show] = useState<AtlasReport["hits"]>(),
    [message, tell] = useState("");
  const left = useRef<HTMLDivElement>(null),
    right = useRef<HTMLDivElement>(null),
    lock = useRef(false);
  useEffect(() => {
    function restore() {
      const p = new URLSearchParams(location.hash.split("?")[1]);
      let next: Pair = [p.get("a") || "", p.get("b") || ""];
      try {
        const data = JSON.parse(localStorage.getItem(key) || "{}");
        if (Array.isArray(data.saved))
          save(
            data.saved.filter(
              (x: Saved) => x && typeof x.name === "string" && valid(x.pair),
            ),
          );
        if (!next.some(Boolean) && valid(data.pair)) next = data.pair;
      } catch {
        tell("Browser storage unavailable.");
      }
      if (!valid(next)) next = ["", ""];
      set(next);
      picker(!next.every(Boolean));
    }
    restore();
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, []);
  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    show(undefined);
    fetch("/api/atlas", {
      method: "POST",
      signal: ctrl.signal,
      body: JSON.stringify({
        view: "explore",
        mode: "literal",
        query: request.query,
        role: "user",
      }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (!ctrl.signal.aborted) {
          show(d.hits ?? []);
          if (!d.hits) tell("Search unavailable.");
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) tell("Search unavailable.");
      });
    return () => ctrl.abort();
  }, [open, request]);
  function update(next: Pair, list = saved) {
    set(next);
    save(list);
    picker(!next.every(Boolean));
    tell("");
    window.history.replaceState(
      window.history.state,
      "",
      "#compare?" + new URLSearchParams({ a: next[0], b: next[1] }),
    );
    try {
      localStorage.setItem(key, JSON.stringify({ pair: next, saved: list }));
    } catch {
      tell("Browser storage unavailable. This pair is only in the URL.");
    }
  }
  function change(i: number, href: string) {
    update(i ? [pair[0], href] : [href, pair[1]]);
  }
  function sync(from: Scroll, to: Scroll) {
    if (!linked || lock.current || !from.current || !to.current) return;
    const a = from.current,
      b = to.current;
    lock.current = true;
    b.scrollTop =
      (a.scrollTop / Math.max(1, a.scrollHeight - a.clientHeight)) *
      (b.scrollHeight - b.clientHeight);
    requestAnimationFrame(() => {
      lock.current = false;
    });
  }
  return (
    <>
      <div className={s.toolbar}>
        <button aria-expanded={open} onClick={() => picker(!open)}>
          <Search size={15} />
          Find passages
        </button>
        <button onClick={() => update([pair[1], pair[0]])}>
          <ArrowLeftRight size={15} />
          Swap
        </button>
        <button aria-pressed={linked} onClick={() => link(!linked)}>
          <Link2 size={15} />
          Link scrolling
        </button>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) {
              update(pair, [
                { name: name.trim(), pair },
                ...saved.filter((x) => x.name !== name.trim()),
              ]);
              title("");
            }
          }}
        >
          <input
            aria-label="Workspace name"
            maxLength={64}
            placeholder="Name this pair"
            value={name}
            onChange={(e) => title(e.target.value)}
          />
          <button disabled={!pair.every(Boolean) || !name.trim()}>
            <Bookmark size={14} />
            Save
          </button>
        </form>
      </div>
      {saved.length > 0 && (
        <div className={s.chips}>
          {saved.map((x) => (
            <span key={x.name}>
              <button onClick={() => update(x.pair)}>{x.name}</button>
              <button
                aria-label={"Forget " + x.name}
                onClick={() =>
                  update(
                    pair,
                    saved.filter((y) => y !== x),
                  )
                }
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {open && (
        <>
          <form
            className={s.toolbar}
            onSubmit={(e) => {
              e.preventDefault();
              search({ query });
            }}
          >
            <input
              type="search"
              value={query}
              maxLength={400}
              aria-label="Find indexed prompts"
              placeholder="Find words in indexed prompt previews"
              onChange={(e) => type(e.target.value)}
            />
            <button>Search</button>
          </form>
          <div className={s.results}>
            {!hits ? (
              <p>Finding prompts…</p>
            ) : !hits.length ? (
              <p>No prompts found.</p>
            ) : (
              hits.map((t) => (
                <div key={t.href}>
                  <div>
                    <small>
                      {t.source} · {t.project.split("/").pop()} ·{" "}
                      {t.at ? new Date(t.at).toLocaleDateString() : "Undated"}
                    </small>
                    <p>{t.text.slice(0, 165)}</p>
                  </div>
                  {["A", "B"].map((n, i) => (
                    <button
                      key={n}
                      aria-pressed={pair[i] === t.href}
                      onClick={() => change(i, t.href)}
                    >
                      Set {n}
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
        </>
      )}
      {pair.every(Boolean)&&<Collect href={"/studio#compare?"+new URLSearchParams({a:pair[0],b:pair[1]})} title={name||"Transcript comparison"}/>}
      {pair.every(Boolean) && (
        <div className={s.toolbar}>
          <input
            type="search"
            aria-label="Highlight in both transcripts"
            placeholder="Highlight across both windows (2+ characters)"
            maxLength={120}
            value={highlight}
            onChange={(e) => mark(e.target.value)}
          />
        </div>
      )}
      <div className={s.pair}>
        {pair.map((href, i) => (
          <Pane
            key={i + href}
            href={href}
            highlight={phrase.length >= 2 ? phrase : ""}
            side={i ? "B" : "A"}
            go={(n) => change(i, jump(href, n))}
            box={i ? right : left}
            sync={() => (i ? sync(right, left) : sync(left, right))}
          />
        ))}
      </div>
    </>
  );
}
