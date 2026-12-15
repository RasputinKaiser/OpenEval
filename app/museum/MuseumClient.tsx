"use client";
import { Collect } from "@/app/research/Notebook";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ArrowLeft,
  ArrowRight,
  Columns2,
  Landmark,
} from "lucide-react";
import { identityColor } from "@/lib/identity-color";
import type { AtlasReport } from "@/lib/atlas/query";
import s from "./museum.module.css";

type Museum = NonNullable<NonNullable<AtlasReport["tree"]>["museum"]>;
type Piece = Museum["harnesses"][number]["first"];
const tabs = {
  projects: "Projects",
  eras: "Eras & design",
  harnesses: "Harnesses",
  bridges: "Shared ideas",
  experiments: "Experiments",
  ideas: "Loose ends",
  daily: "On rotation",
};
type Tab = keyof typeof tabs;
const date = (n: number) => new Date(n).toISOString().slice(0, 10);
const month = (m: string) =>
  new Date(m + "-01T00:00:00Z").toLocaleDateString("en-US", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
const lifetime = (feature: string, group = "") =>
  "/atlas#lifetime?" + new URLSearchParams({ feature, group });
function Compare({ a, b }: { a: Piece; b: Piece }) {
  return a.href !== b.href ? (
    <a
      href={"/studio#compare?" + new URLSearchParams({ a: a.href, b: b.href })}
    >
      <Columns2 size={15} /> Compare turns
    </a>
  ) : null;
}
function Caption({ item }: { item: Piece }) {
  return (
    <div
      className={s.caption}
      style={{ borderLeftColor: identityColor(item.source) }}
    >
      <small>
        {item.project} / {item.source} / {date(item.at)}
      </small>
      <blockquote>{item.text}</blockquote>
      <a href={item.href}>
        Read turn {item.turn} <ArrowUpRight size={14} />
      </a>
      <Collect
        href={item.href}
        title={item.project + " · " + date(item.at) + " · " + item.turn}
      />
    </div>
  );
}
function Topics({ topics, group }: { topics: string[]; group?: string }) {
  return (
    <div className={s.tags}>
      {topics.map((w) => (
        <a key={w} href={lifetime(w, group)}>
          {w} ↗
        </a>
      ))}
    </div>
  );
}
function River({ m, choose }: { m: Museum; choose: (index: number) => void }) {
  const peak = Math.max(1, ...m.periods.map((p) => p.n));
  const mid = m.periods.map((p) => 93 - (p.n / peak) * 86);
  const dx = 980 / Math.max(1, m.periods.length);
  const shape = (ys: number[], reverse = false) => {
    const pts = ys.flatMap((y, i) => [
      { x: dx * (i + 0.26), y },
      { x: dx * (i + 0.74), y },
    ]);
    if (reverse) pts.reverse();
    return pts
      .map(({ x, y }, i) => {
        if (!i) return (reverse ? "L" : "M") + x + " " + y;
        const last = pts[i - 1],
          cx = (last.x + x) / 2;
        return "C" + cx + " " + last.y + " " + cx + " " + y + " " + x + " " + y;
      })
      .join(" ");
  };
  return (
    <div className={s.river}>
      <svg
        viewBox="0 0 980 186"
        aria-label="Monthly prompt volume stacked by harness"
      >
        {m.harnesses.map((h) => {
          const from = mid.slice();
          h.months.forEach((n, i) => (mid[i] += (172 * n) / peak));
          return (
            <path
              key={h.name}
              d={shape(from) + shape(mid, true) + "Z"}
              fill={identityColor(h.name)}
              stroke="var(--color-bg)"
              strokeWidth={0.9}
            >
              <title>{h.name + " · " + h.n}</title>
            </path>
          );
        })}
      </svg>
      <div>
        {m.periods.map((p, i) => (
          <button
            key={p.key}
            title={p.n + " prompts · Explore " + month(p.key)}
            onClick={() => choose(i)}
          >
            {month(p.key)}
            <b>{p.n}</b>
          </button>
        ))}
      </div>
    </div>
  );
}
function Gallery({ m, project }: { m: Museum; project: string }) {
  const [q, search] = useState("");
  const list = m.exhibitions.filter((e) =>
    e.name.toLowerCase().includes(q.toLowerCase()),
  );
  const e = project ? list.find((x) => x.id === project) : list[0];
  const max = Math.max(1, ...(e?.months ?? []));
  return (
    <div className={s.gallery}>
      <aside>
        <input
          aria-label="Find a project"
          type="search"
          placeholder="Find a project"
          value={q}
          onChange={(ev) => search(ev.target.value)}
        />
        <div>
          {list.map((p) => (
            <a
              key={p.id}
              href={"#projects/" + p.id}
              aria-current={p === e ? "page" : undefined}
            >
              {p.name}
              <span>{p.n}</span>
            </a>
          ))}
        </div>
      </aside>
      {e ? (
        <section>
          <small>
            Project {String(m.exhibitions.indexOf(e) + 1).padStart(2, "0")} /{" "}
            {date(e.first)} — {date(e.last)}
          </small>
          <h2>{e.name}</h2>
          <div className={s.links}>
            <a href={"/research#files?group=" + e.id}>Source files</a>
            <a href={"/research#time?group=" + e.id}>Time machine</a>
            <a href={"/atlas#biography/" + e.id}>Read biography</a>
            {e.pieces.length > 1 && (
              <Compare a={e.pieces[0]} b={e.pieces.at(-1)!} />
            )}
          </div>
          <div className={s.bars}>
            {e.months.map((n, i) => (
              <a
                key={i}
                href={"#eras/" + m.periods[i].key}
                title={month(m.periods[i].key) + " · " + n + " prompts"}
              >
                {n || "—"}
                <i style={{ height: (64 * n) / max }} />
                {month(m.periods[i].key)}
              </a>
            ))}
          </div>
          <div className={s.links}>
            {e.sources.map((h) => (
              <span key={h.name}>
                <i style={{ background: identityColor(h.name) }} />
                {h.name} · {h.n}
              </span>
            ))}
          </div>
          <h3>Follow a feature through time</h3>
          <Topics topics={e.topics.map((x) => x.name)} group={e.id} />
          <div className={s.pieces}>
            {e.pieces.map((t) => (
              <Caption item={t} key={t.id} />
            ))}
          </div>
        </section>
      ) : (
        <section role="status">
          <h2>
            {project && !q
              ? "Project unavailable"
              : "No matching project selected"}
          </h2>
          <p>
            {list.length
              ? "Choose a project from the filtered list."
              : "Try a different name or clear your search."}
          </p>
          <a href="#projects" onClick={() => search("")}>
            Show all projects
          </a>
        </section>
      )}
    </div>
  );
}
function Rooms({ m, tab, id }: { m: Museum; tab: Tab; id: string }) {
  const [offset, move] = useState(0);
  if (tab === "projects") return <Gallery m={m} project={id} />;
  if (tab === "eras") {
    const p = !id
      ? m.periods.at(-1)
      : (m.periods.find((x) => x.key === id) ??
        (/^\d+$/.test(id) ? m.periods[Number(id)] : undefined));
    if (!p)
      return (
        <p>
          This month is unavailable. <a href="#eras">See the latest month</a>
        </p>
      );
    return (
      <section>
        <h2>Design through time</h2>
        <p>
          Monthly share of prompts with design wording. Choose a month to
          inspect its projects and requests.
        </p>
        <div className={s.bars}>
          {m.periods.map((x) => (
            <a
              key={x.key}
              href={"#eras/" + x.key}
              aria-current={x === p ? "page" : undefined}
            >
              {Math.round((x.design * 100) / x.n)}%
              <i style={{ height: (120 * x.design) / x.n }} />
              {month(x.key)}
            </a>
          ))}
        </div>
        <h3>
          {month(p.key)} · {p.design} of {p.n} prompts
        </h3>
        <p>{p.projects.map((x) => x.name + " (" + x.n + ")").join(" · ")}</p>
        <Topics topics={p.topics.map((x) => x.name)} />
        <div className={s.pieces}>
          {p.examples.map((t) => (
            <Caption key={t.id} item={t} />
          ))}
        </div>
      </section>
    );
  }
  if (tab === "harnesses")
    return (
      <section>
        <h2>First and last sightings</h2>
        <p>
          Dates show recorded activity. Silence can mean missing coverage or a
          change in use.
        </p>
        {m.harnesses.map((h) => (
          <article key={h.name}>
            <h3>
              <i style={{ background: identityColor(h.name) }} />
              {h.name} · {h.n} prompts
            </h3>
            <div className={s.bars}>
              {h.months.map((n, i) => (
                <a href={"#eras/" + m.periods[i].key} key={i}>
                  {n || "—"}
                  <i
                    style={{
                      background: identityColor(h.name),
                      height: (60 * n) / Math.max(...h.months),
                    }}
                  />
                  {month(m.periods[i].key)}
                </a>
              ))}
            </div>
            <div className={s.pieces}>
              <Caption item={h.first} />
              {h.latest.id !== h.first.id && <Caption item={h.latest} />}
            </div>
            <Compare a={h.first} b={h.latest} />
          </article>
        ))}
      </section>
    );
  const list = tab === "bridges" ? m.bridges : m[tab];
  const index =
    ((tab === "daily" ? Math.floor(Date.now() / 86400000) : 0) + offset) %
    Math.max(1, list.length);
  const notes = {
    bridges:
      "Different projects sharing uncommon words. Open both sources to see whether the ideas are related.",
    experiments: "Older prompts that mention an experiment, prototype or idea.",
    ideas:
      "Older requests with no later prompt sharing two of their less common terms in the same project. The work may have continued elsewhere.",
    daily: "One older prompt each UTC day from a rotating selection.",
  };
  return (
    <section>
      <div className={s.links}>
        <h2>{tabs[tab]}</h2>
        {list.length > 1 && (
          <>
            <button
              aria-label="Previous exhibit"
              onClick={() => move(offset + list.length - 1)}
            >
              <ArrowLeft size={16} />
            </button>
            <small>
              {index + 1} / {list.length}
            </small>
            <button aria-label="Next exhibit" onClick={() => move(offset + 1)}>
              <ArrowRight size={16} />
            </button>
          </>
        )}
      </div>
      <p>{notes[tab]}</p>
      {!list.length ? (
        <p>No qualifying entries in this index.</p>
      ) : (
        Array.from(
          { length: Math.min(list.length, tab === "daily" ? 1 : 3) },
          (_, i) => {
            const entry = list[(index + i) % list.length];
            return "a" in entry ? (
              <article key={entry.a.id}>
                <small>{entry.days} days apart</small>
                <h3>
                  {entry.a.project} → {entry.b.project}
                </h3>
                <Topics topics={entry.shared} />
                <div className={s.pieces}>
                  <Caption item={entry.a} />
                  <Caption item={entry.b} />
                </div>
                <Compare a={entry.a} b={entry.b} />
              </article>
            ) : (
              <article key={entry.id}>
                <h3>{entry.project}</h3>
                <Caption item={entry} />
                <Topics topics={entry.topics} group={entry.group} />
                <a href={"#projects/" + entry.group}>View project ↗</a>
              </article>
            );
          },
        )
      )}
    </section>
  );
}
export default function MuseumClient({
  initial,
}: {
  initial?: { museum: Museum; time: number };
}) {
  const [m, show] = useState<Museum | undefined>(initial?.museum),
    [hash, set] = useState(""),
    [saved, setSaved] = useState(initial?.time),
    [failed, fail] = useState(false),
    [attempt, retry] = useState(0);
  useEffect(() => {
    function restore() {
      set(location.hash.slice(1));
    }
    restore();
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, []);
  useEffect(() => {
    const c = new AbortController();
    fail(false);
    fetch("/api/atlas", {
      method: "POST",
      body: JSON.stringify({ view: "museum", overviewOnly: true }),
      signal: c.signal,
    })
      .then((r) => {
        if (!r.ok) throw Error("Museum refresh failed");
        return r.json();
      })
      .then((d) => {
        if (!c.signal.aborted) {
          if (!d.tree?.museum || d.tree.depth?.failed) {
            fail(true);
            if (d.tree?.museum) show((previous) => previous ?? d.tree.museum);
            return;
          }
          show(d.tree.museum);
          setSaved(undefined);
        }
      })
      .catch(() => {
        if (!c.signal.aborted) fail(true);
      });
    return () => c.abort();
  }, [attempt]);
  const [k, id] = hash.split("/"),
    tab = Object.hasOwn(tabs, k) ? (k as Tab) : "projects";
  return (
    <div className={s.museum}>
      <header>
        <div>
          <small>
            <Landmark size={16} /> OpenEval / Personal archive
          </small>
          <h1>Project museum</h1>
        </div>
        <a
          href={
            tab === "projects" && id
              ? "/studio#history?group=" + encodeURIComponent(id)
              : "/studio"
          }
        >
          Research studio <ArrowUpRight size={16} />
        </a>
      </header>
      <div className={saved || failed || !m ? s.freshness : "sr-only"}>
        <span role="status" aria-atomic="true">
          {saved && (
            <time dateTime={new Date(saved).toISOString()}>
              Saved{" "}
              {new Date(saved).toISOString().slice(0, 16).replace("T", " ")} UTC
              ·{" "}
            </time>
          )}
          {failed
            ? saved
              ? "Couldn’t refresh this view."
              : m
                ? "Some history is unavailable."
                : "Couldn’t load the museum."
            : !m
              ? "Assembling the archive…"
              : saved
                ? "Checking for changes…"
                : "Museum updated."}
        </span>
        {failed && <button onClick={() => retry((n) => n + 1)}>Retry</button>}
      </div>
      {!m ? null : !m.count ? (
        <p>No dated prompts available.</p>
      ) : (
        <>
          <div className={s.links}>
            <strong>{m.count.toLocaleString("en-US")} prompts</strong>
            {m.harnesses.map((h) => (
              <span key={h.name}>
                <i style={{ background: identityColor(h.name) }} />
                {h.name}
              </span>
            ))}
          </div>
          <River
            m={m}
            choose={(i) => (location.hash = "eras/" + m.periods[i].key)}
          />
          <nav>
            {Object.entries(tabs).map(([key, label]) => (
              <a
                key={key}
                href={"#" + key}
                aria-current={key === tab ? "page" : undefined}
              >
                {label}
              </a>
            ))}
          </nav>
          <Rooms key={tab} tab={tab} id={id} m={m} />
        </>
      )}
    </div>
  );
}
