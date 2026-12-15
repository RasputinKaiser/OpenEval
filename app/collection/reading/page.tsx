"use client";
import { useEffect, useState } from "react";
import {
  BookOpen,
  Pin,
  ArrowUpRight,
  Search,
  Check,
  LibraryBig,
} from "lucide-react";
import { ResearchLibrary } from "@/components/ResearchLibrary";
import { HistoryTools } from "@/components/HistoryTools";
import { useClips, saveClip } from "@/components/reading-shelf";
import {
  library,
  writeLibrary,
  clipLink,
  investigate,
  useReading,
  type Reading,
} from "@/components/reading-library";
import { identityColor } from "@/lib/identity-color";
import s from "../../investigate/work.module.css";
const tabs = ["Recent", "Pinned", "Finished", "Excerpts", "Research"] as const;
const date = (n: number) =>
  new Date(n).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
export default function Shelf() {
  const [status, notice] = useState("");
  const positions = useReading(),
    shelf = useClips();
  const rows = positions.rows,
    clips = shelf.rows;
  const ready = positions.ready && shelf.ready;
  const [failed, fail] = useState(false);
  const error = failed || positions.error || shelf.error;
  const [tab, pick] = useState<string>(""),
    [q, search] = useState(""),
    [folder, select] = useState(""),
    [id, focus] = useState("");
  useEffect(() => {
    if (!ready || tab) return;
    const requested = tabs.find((t) => "#" + t.toLowerCase() === location.hash);
    pick(requested ?? (!rows.length && clips.length ? "Excerpts" : "Recent"));
  }, [ready, tab, rows.length, clips.length]);
  const folders = [
    ...new Set(rows.map((x) => x.folder).filter(Boolean)),
  ].sort();
  const contains = (text: string) =>
    text.toLowerCase().includes(q.trim().toLowerCase());
  const list = rows.filter(
    (x) =>
      (tab === "Recent" ||
        (tab === "Pinned" && x.pinned) ||
        (tab === "Finished" && x.done)) &&
      (!folder || folder === x.folder) &&
      contains([x.title, x.note, x.source, x.folder, x.turn].join(" ")),
  );
  const excerpts = clips.filter((x) =>
    contains([x.source, x.note, x.text].join(" ")),
  );
  const x = list.find((r) => r.id === id) ?? list[0];
  function edit(item: Reading, patch: Partial<Reading>) {
    try {
      writeLibrary(
        library().map((row) =>
          row.id === item.id ? { ...row, ...patch } : row,
        ),
      );
      fail(false);
      notice("Saved in this browser");
    } catch {
      fail(true);
    }
  }
  function choose(t: string) {
    notice("");
    window.history.replaceState(null, "", "#" + t.toLowerCase());
    pick(t);
    focus("");
    select("");
    search("");
  }
  return (
    <div className={s.page}>
      <div className={s.bar}>
        <h1>Reading library</h1>
        <a href="/collection">
          Collection <ArrowUpRight size={16} />
        </a>
      </div>
      <p>
        Continue a conversation, organize a reading list or revisit a passage.
        Positions and notes stay in this browser.
      </p>
      <HistoryTools title="Reading library" />
      <nav className={s.tabs} aria-label="Library sections">
        {tabs.map((t) => (
          <button
            key={t}
            aria-pressed={tab === t && !folder}
            onClick={() => choose(t)}
          >
            {t}{" "}
            <small>
              {t === "Recent"
                ? rows.length
                : t === "Pinned"
                  ? rows.filter((x) => x.pinned).length
                  : t === "Finished"
                    ? rows.filter((x) => x.done).length
                    : t === "Excerpts"
                      ? clips.length
                      : ""}
            </small>
          </button>
        ))}
      </nav>
      <div className={s.tools}>
        <label className={s.find}>
          <Search size={17} />
          <input
            type="search"
            aria-label="Search library"
            placeholder="Search titles, notes or harnesses"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        {tab !== "Research" && tab !== "Excerpts" && (
          <select
            aria-label="Collection folder"
            value={folder}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">All folders</option>
            {folders.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        )}
      </div>
      {error && (
        <p role="alert">
          Unable to access saved reading. Check this browser’s storage.
        </p>
      )}
      {!ready || !tab ? (
        <p role="status">Opening library…</p>
      ) : tab === "Research" ? (
        <ResearchLibrary query={q} />
      ) : tab === "Excerpts" ? (
        <>
          <h2>Saved excerpts</h2>
          {!excerpts.length && (
            <p>
              {q
                ? "No matching excerpts."
                : "Bookmark a transcript turn and choose Save excerpt in Notes."}
            </p>
          )}
          {excerpts.map((c) => (
            <article className={s.excerpt} key={clipLink(c)}>
              <div className={s.bar}>
                <a href={clipLink(c)}>
                  {c.source} · {date(c.at)} ↗
                </a>
                <a href={investigate(clipLink(c))}>Investigate</a>
              </div>
              {c.note && <blockquote>{c.note}</blockquote>}
              <p>{c.text}</p>
              <button
                onClick={() => {
                  if (confirm("Remove this saved excerpt?"))
                    try {
                      saveClip(c, true);
                      fail(false);
                    } catch {
                      fail(true);
                    }
                }}
              >
                Remove
              </button>
            </article>
          ))}
        </>
      ) : !x ? (
        <section className={s.empty}>
          <LibraryBig size={35} />
          <h2>
            {q || folder
              ? "No matching conversations"
              : tab === "Recent"
                ? "Start your reading list"
                : "Nothing here yet"}
          </h2>
          <p>
            {tab === "Recent"
              ? "Open a transcript and read a turn to save your place."
              : "Choose a conversation in Recent to organize it."}
          </p>
          <a href="/collection?view=library">Browse sessions →</a> ·{" "}
          <a href="/inventions">Find a recurring idea →</a>
        </section>
      ) : (
        <div className={s.library}>
          <aside className={s.list}>
            {list.map((r) => (
              <button
                key={r.id}
                aria-pressed={r.id === x.id}
                onClick={() => focus(r.id)}
              >
                <i style={{ background: identityColor(r.source) }} />
                <span>
                  <b>{r.title || r.source + " · " + date(r.at)}</b>
                  <small>
                    {r.folder || r.source} · Turn {r.turn.toLocaleString()}{" "}
                    {r.done ? "· Finished" : ""}
                  </small>
                </span>
                {r.pinned && <Pin size={14} />}
              </button>
            ))}
          </aside>
          <article key={x.id}>
            <section
              className={s.cover}
              style={
                { "--spine": identityColor(x.source) } as React.CSSProperties
              }
            >
              <h2>{x.title || x.source + " conversation"}</h2>
              <p>
                {x.source} · Last read {date(x.at)} · Turn{" "}
                {x.turn.toLocaleString()}
              </p>
              <div className={s.tools}>
                <a href={x.href}>
                  <BookOpen size={17} />
                  Continue reading
                </a>
                <a href={investigate(x.href)}>Investigate ↗</a>
              </div>
            </section>
            <div className={s.tools}>
              <button
                aria-pressed={x.pinned}
                onClick={() => edit(x, { pinned: !x.pinned })}
              >
                <Pin size={16} />
                {x.pinned ? "Pinned" : "Pin"}
              </button>
              <button
                aria-pressed={x.done}
                onClick={() => edit(x, { done: !x.done })}
              >
                <Check size={16} />
                {x.done ? "Finished" : "Mark finished"}
              </button>
            </div>
            <form
              className={s.fields}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                edit(x, {
                  title: String(f.get("title")).trim(),
                  folder: String(f.get("folder")).trim(),
                  note: String(f.get("note")),
                });
                focus(x.id);
                select("");
                search("");
              }}
            >
              <span role="status">{status}</span>
              <label>
                Reading title
                <input
                  name="title"
                  defaultValue={x.title}
                  placeholder="Name this conversation"
                  maxLength={140}
                />
              </label>
              <label>
                Folder
                <input
                  name="folder"
                  list="folders"
                  defaultValue={x.folder}
                  placeholder="Choose or create a folder"
                  maxLength={70}
                />
              </label>
              <datalist id="folders">
                {folders.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
              <label>
                Where to pick up
                <textarea
                  name="note"
                  rows={4}
                  defaultValue={x.note}
                  maxLength={2400}
                />
              </label>
              <div className={s.bar}>
                <button>Save changes</button>
                <button
                  type="button"
                  onClick={() => {
                    if (
                      confirm(
                        "Remove this position and its library note? The transcript and saved excerpts will stay.",
                      )
                    )
                      try {
                        writeLibrary(library().filter((r) => r.id !== x.id));
                        fail(false);
                        select("");
                      } catch {
                        fail(true);
                      }
                  }}
                >
                  Remove from library
                </button>
              </div>
            </form>
          </article>
        </div>
      )}
    </div>
  );
}
