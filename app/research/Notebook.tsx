"use client";
import { useState, useId } from "react";
import { BookmarkPlus } from "lucide-react";
import {
  useItems,
  readItems as read,
  writeItems as write,
  type Entry,
} from "@/components/library-items";
import s from "./research.module.css";
export function Collect({
  href,
  title,
  entry,
}: {
  href: string;
  title: string;
  entry?: Entry;
}) {
  const [open, set] = useState(false),
    [status, say] = useState(""),
    [folders, list] = useState<string[]>([]);
  const id = useId();
  return (
    <div className={s.collect}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          try {
            list([...new Set(read().map((x) => x.folder))]);
            set(!open);
            say("");
          } catch {
            say("Browser storage unavailable.");
          }
        }}
      >
        <BookmarkPlus size={14} />
        {entry ? "Edit note or move" : "Collect"}
      </button>
      {open && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            const folder = String(fields.get("folder")).trim(),
              note = String(fields.get("note")).trim(),
              name = String(fields.get("title")).trim();
            if (!folder || !name) {
              say("Name the collection and item.");
              return;
            }
            try {
              const all = read();
              if (
                all.some(
                  (x) =>
                    x.folder === folder &&
                    x.href === href &&
                    !(entry && entry.folder === folder),
                )
              ) {
                say("Already in this collection. Edit it from Collections.");
                return;
              }
              const rows = all.filter(
                (x) => !(entry && x.href === href && x.folder === entry.folder),
              );
              write([
                {
                  title: name,
                  folder,
                  href,
                  note,
                  at: entry?.at ?? Date.now(),
                },
                ...rows,
              ]);
              say("Saved to " + folder);
              set(false);
            } catch {
              say(
                "Unable to save. Check local storage or the 1,200 item limit.",
              );
            }
          }}
        >
          <label>
            Collection
            <input
              list={id}
              name="folder"
              required
              maxLength={80}
              defaultValue={entry?.folder ?? folders[0] ?? "Research"}
            />
          </label>
          <datalist id={id}>
            {folders.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </datalist>
          <label>
            Item name
            <input
              name="title"
              required
              maxLength={240}
              defaultValue={title.slice(0, 240)}
            />
          </label>
          <label>
            Private note
            <textarea name="note" maxLength={2400} defaultValue={entry?.note} />
          </label>
          <button>Save reference</button>
          <button type="button" onClick={() => set(false)}>
            Cancel
          </button>
        </form>
      )}
      {status && (
        <span role="status">
          {status} <a href="/research#collections">Collections ↗</a>
        </span>
      )}
    </div>
  );
}
export function Notebook() {
  const { rows, error: unavailable } = useItems();
  const [folder, choose] = useState(""),
    [query, search] = useState(""),
    [warning, warn] = useState(""),
    [removed, undo] = useState<Entry>();
  const error = unavailable
    ? "Cannot read this browser’s collections."
    : warning;
  const folders = [...new Set(rows.map((r) => r.folder))];
  const visible = rows.filter(
    (r) =>
      (!folders.includes(folder) || r.folder === folder) &&
      [r.title, r.note, r.folder]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return (
    <section>
      <h2>Research collections</h2>
      <p>
        Use Collect on a source turn, comparison, feature history, file or
        edition. References and notes stay in this browser. Original transcripts
        stay in place.
      </p>
      <div className={s.tools}>
        <select
          aria-label="Filter by collection"
          value={folders.includes(folder) ? folder : ""}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">All collections · {rows.length}</option>
          {folders.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Find a note"
          placeholder="Find a note or title"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {removed && (
          <button
            onClick={() => {
              try {
                const r = read();
                if (
                  !r.some(
                    (x) =>
                      x.folder === removed.folder && x.href === removed.href,
                  )
                )
                  write([removed, ...r]);
                warn("");
                undo(undefined);
              } catch {
                warn("Unable to restore.");
              }
            }}
          >
            Undo removal
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {!visible.length && <p>No saved references in this selection.</p>}
      {visible.map((r) => (
        <article key={r.folder + "|" + r.href}>
          <small>
            {r.folder} / {new Date(r.at).toLocaleDateString()}
          </small>
          <h3>
            <a href={r.href}>{r.title} ↗</a>
          </h3>
          <blockquote>{r.note}</blockquote>
          <div className={s.tools}>
            <Collect {...r} entry={r} />
            <button
              onClick={() => {
                try {
                  write(
                    read().filter(
                      (x) => x.folder !== r.folder || x.href !== r.href,
                    ),
                  );
                  warn("");
                  undo(r);
                } catch {
                  warn("Unable to remove reference.");
                }
              }}
            >
              Remove reference
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}
