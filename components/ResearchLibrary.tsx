"use client";
import { useState, useMemo } from "react";
import { useItems, type Entry } from "./library-items";
import { useWorkspaces, type Workspace } from "./workspace-store";
import { Collect } from "@/app/research/Notebook";
import { useClips } from "./reading-shelf";
import { useReading, clipLink } from "./reading-library";
import s from "./library.module.css";
type RecordView = {
  title: string;
  note: string;
  at: number;
  links: { href: string; label: string }[];
  kind: string;
  entry?: Entry;
};
export function combine(items: Entry[], spaces: Workspace[]): RecordView[] {
  return [
    ...items.map((x) => ({
      kind: x.folder,
      title: x.title,
      note: x.note,
      at: x.at,
      links: [
        {
          href: x.href,
          label: x.href.startsWith("/passages#")
            ? "Run search"
            : "Open evidence",
        },
      ],
      entry: x,
    })),
    ...spaces.map((x) => ({
      kind: "Workspace",
      title: x.name,
      note: x.notes,
      at: x.at,
      links: x.points,
    })),
  ];
}
export function ResearchLibrary({ query }: { query: string }) {
  const [filter, choose] = useState("");
  const items = useItems(),
    spaces = useWorkspaces(),
    clips = useClips(),
    positions = useReading();
  const error = items.error || spaces.error || clips.error || positions.error;
  const all = useMemo(() => {
    const rows = combine(items.rows, spaces.rows);
    for (const x of clips.rows)
      rows.push({
        kind: "Excerpt",
        title: x.source + " · Saved excerpt",
        note: [x.note, x.text].filter(Boolean).join("\n"),
        at: x.at,
        links: [{ href: clipLink(x), label: "Read original" }],
      });

    for (const x of positions.rows)
      rows.push({
        kind: "Reading position",
        title: x.title || x.source + " · Turn " + x.turn,
        note: x.note,
        at: x.at,
        links: [{ href: x.href, label: "Continue reading" }],
      });

    return rows.sort((a, b) => b.at - a.at);
  }, [items, spaces, clips, positions]);
  const filtered = all.filter(
    (x) =>
      (!filter || x.kind === filter) &&
      [x.title, x.note, x.kind, ...x.links.map((l) => l.label)]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  );
  const [count, limit] = useState(30);
  return (
    <section className={s.library}>
      <header>
        <h2>Research library</h2>
        <select
          aria-label="Research collection"
          value={filter}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">All collections · {all.length}</option>
          {[...new Set(all.map((x) => x.kind))].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </header>
      {error && (
        <p role="alert">
          Some browser saves could not be read. Other collections are still
          available.
        </p>
      )}
      {!filtered.length && (
        <p>
          {all.length
            ? "No matching items. Try another collection or search."
            : "Save a search, collect a passage or create a workspace to return to it here."}
        </p>
      )}
      {filtered.slice(0, count).map((x, i) => (
        <article key={x.kind + ":" + x.at + ":" + i}>
          <div>
            <small>{x.kind}</small>
            <time>{new Date(x.at).toLocaleDateString()}</time>
          </div>
          <div>
            <h3>{x.title}</h3>
            {x.note && <p>{x.note}</p>}
            <div className={s.links}>
              {x.links.map((l) => (
                <a key={l.href} href={l.href}>
                  {l.label} ↗
                </a>
              ))}
              {x.entry && (
                <Collect href={x.entry.href} title={x.title} entry={x.entry} />
              )}
            </div>
          </div>
        </article>
      ))}
      {filtered.length > count && (
        <button onClick={() => limit(count + 30)}>
          Show more · {filtered.length - count} remaining
        </button>
      )}
    </section>
  );
}
