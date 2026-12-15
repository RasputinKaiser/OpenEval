"use client";
import EvidenceTrail from "./EvidenceTrail";
import { useState } from "react";
import {
  ArrowUpRight,
  ArrowRight,
  BookOpen,
  History,
  Layers3,
} from "lucide-react";
import { identityColor } from "@/lib/identity-color";
import type { AtlasParams, AtlasReport } from "@/lib/atlas/query";
import { Bookmark } from "./Shelf";
import s from "./chronicle.module.css";
type Tree = NonNullable<AtlasReport["tree"]>;
type Point = NonNullable<Tree["book"]>["chapters"][number]["anchor"];
const date = (at: number) => new Date(at).toISOString().slice(0, 10);
const month = (m: string) =>
  new Date(m + "-01T00:00Z").toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
function Witness({ item, save = false }: { item: Point; save?: boolean }) {
  return (
    <div className={s.witness}>
      <a href={item.href} target="_blank" rel="noreferrer">
        <i style={{ background: identityColor(item.source) }} />
        {item.source} · {date(item.at)} <ArrowUpRight size={15} />
      </a>
      <blockquote>{item.text}</blockquote>
      {save && <Bookmark id={item.id} />}
    </div>
  );
}
function CompareLink({ a, b }: { a: Point; b: Point }) {
  return (
    <a
      href={"/studio#compare?" + new URLSearchParams({ a: a.href, b: b.href })}
    >
      Compare transcripts <ArrowRight size={15} />
    </a>
  );
}
const verbs = {
  Request: "you asked for a change",
  Problem: "your prompt mentioned a problem",
  Verification: "you brought up verification",
  Revision: "you used revision language",
  Discussion: "you discussed the topic",
};
export default function Chronicle({
  tree,
  view,
  change,
}: {
  tree: Tree;
  view: string;
  change: (v: AtlasParams) => void;
}) {
  const book = tree.book!,
    bio = view === "biography";
  const project = tree.projects.find((x) => x.id === tree.family);
  const [filter, set] = useState("all"),
    [query, search] = useState(""),
    [limit, more] = useState(8);
  const [active, select] = useState("");
  const [thread, follow] = useState("");
  const story = book.threads.find((x) => x.topic === thread) ?? book.threads[0];
  const chapters = book.chapters;
  const current = chapters.find((x) => x.month === active) ?? chapters[0];
  const peak = Math.max(1, ...chapters.map((x) => x.n));
  const returns = book.returns.filter(
    (x) =>
      (filter === "all" ||
        (filter === "repeat" && x.problems >= 2) ||
        (filter === "across" && x.projects.length > 1) ||
        (filter === "gap" && x.gap >= 60)) &&
      [x.word, ...x.shared, ...x.projects]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const trace = (term: string) =>
    change({
      view: "graph",
      feature: term,
      group: tree.family,
      deep: true,
      semantic: false,
      month: "",
      branch: "",
    });
  return (
    <div className={s.story}>
      <div className={s.switches}>
        <a href="/studio">← Research studio</a>
        <button
          aria-pressed={bio}
          onClick={() => change({ view: "biography", group: tree.family })}
        >
          <BookOpen size={16} />
          Biography
        </button>
        <button
          aria-pressed={!bio}
          onClick={() => change({ view: "archaeology", group: "" })}
        >
          <History size={16} />
          Returning ideas
        </button>
        <select
          aria-label="Choose a project"
          value={tree.family ?? ""}
          onChange={(e) => {
            select("");
            change({ group: e.target.value });
          }}
        >
          {!bio && <option value="">Across projects</option>}
          {tree.projects.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} · {g.chats}
            </option>
          ))}
        </select>
      </div>
      <div className={s.cover}>
        <div className={s.kicker}>
          {bio ? "Project biography" : "Personal archaeology"} /{" "}
          {book.count.toLocaleString()} distinct prompts
        </div>
        <h2>{project?.name ?? "Ideas that came back"}</h2>
        {book.first != null && book.last != null && (
          <p>
            {date(book.first)} — {date(book.last)} · {chapters.length} observed
            months
          </p>
        )}
        <div className={s.months}>
          {chapters.map((c) => (
            <button
              key={c.month}
              title={month(c.month) + " · " + c.n}
              aria-pressed={bio && current === c}
              onClick={() => {
                select(c.month);
                if (!bio) change({ view: "biography", group: tree.family });
              }}
            >
              <small>{c.n}</small>
              <span style={{ height: Math.max(4, (c.n * 80) / peak) }}>
                {c.mix.map((x) => (
                  <i
                    key={x.source}
                    title={x.source + " · " + x.n}
                    style={{ background: identityColor(x.source), flex: x.n }}
                  />
                ))}
              </span>
              {month(c.month).slice(0, 3)}
            </button>
          ))}
        </div>
        <small>
          Height shows distinct prompts. Colors show each harness’s share.
          Wording cues cannot establish completion.
        </small>
      </div>
      {bio && story && (
        <section className={s.essay}>
          <div className={s.kicker}>
            Across chapters / {story.n} prompts mentioning {story.topic}
          </div>
          <h2>
            {story.topic} over {story.days} {story.days === 1 ? "day" : "days"}
          </h2>
          <div className={s.switches}>
            {book.threads.map((t) => (
              <button
                key={t.topic}
                aria-pressed={story === t}
                onClick={() => follow(t.topic)}
              >
                {t.topic}
              </button>
            ))}
          </div>
          <EvidenceTrail key={story.points[0].id+story.topic} story={story}/>
          {story.points.map((item, i) => (
            <div className={s.leaf} key={item.id}>
              <a
                href={item.href}
                target="_blank"
                rel="noreferrer"
                style={{ borderColor: identityColor(item.source) }}
              >
                {date(item.at)} · {item.source} ↗
              </a>
              <p>
                {i === 0
                  ? "In the earliest matching prompt"
                  : i === story.points.length - 1
                    ? "In the latest recorded mention"
                    : "Later in the thread"}
                , {verbs[item.kind as keyof typeof verbs]}. <q>{item.quote}</q>
              </p>
            </div>
          ))}
          <div className={s.switches}>
            <CompareLink a={story.points[0]} b={story.points.at(-1)!} />
            <button onClick={() => trace(story.topic)}>
              Explore feature lifetime ↗
            </button>
          </div>
          <small>
            Linked by shared wording
            {story.shared.length
              ? ", including " + story.shared.slice(0, 3).join(", ")
              : ""}
            . Open the dated excerpts to check context.
          </small>
        </section>
      )}
      {book.workers.length > 0 && (
        <details className={s.delegated}>
          <summary>
            Separate worker activity ·{" "}
            {book.workers.map((x) => x.source + " " + x.count).join(" / ")}
          </summary>
          <p>
            These prompts look like delegated tasks or coordinator notices. They
            are excluded from the personal chapters.
          </p>
          {book.workers.map((x) => (
            <div key={x.source}>
              <strong>
                {x.chats} chats · {x.count} worker cues
              </strong>
              <Witness item={x.sample} />
            </div>
          ))}
        </details>
      )}
      {bio && current ? (
        <div className={s.openBook}>
          <div className={s.toc}>
            <strong>Chapters</strong>
            {chapters.map((c, i) => (
              <button
                key={c.month}
                onClick={() => select(c.month)}
                aria-pressed={current === c}
              >
                {String(i + 1).padStart(2, "0")} · {month(c.month)}
                <b>{c.headline}</b>
              </button>
            ))}
          </div>
          <div>
            <div className={s.kicker}>
              Chapter {chapters.indexOf(current) + 1} · {month(current.month)}
            </div>
            <h2>{current.headline}</h2>
            <p>{current.narrative}</p>
            <div className={s.switches}>
              {current.topics.map((x) => (
                <button key={x} onClick={() => trace(x)}>
                  {x} ↗
                </button>
              ))}
            </div>
            <Witness item={current.anchor} save />
            {current.events
              .filter((x) => x.id !== current.anchor.id)
              .map((x) => (
                <details key={x.id}>
                  <summary>
                    {date(x.at)} · {x.kind} · {x.source}
                  </summary>
                  <Witness item={x} save />
                </details>
              ))}
            {chapters.indexOf(current) < chapters.length - 1 && (
              <button
                onClick={() =>
                  select(chapters[chapters.indexOf(current) + 1].month)
                }
              >
                Next chapter →
              </button>
            )}
          </div>
        </div>
      ) : bio ? (
        <p>No qualifying prompts for this project.</p>
      ) : (
        <>
          <h2>Threads across time</h2>
          <p>
            Strongest repeated terms across different chats, at least seven days
            apart. Gaps describe the sampled history. A shared term can have
            different meanings.
          </p>
          <div className={s.switches}>
            {[
              ["all", "All"],
              ["across", "Cross-project"],
              ["repeat", "Repeated problems"],
              ["gap", "60+ days"],
            ].map(([k, v]) => (
              <button
                key={k}
                aria-pressed={filter === k}
                onClick={() => set(k)}
              >
                {v}
              </button>
            ))}
            <input
              placeholder="Find a word or project"
              aria-label="Filter returning ideas"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          {!returns.length && <p>No recurring terms in this selection.</p>}
          {returns.slice(0, limit).map((x) => (
            <article key={x.word}>
              <div className={s.kicker}>
                <Layers3 size={14} /> {x.n} prompts · {x.problems} problem cues
                · {x.gap} days apart
              </div>
              <h2>{x.word}</h2>
              <p>{x.projects.slice(0, 6).join(" / ")}</p>
              <div className={s.pair}>
                <Witness item={x.a} save />
                <ArrowRight />
                <Witness item={x.b} save />
              </div>
              <div className={s.switches}>
                <CompareLink a={x.a} b={x.b} />
                {x.shared.slice(0, 5).map((w) => (
                  <button key={w} onClick={() => trace(w)}>
                    Trace {w} ↗
                  </button>
                ))}
              </div>
            </article>
          ))}
          {returns.length > limit && (
            <button onClick={() => more(limit + 8)}>Show more</button>
          )}
        </>
      )}
    </div>
  );
}
