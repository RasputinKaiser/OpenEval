"use client";
import {
  ResearchViews,
  ResearchError,
  useResearchRoute,
  useResearch,
} from "@/components/ResearchViews";
import { routeFor } from "@/components/research-routes";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ArrowRight,
  Pause,
  Play,
  ChevronLeft,
  ChevronRight,
  Search,
  ArrowLeftRight,
} from "lucide-react";
import { investigate } from "@/components/reading-library";
import { Collect } from "@/app/research/Notebook";
import { identityColor } from "@/lib/identity-color";
import type { LabParams } from "@/lib/atlas/revisions";
import type { lab } from "@/lib/atlas/lab";
import s from "./atlas.module.css";

const modes = {
  ideas: "Recurring ideas",
  rebuild: "Feature history",
  bridges: "Lineage",
  types: "Type graph",
  film: "Documentary",
};
type Mode = keyof typeof modes;
type State = LabParams & { lens: Mode; peerFile?: string };
type Data = ReturnType<typeof lab>;
type Journey = NonNullable<Data["journey"]>;
type Story = NonNullable<Journey["story"]>;
type EventRow = Story["events"][number];
type Props = { d: Data; p: State };
const date = (at: number) => new Date(at).toISOString().slice(0, 10);
const short = (id: string) => id.slice(0, 8);
const base = (p: LabParams) => ({ group: p.group, repoId: p.repoId });
const { url, go } = routeFor("inventions");
const source = (p: LabParams, rev: string, fileRef: string, line?: number) =>
  url({ ...base(p), lens: "git", rev, fileRef, line }, "lab");
function Quote({ hit }: { hit: Story["quotes"][number] }) {
  return (
    <blockquote>
      <div className={s.row}>
        <i style={{ background: identityColor(hit.source) }} />
        <b>{hit.source}</b>
        <small>
          {hit.role} · {date(hit.at)}
        </small>
      </div>
      <p>{hit.text}</p>
      <a href={hit.href}>
        Read turn {hit.turn} <ArrowUpRight size={15} />
      </a>
    </blockquote>
  );
}
function Neighbors({ a, p }: { a: NonNullable<Data["atlas"]>; p: State }) {
  const data = a.related;
  if (!data) return null;
  return (
    <section className={s.arc}>
      <h3>Related ideas in different words</h3>
      <p>
        {data.compared
          ? "Local word vectors compared " +
            data.compared.toLocaleString() +
            " of " +
            data.available.toLocaleString() +
            " other prompts. Suggestions are separate from exact mentions."
          : "No comparable local vectors available for this search."}
      </p>
      {data.compared > 0 && !data.items.length && (
        <p>No other prompt crossed the similarity threshold.</p>
      )}
      {data.items.map((x) => (
        <details key={x.hit.href}>
          <summary>
            {x.name} · {date(x.hit.at)} · {x.similarity.toFixed(2)} cosine
            similarity
          </summary>
          <Quote hit={x.hit} />
          <a href={investigate(x.hit.href, p.feature, x.id)}>
            Investigate alongside source →
          </a>
        </details>
      ))}
    </section>
  );
}
function Atlas({ d, p }: Props) {
  const a = d.atlas!;
  const saved = new URLSearchParams(location.hash.split("?")[1]);
  const [order, sort] = useState(saved.get("by") || "rank");
  const [chosen, choose] = useState(saved.get("topic") || "");
  function selectTopic(name: string, by = order) {
    choose(name);
    sort(by);
    const next = new URLSearchParams(location.hash.split("?")[1]);
    if (name) next.set("topic", name);
    else next.delete("topic");
    next.set("by", by);
    window.history.replaceState(window.history.state, "", "#ideas?" + next);
  }
  const all = [...a.items];
  if (order === "gap") all.sort((x, y) => y.gap - x.gap);
  if (order === "projects")
    all.sort((x, y) => y.projects.length - x.projects.length);
  if (order === "recent") all.sort((x, y) => y.last - x.last);
  const id = Math.max(
    0,
    all.findIndex((x) => x.name === chosen),
  );
  const idea = all[id];
  if (!idea)
    return (
      <div>
        <p>
          No exact mentions in this sample.{" "}
          <a href="/inventions#ideas">Browse all projects</a>
        </p>
        <Neighbors a={a} p={p} />
      </div>
    );
  const times = idea.samples;
  const phases = [
    { title: "First mention", at: idea.first },
    ...(idea.gap > 0
      ? [{ title: "After " + idea.gap + " days", at: idea.gapEnd }]
      : []),
    { title: "Latest mention", at: idea.last },
  ].filter((x, i, arr) => arr.findIndex((y) => y.at === x.at) === i);
  const projectName = (t: (typeof times)[number]) =>
    idea.projects.find((x) => x.id === t.id)?.name;
  const first = times[0],
    last = times.at(-1)!;

  const span = Math.max(1, idea.last - idea.first);
  const percent = (time: number) => 4 + (92 * (time - idea.first)) / span;
  const link = url({ ...p, feature: idea.name });
  return (
    <>
      <div className={s.summary}>
        {a.total.toLocaleString()}{" "}
        {p.feature ? "matching topics" : "recurring phrases"} in{" "}
        {a.read.toLocaleString()} sampled prompts.{" "}
        {p.feature
          ? "Showing up to 40 examples."
          : "Suggestions repeat across chats on different days. They may reflect recurring tasks."}
      </div>
      <div className={s.layout}>
        <aside>
          <div className={s.row}>
            <b>Explore</b>
            <select
              aria-label="Order ideas"
              value={order}
              onChange={(e) => {
                selectTopic("", e.target.value);
              }}
            >
              <option value="rank">Suggested</option>
              <option value="gap">Longest gap</option>
              <option value="projects">Most projects</option>
              <option value="recent">Recent</option>
            </select>
          </div>
          <div className={s.list}>
            {all.map((x, i) => (
              <button
                key={x.name}
                aria-pressed={i === id}
                onClick={() => selectTopic(x.name)}
              >
                <b>{x.name}</b>
                <small>
                  {x.chats} chats · {x.gap}d gap
                </small>
              </button>
            ))}
          </div>
          {a.total > all.length && (
            <small>
              Top {all.length} shown. Search for another phrase above.
            </small>
          )}
        </aside>
        <article>
          <div className={s.row}>
            <h2>{idea.name}</h2>
            <Collect href={link} title={idea.name} />
          </div>
          <p>
            {idea.count} {idea.count === 1 ? "mention" : "mentions"} across{" "}
            {idea.chats} {idea.chats === 1 ? "chat" : "chats"} and{" "}
            {idea.projects.length}{" "}
            {idea.projects.length === 1 ? "project" : "projects"}.{" "}
            {idea.gap > 0 &&
              "The longest gap between sampled mentions was " +
                idea.gap +
                " days."}
          </p>
          <section className={s.chart}>
            <div className={s.row}>
              <small>{date(idea.first)}</small>
              <small>{date(idea.last)}</small>
            </div>
            <div className={s.lanes}>
              {idea.projects.map((x, i) => (
                <div key={x.id}>
                  <a
                    href={url({
                      lens: "rebuild",
                      group: x.id,
                      feature: idea.name,
                    })}
                  >
                    {x.name} <ArrowUpRight size={14} />
                  </a>
                  <svg
                    viewBox="0 0 600 30"
                    preserveAspectRatio="none"
                    aria-label={x.name + " · " + x.count + " mentions"}
                    role="img"
                  >
                    <path
                      d="M 0 15 H600"
                      stroke="#486364"
                      strokeDasharray="3 4"
                    />
                    {x.dates.map((at, n) => (
                      <path
                        key={n}
                        d={"M" + percent(at) * 6 + " 4 v22"}
                        stroke={
                          ["#8ed6c4", "#f7b574", "#bdb4ff", "#8cc8ee"][i % 4]
                        }
                        strokeWidth="5"
                        strokeLinecap="round"
                      >
                        <title>{date(at)}</title>
                      </path>
                    ))}
                  </svg>
                </div>
              ))}
            </div>
            <small>One mark per mention · up to 120 per project</small>
          </section>
          <section className={s.arc} aria-label="Idea chronology">
            <h3>How it resurfaced</h3>
            <p>
              The earliest sampled mention came from {projectName(first)} in{" "}
              {first.source} on {date(first.at)}.
              {first.at !== last.at && (
                <>
                  {" "}
                  The latest appeared{" "}
                  {first.id === last.id
                    ? "in the same project"
                    : "in " + projectName(last)}
                  {first.source === last.source ? "" : " via " + last.source} on{" "}
                  {date(last.at)}.
                </>
              )}
            </p>
            <div className={s.stops}>
              {phases.map((x) => {
                const t = times.find((t) => t.at === x.at)!;
                return (
                  <button
                    key={x.at}
                    onClick={() => {
                      const el = document.getElementById("mention-" + x.at);
                      el?.focus({ preventScroll: true });
                      el?.scrollIntoView({ block: "center" });
                    }}
                  >
                    <i style={{ background: identityColor(t.source) }} />
                    <small>{date(x.at)}</small>
                    <b>{x.title}</b>
                    <span>{projectName(t)} ↓</span>
                  </button>
                );
              })}
            </div>
          </section>
          <div className={s.row}>
            <h3>In your words</h3>
            <a href={link}>Focus on this phrase</a>
          </div>
          {times.map((t, i) => (
            <div
              className={s.entry}
              key={t.href + i}
              tabIndex={-1}
              id={
                times.findIndex((x) => x.at === t.at) === i
                  ? "mention-" + t.at
                  : undefined
              }
            >
              {t.at === idea.gapEnd && idea.gap > 0 && (
                <small className={s.gap}>
                  After {idea.gap} days without another sampled mention ·{" "}
                  {date(idea.gapStart)} → {date(idea.gapEnd)}
                </small>
              )}
              <a
                href={url({ lens: "rebuild", group: t.id, feature: idea.name })}
              >
                {idea.projects.find((x) => x.id === t.id)?.name} · Find related
                code →
              </a>
              <Quote hit={t} />
              <a href={investigate(t.href, idea.name, t.id)}>
                Investigate this turn →
              </a>
            </div>
          ))}
          <Neighbors a={a} p={p} />
        </article>
      </div>
    </>
  );
}
const kinds: Record<string, string> = {
  A: "Added",
  D: "Removed",
  R: "Renamed",
  M: "Edited",
  T: "Changed type",
};
function Moment({ x, p }: { x: EventRow; p: State }) {
  const rev = x.kind === "D" ? x.parent : x.sha;
  return (
    <div className={s.columns}>
      <div>
        <small>
          {date(x.at)} UTC · {short(x.sha)}
        </small>
        <h3>{x.title || short(x.sha)}</h3>
        {x.file && (
          <>
            <a href={source(p, rev, x.file, x.line)}>
              {kinds[x.kind || ""]} · {x.file} ↗
            </a>
            {x.before && <pre className={s.before}>{x.before}</pre>}
            {x.after && <pre className={s.after}>{x.after}</pre>}
            {!x.before && !x.after && (
              <p>No changed lines available in this preview.</p>
            )}
          </>
        )}
        <div className={s.links}>
          <a
            href={url(
              { ...base(p), lens: "replay", rev: x.sha, fileRef: x.file },
              "chronicle",
            )}
          >
            Replay commit
          </a>
          {x.file && (
            <a href={url({ ...base(p), lens: "bridges", fileRef: x.file })}>
              Find relatives
            </a>
          )}
        </div>
      </div>
      <div>
        <h3>Related conversation</h3>
        {!x.links.length && (
          <p>No specific reference found in the sampled turns.</p>
        )}
        {x.links.map((t) => (
          <div key={t.href}>
            <small>
              {t.at > x.at + 999 ? "Later mention" : "Earlier or same second"} ·{" "}
              {t.why.slice(0, 3).join(", ")}
            </small>
            <Quote hit={t} />
          </div>
        ))}
      </div>
    </div>
  );
}
function StoryView({ story: r, p }: { story: Story; p: State }) {
  const film = p.lens === "film";
  const [i, set] = useState(
    Math.max(
      0,
      r.events.findIndex((x) => x.sha === p.rev),
    ),
  );
  const [playing, play] = useState(false),
    [speed, rate] = useState(8);
  const x = r.events[i];
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (i < r.events.length - 1) set(i + 1);
      else play(false);
    }, speed * 1000);
    return () => clearTimeout(timer);
  }, [i, playing, r.events.length, speed]);
  const jump = (n: number) => {
    set(n);
    play(false);
  };
  const max = Math.max(1, ...r.events.map((x) => x.files));
  const title = r.anchor || p.feature || "Project history";
  return (
    <>
      <div className={s.row}>
        <h2>{title}</h2>
        <a
          href={url({
            ...p,
            lens: film ? "rebuild" : "film",
            rev: x?.sha,
            fileRef: r.anchor,
          })}
        >
          {film ? "Inspect files" : "Watch documentary"}{" "}
          <ArrowRight size={16} />
        </a>
      </div>
      <p>
        {r.primary.toLocaleString()} matching commits ·{" "}
        {r.references.toLocaleString()} related mentions.{" "}
        {r.primary > 48
          ? "Showing " + r.events.length + " sampled commits. "
          : ""}
        {r.anchor
          ? "Following the selected path."
          : r.viaCitation
            ? "No direct Git match. Showing files cited in matching turns."
            : "Matches use paths and commit titles."}
      </p>
      {!!r.events.length && (
        <div className={s.links}>
          <label>
            Jump to a commit
            <select value={i} onChange={(e) => jump(+e.target.value)}>
              {r.events.map((e, n) => (
                <option key={e.sha} value={n}>
                  {date(e.at)} · {e.title.slice(0, 75)}
                </option>
              ))}
            </select>
          </label>
          <a
            href={url({
              ...base(p),
              lens: "types",
              rev: x.sha,
              fileRef: x.kind === "D" ? undefined : x.file,
            })}
          >
            Dependencies at this point ↗
          </a>
        </div>
      )}
      {!film && !!r.suggestions.length && (
        <details>
          <summary>
            Explore removed files · {r.suggestions.length} examples
          </summary>
          <div className={s.paths}>
            {r.suggestions.map((y) => (
              <a
                key={y.file}
                href={url({ ...base(p), lens: "rebuild", fileRef: y.file })}
              >
                {date(y.at)} · {y.file}
              </a>
            ))}
          </div>
        </details>
      )}
      {x ? (
        <>
          <section className={s.chart}>
            <div className={s.row}>
              <small>{date(r.events[0].at)}</small>
              <small>
                {i + 1} / {r.events.length} commits
              </small>
              <small>{date(r.events.at(-1)!.at)}</small>
            </div>
            <div className={s.bars}>
              {r.events.map((e, n) => (
                <button
                  key={e.sha}
                  aria-label={date(e.at) + " " + e.title}
                  aria-pressed={n === i}
                  title={e.title + " · " + e.files + " files"}
                  onClick={() => jump(n)}
                >
                  <span
                    style={{ height: 10 + 62 * Math.sqrt(e.files / max) }}
                  />
                  <i
                    style={{
                      background: e.links.length
                        ? identityColor(e.links[0].source)
                        : "transparent",
                    }}
                  />
                </button>
              ))}
            </div>
            <div className={s.transport}>
              <button
                disabled={i === 0}
                aria-label="Previous moment"
                onClick={() => jump(i - 1)}
              >
                <ChevronLeft />
              </button>
              {film && (
                <button
                  aria-label={playing ? "Pause" : "Play"}
                  onClick={() => {
                    if (i === r.events.length - 1) set(0);
                    play(!playing);
                  }}
                >
                  {playing ? <Pause /> : <Play />}
                </button>
              )}
              <button
                disabled={i === r.events.length - 1}
                aria-label="Next moment"
                onClick={() => jump(i + 1)}
              >
                <ChevronRight />
              </button>
              <input
                aria-label="Moment"
                type="range"
                min={0}
                max={r.events.length - 1}
                value={i}
                onChange={(e) => jump(+e.target.value)}
              />
              {film && (
                <select
                  aria-label="Seconds per moment"
                  value={speed}
                  onChange={(e) => rate(+e.target.value)}
                >
                  {[4, 8, 15, 30].map((x) => (
                    <option key={x} value={x}>
                      {x}s
                    </option>
                  ))}
                </select>
              )}
            </div>
            <small>
              Files per commit · square-root scale · dots mark the top
              conversation match
            </small>
            {film && (
              <div className={s.scene}>
                <small>
                  {date(x.at)} · {x.files} changed{" "}
                  {x.files === 1 ? "file" : "files"}
                </small>
                <h2>{x.title || short(x.sha)}</h2>
                <p>
                  {i > 0
                    ? Math.floor(
                        Math.abs(x.at - r.events[i - 1].at) / 86400000,
                      ) + " days between these moments. "
                    : ""}
                  {x.added} added · {x.removed} removed · {x.moved} renamed.
                </p>
                {x.links[0] && (
                  <p>
                    {x.links[0].source} ·{" "}
                    {x.links[0].at > x.at + 999 ? "After" : "By"} this commit
                  </p>
                )}
              </div>
            )}
          </section>
          <div className={s.row}>
            <a href={url({ ...p, rev: x.sha, fileRef: r.anchor })}>
              Link to this moment
            </a>
            <Collect
              href={url({ ...p, rev: x.sha, fileRef: r.anchor })}
              title={x.title || title}
            />
          </div>
          <Moment x={x} p={p} />
        </>
      ) : (
        <p>
          No matching commit found. Search a shorter phrase or select a removed
          file.
        </p>
      )}
      {!film && (
        <div className={s.columns}>
          <div>
            <h3>Files in this history</h3>
            <p>
              Companions changed in the same commits. Their role is unverified.
            </p>
            <div className={s.paths}>
              {r.paths.map((y) => (
                <a
                  key={y.file}
                  href={url({ ...base(p), lens: "rebuild", fileRef: y.file })}
                >
                  {y.file}
                  <small>
                    {y.mentions
                      ? y.mentions + " matching turns"
                      : y.direct
                        ? "Path match"
                        : y.hits + " shared commits"}
                    {y.removed ? " · Removed" : ""}
                  </small>
                </a>
              ))}
            </div>
          </div>
          <div>
            <h3>Mention timeline</h3>
            <p>
              Text and filename references · up to 20 early and late examples.
            </p>
            <div className={s.scroll}>
              {r.quotes.map((x, n) => (
                <Quote key={n} hit={x} />
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
function Bridge({ p, d }: Props) {
  const l = d.journey?.lineage;
  const other = d.peers.find((x) => x.id === d.peerId);
  const [i, pick] = useState(
    Math.max(0, l?.items.findIndex((x) => x.source.file === p.peerFile) ?? 0),
  );
  if (!l || !other) return <p>Choose two available local Git checkouts.</p>;
  const a = l.anchor,
    b = l.items[i];
  const strands = b ? b.shared.length + b.rare.length : 0;
  function snippet(x: NonNullable<typeof a>, side: LabParams) {
    return (
      <div>
        <small>
          {x.removed ? "Before removal" : "At HEAD"} · {short(x.rev)}
        </small>
        <h3>{x.file}</h3>
        <pre>{x.preview}</pre>
        <div className={s.links}>
          <a href={source(side, x.rev, x.file, x.line)}>Inspect source ↗</a>
          <a href={url({ ...base(side), lens: "rebuild", fileRef: x.file })}>
            Feature history
          </a>
        </div>
      </div>
    );
  }
  return (
    <>
      <div className={s.row}>
        <h2>Compare implementations</h2>
        <button
          onClick={() =>
            go({
              lens: "bridges",
              group: other.group,
              repoId: other.id,
              peerId: p.repoId,
              fileRef: b?.source.file,
            })
          }
        >
          <ArrowLeftRight size={16} /> Reverse
        </button>
      </div>
      <p>
        Inspected {l.read} of {l.total} source paths here and {l.compared} of{" "}
        {l.available} there.{" "}
        {l.semantic
          ? "Local vector similarity and shared names inform the ranking."
          : "Ranked by shared names."}{" "}
        Similarity alone cannot establish a port.
      </p>
      {!!l.options.length && (
        <label>
          Starting file
          <select
            aria-label="Starting file"
            value={a?.file}
            onChange={(e) =>
              go({
                ...p,
                peerFile: undefined,
                peerId: other.id,
                fileRef: e.target.value,
              })
            }
          >
            {l.options.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      )}
      {!a || !b ? (
        <p>
          No comparable implementation found. Try a different file or search
          term.
        </p>
      ) : (
        <>
          <section className={s.ribbon}>
            <div>
              {d.repo?.name}
              <b>{a.file}</b>
            </div>
            <svg
              viewBox="0 0 240 90"
              role="img"
              aria-label={strands + " shared terms"}
            >
              {Array.from({ length: Math.max(1, strands) }, (_, n) => (
                <path
                  key={n}
                  fill="none"
                  stroke={n % 2 ? "#a7dacc" : "#e8ad7c"}
                  opacity=".85"
                  strokeWidth="2"
                  d={
                    "M0 " +
                    (8 + (74 * (n + 0.5)) / Math.max(1, strands)) +
                    " C90 45 150 45 240 " +
                    (82 - (74 * (n + 0.5)) / Math.max(1, strands))
                  }
                />
              ))}
            </svg>
            <div>
              {other.name}
              <b>{b.source.file}</b>
            </div>
          </section>
          <div className={s.layout}>
            <aside>
              <h3>Candidate files</h3>
              <div className={s.list}>
                {l.items.map((x, n) => (
                  <button
                    key={x.source.file}
                    aria-pressed={i === n}
                    onClick={() => pick(n)}
                  >
                    {x.source.file}
                    <small>
                      {x.shared.length + x.rare.length} shared terms ·{" "}
                      {x.exact.length} exact names
                    </small>
                  </button>
                ))}
              </div>
            </aside>
            <div>
              <div className={s.row}>
                <h3>Why these files</h3>
                <a
                  href={url({
                    ...p,
                    fileRef: a.file,
                    peerId: other.id,
                    peerFile: b.source.file,
                  })}
                >
                  Link to this pair
                </a>
              </div>
              {p.peerFile &&
                !l.items.some((x) => x.source.file === p.peerFile) && (
                  <p>
                    The linked file is outside the current results. Showing the
                    top match.
                  </p>
                )}
              <p>{b.shared.join(" · ") || "No shared declaration terms"}</p>
              {!!b.rare.length && (
                <p>Distinctive source terms · {b.rare.join(" · ")}</p>
              )}
              {!!b.exact.length && (
                <p>Exact declarations · {b.exact.join(", ")}</p>
              )}
              {!!b.similarity && (
                <small>Cosine similarity {b.similarity.toFixed(3)}</small>
              )}
              <div className={s.columns}>
                {snippet(a, p)}
                {snippet(b.source, { group: other.group, repoId: other.id })}
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
function Graph({ p, g }: { p: State; g: NonNullable<Journey["graph"]> }) {
  const [filter, set] = useState("");
  const links = g.links.filter((x) => !filter || x.kind === filter);
  return (
    <>
      <h2>Local dependencies</h2>
      <p>
        {g.read.toLocaleString()} / {g.total.toLocaleString()} files ·{" "}
        {g.edges.toLocaleString()} relationships{" "}
        {g.partial && "(limit reached)"} · {g.ambiguous} ambiguous references
        skipped. Static estimates use declarations, namespaces, imports and
        resource paths.
      </p>
      <label>
        Center on a file
        <select
          aria-label="Center on a file"
          value={g.file || ""}
          onChange={(e) => go({ ...p, fileRef: e.target.value })}
        >
          {[...new Set([...(g.file ? [g.file] : []), ...g.options])].map(
            (x) => (
              <option key={x}>{x}</option>
            ),
          )}
        </select>
      </label>
      {g.file ? (
        <>
          <div className={s.graph}>
            <small>
              {g.ns || "Local source"} · {short(g.rev)}
            </small>
            <h3>{g.file}</h3>
            <p>{g.types.join(" · ")}</p>
            <a href={source(p, g.rev, g.file)}>Inspect file ↗</a>
          </div>
          <div className={s.links}>
            {["", ...new Set(g.links.map((x) => x.kind))].map((k) => (
              <button
                key={k}
                aria-pressed={filter === k}
                onClick={() => set(k)}
              >
                {k || "All"} ·{" "}
                {g.links.filter((x) => !k || x.kind === k).length}
              </button>
            ))}
          </div>
          <p>
            Showing {links.length} of {g.degree} connections. Select a path to
            recenter.
          </p>
          <div className={s.columns}>
            {[true, false].map((incoming) => (
              <div key={String(incoming)}>
                <h3>{incoming ? "Points here" : "Points to"}</h3>
                {links
                  .filter((x) => (x.to === g.file) === incoming)
                  .map((x, i) => {
                    const file = incoming ? x.from : x.to;
                    return (
                      <a
                        className={s.edge}
                        key={i}
                        href={url({ ...p, fileRef: file })}
                      >
                        <small>
                          {x.kind} · {x.via}
                        </small>
                        {file}
                      </a>
                    );
                  })}
              </div>
            ))}
          </div>
        </>
      ) : (
        <p>No matching path or type. Try a shorter term.</p>
      )}
    </>
  );
}
function Panel({ state }: { state: State }) {
  const { data: d, retry } = useResearch(state);
  if (d === undefined)
    return <ResearchError retry={retry} reset="/inventions#ideas" />;
  if (!d) return <p role="status">Reading local history…</p>;
  const ideas = state.lens === "ideas";
  const p = ideas ? state : { ...state, group: d.group, repoId: d.repo?.id };
  const j = d.journey;
  return (
    <>
      <div className={s.tools}>
        <select
          aria-label="Project"
          value={p.group || ""}
          onChange={(e) =>
            go({ lens: p.lens, group: e.target.value, feature: p.feature })
          }
        >
          {ideas && <option value="">All projects</option>}
          {d.available.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        {!ideas && (
          <select
            aria-label="Checkout"
            value={d.repo?.id || ""}
            onChange={(e) =>
              go({
                lens: p.lens,
                group: d.group,
                feature: p.feature,
                repoId: e.target.value,
              })
            }
          >
            {!d.repo && <option value="">Select checkout</option>}
            {d.repos.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        )}
        {p.lens === "bridges" && (
          <select
            aria-label="Compare with"
            value={d.peerId}
            onChange={(e) =>
              go({ ...p, peerFile: undefined, peerId: e.target.value })
            }
          >
            {d.peers.map((x) => (
              <option key={x.id} value={x.id}>
                To {x.name}
              </option>
            ))}
          </select>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            go({
              ...base(p),
              lens: p.lens,
              peerId: p.peerId,
              feature: String(new FormData(e.currentTarget).get("q")).trim(),
            });
          }}
        >
          <input
            aria-label="Search"
            name="q"
            defaultValue={p.feature}
            maxLength={160}
            placeholder={
              ideas
                ? "Find a phrase in your prompts"
                : p.lens === "types"
                  ? "Type, namespace or path"
                  : "Feature or filename"
            }
          />
          <button>
            <Search size={16} />
            Search
          </button>
          {(p.feature || p.fileRef || p.rev) && (
            <a href={url({ ...base(p), lens: p.lens, peerId: p.peerId })}>
              Clear
            </a>
          )}
        </form>
      </div>
      {d.atlas ? (
        <Atlas d={d} p={p} />
      ) : !j ? (
        <p>
          Local Git history unavailable. Choose another project or checkout.
        </p>
      ) : j.story ? (
        <StoryView story={j.story} p={p} />
      ) : j.graph ? (
        <Graph g={j.graph} p={p} />
      ) : (
        <Bridge d={d} p={p} />
      )}
      <footer>
        <div className={s.links}>
          <a href={url({ ...base(p), lens: "lost" }, "chronicle")}>
            Lost implementations
          </a>
          <a
            href={url({ ...base(p), lens: "find", feature: p.feature }, "lab")}
          >
            Source explorer
          </a>
          <a href="/collection">Collection</a>
        </div>
        <p>
          {j && j.count.toLocaleString() + " first-parent commits read. "}Times
          in UTC. Local samples can miss older or unindexed work. Conversation
          links span the project group.
        </p>
      </footer>
    </>
  );
}
export default function Inventions() {
  const p = useResearchRoute(modes, "ideas");
  return (
    <div className={s.page}>
      <header className={s.row}>
        <h1>Invention atlas</h1>
      </header>
      <ResearchViews current="inventions" selection={p} />
      {p && (
        <>
          <nav aria-label="Invention views">
            {(Object.keys(modes) as Mode[]).map((k) => (
              <a
                aria-current={p.lens === k ? "page" : undefined}
                key={k}
                href={url({
                  ...base(p),
                  lens: k,
                  feature: k === "ideas" ? undefined : p.feature,
                  fileRef:
                    k === "rebuild" || k === "film" || k === "bridges"
                      ? p.fileRef
                      : undefined,
                })}
              >
                {modes[k]}
              </a>
            ))}
          </nav>
          <Panel state={p} key={JSON.stringify(p)} />
        </>
      )}
    </div>
  );
}
