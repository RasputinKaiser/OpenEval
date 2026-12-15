"use client";
import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  Orbit,
  ArrowUpRight,
  BookOpen,
  Activity,
  Columns2,
  Telescope,
  History,
  ChevronRight,
} from "lucide-react";
import type { AtlasReport } from "@/lib/atlas/query";
import { identityColor } from "@/lib/identity-color";
import Compare from "./Compare";
import s from "./studio.module.css";

type Timeline = NonNullable<NonNullable<AtlasReport["tree"]>["timeline"]>;
const day = 86400000;
const date = (at: number) => new Date(at).toISOString().slice(0, 10);
const modes = {
  history: "Project history",
  patterns: "Work patterns",
  feed: "For you",
  compare: "Workspace",
};
const icons = {
  history: Orbit,
  patterns: Activity,
  feed: History,
  compare: Columns2,
};
type Mode = keyof typeof modes;

function HarnessPath({ project }: { project: Timeline["projects"][number] }) {
  const lanes = project.sources.map((source) => {
    const days = project.days.filter((d) => d.source === source);
    return {
      source,
      first: days[0],
      last: days[days.length - 1],
      count: days.reduce((n, d) => n + d.n, 0),
    };
  });
  const zero = Math.floor(project.first / day);
  const length = Math.floor(project.last / day) - zero + 1;
  return (
    <section className={s.lanes}>
      <small>First to last observed prompt by harness · UTC</small>
      {lanes.map((l) => (
        <a
          key={l.source}
          href={l.first.href}
          title={
            date(l.first.at) +
            " – " +
            date(l.last.at) +
            " · Open earliest prompt"
          }
        >
          <span>{l.source}</span>
          <div>
            <i
              style={{
                left:
                  (100 * (Math.floor(l.first.at / day) - zero)) / length + "%",
                width:
                  (100 *
                    (Math.floor(l.last.at / day) -
                      Math.floor(l.first.at / day) +
                      1)) /
                    length +
                  "%",
                background: identityColor(l.source),
              }}
            />
          </div>
          <b>{l.count}</b>
        </a>
      ))}
      {project.days.length > 1 && (
        <a
          href={compareLink(
            project.days[0].href,
            project.days[project.days.length - 1].href,
          )}
        >
          Compare first and last active days <Columns2 size={15} />
        </a>
      )}
    </section>
  );
}

function MapView({ d }: { d: Timeline }) {
  const [needle, search] = useState(""),
    [scale, zoom] = useState(1),
    [selected, setSelected] = useState(""),
    [harness, filter] = useState("");
  const [event, view] =
    useState<Timeline["projects"][number]["days"][number]>();
  const viewport = useRef<HTMLDivElement>(null);
  const visible = d.projects.filter(
    (p) =>
      p.name.toLowerCase().includes(needle.toLowerCase()) &&
      (!harness || p.sources.includes(harness)),
  );
  useEffect(()=>{
    const sync=()=>setSelected(new URLSearchParams(location.hash.split("?")[1]).get("group")||"");
    sync();window.addEventListener("hashchange",sync);
    return ()=>window.removeEventListener("hashchange",sync);
  },[]);
  function pick(id:string){
    setSelected(id);
    location.hash="history?group="+encodeURIComponent(id);
  }
  const active = selected?visible.find((p) => p.id === selected):visible[0];
  const start = new Date(d.months[0] + "-01T00:00Z").getTime(),
    last = new Date(d.months.at(-1) + "-01T00:00Z");
  last.setUTCMonth(last.getUTCMonth() + 1);
  const end = last.getTime();
  const width = 820 * scale,
    x = (at: number) =>
      ((Math.floor((at - start) / day) * day) / (end - start)) * width;
  const months: number[] = [];
  for (
    let t = new Date(start);
    t.getTime() < end;
    t.setUTCMonth(t.getUTCMonth() + 1)
  )
    months.push(t.getTime());
  const sources = [...new Set(d.projects.flatMap((p) => p.sources))];
  return (
    <>
      <div className={s.toolbar}>
        <input
          value={needle}
          onChange={(e) => {
            search(e.target.value);
            view(undefined);
          }}
          placeholder="Filter projects"
          aria-label="Filter projects"
        />
        <select
          aria-label="Harness"
          value={harness}
          onChange={(e) => {
            filter(e.target.value);
            view(undefined);
          }}
        >
          <option value="">Every harness</option>
          {sources.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        <div className={s.zoom}>
          {[1, 2, 5].map((k) => (
            <button
              key={k}
              aria-pressed={scale === k}
              onClick={() => {
                zoom(k);
                requestAnimationFrame(() => {
                  if (viewport.current && active)
                    viewport.current.scrollLeft = (x(active.first) * k) / scale;
                });
              }}
            >
              {k === 1 ? "Overview" : k === 2 ? "Months" : "Days"}
            </button>
          ))}
        </div>
      </div>
      {!visible.length && <p>No projects match these filters.</p>}
      <div className={s.mapBox}>
        <div className={s.legend}>
          <b>
            {visible.length} project {visible.length === 1 ? "group" : "groups"}
          </b>
          {sources.map((n) => (
            <span key={n}>
              <i style={{ background: identityColor(n) }} />
              {n}
            </span>
          ))}
        </div>
        <div ref={viewport} className={s.scroller}>
          <div style={{ width: width + 176 }}>
            <div className={s.axis}>
              <strong>Project / UTC</strong>
              {months.map((t) => (
                <span style={{ left: x(t) + 176 }} key={t}>
                  {new Date(t).toLocaleDateString("en-US", {
                    timeZone: "UTC",
                    month: "short",
                    year: "2-digit",
                  })}
                </span>
              ))}
            </div>
            {visible.map((p) => (
              <div
                className={s.track}
                key={p.id}
                data-selected={p.id === active?.id}
              >
                <button
                  className={s.trackTitle}
                  aria-pressed={p === active}
                  onClick={() => {
                    pick(p.id);
                    view(undefined);
                  }}
                >
                  {p.name}
                  <small>{p.n.toLocaleString()}</small>
                </button>
                <svg
                  width={width}
                  height={56}
                  aria-label={p.name + " prompt dates"}
                >
                  {months.map((t) => (
                    <path
                      key={t}
                      d={`M${x(t)} 0v56`}
                      stroke="currentColor"
                      opacity=".11"
                    />
                  ))}
                  {p.days.map((e, i) => {
                    const color = identityColor(e.source),
                      h = Math.min(38, 7 + Math.sqrt(e.n) * 6);
                    const lane = p.sources.indexOf(e.source),
                      y = 28 + (lane - (p.sources.length - 1) / 2) * 6;
                    return (
                      <g
                        key={i}
                        className={s.mark}
                        transform={`translate(${x(e.at) + 1} ${y})`}
                        opacity={!harness || harness === e.source ? 1 : 0.09}
                        tabIndex={p === active ? 0 : -1}
                        role="button"
                        aria-label={
                          p.name +
                          " " +
                          date(e.at) +
                          " " +
                          e.source +
                          " " +
                          e.n +
                          " prompts"
                        }
                        onFocus={() => {
                          pick(p.id);
                          view(e);
                        }}
                        onClick={() => {
                          pick(p.id);
                          view(e);
                        }}
                        onKeyDown={(ev) => {
                          if (ev.key === "Enter") {
                            pick(p.id);
                            view(e);
                          }
                        }}
                      >
                        <title>
                          {date(e.at)} · {e.source} · {e.n} prompts
                        </title>
                        <rect
                          x={0}
                          y={-h / 2}
                          width={Math.max(2, scale * 2.5)}
                          height={h}
                          rx={2}
                          fill={color}
                        />
                        {e.issues > 0 && (
                          <circle
                            cy={-h / 2 - 4}
                            r={1.8}
                            fill="var(--color-fg)"
                          />
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>
            ))}
          </div>
        </div>
        <p>
          Each mark shows a day of recorded prompts. Height tracks volume. A dot
          marks problem wording. Choose a project or a day to inspect it.
        </p>
      </div>
      {selected&&!active && <p role="status">This project is outside the visible history. <a href="#history">Clear selection</a></p>}
      {active && (
        <>
          <section className={s.inspector}>
            <div>
              <small>
                {date(active.first)} — {date(active.last)}
              </small>
              <h2>{active.name}</h2>
              <p>
                {active.n} prompts across {active.sources.join(", ")}
              </p>
              <Link href={"/atlas#biography/" + active.id}>
                Read biography <ArrowUpRight size={15} />
              </Link>
            </div>
            <div>
              {event ? (
                <>
                  <small>
                    {date(event.at)} · {event.source}
                  </small>
                  <h3>
                    {event.n} prompts · {event.issues} problem cues
                  </h3>
                  <Link href={event.href}>Open first prompt ↗</Link>
                </>
              ) : (
                <>
                  <small>Also active on the same days</small>
                  <div className={s.chips}>
                    {active.peers.map((q) => (
                      <button
                        key={q.id}
                        onClick={() => {
                          search("");
                          filter("");
                          pick(q.id);
                          requestAnimationFrame(() =>
                            viewport.current
                              ?.querySelector('[data-selected="true"]')
                              ?.scrollIntoView({ block: "nearest" }),
                          );
                        }}
                      >
                        {q.name} · {q.days}d
                      </button>
                    ))}
                  </div>
                  {!active.peers.length && <p>No recorded overlap.</p>}
                </>
              )}
            </div>
          </section>
          <HarnessPath project={active} />
        </>
      )}
    </>
  );
}

function Patterns({ d }: { d: Timeline }) {
  const [selected, choose] = useState(0),
    h = d.habits[selected];
  return (
    <>
      <p>
        Wording signals in {d.count.toLocaleString()} eligible prompts. Rates
        use each month’s recorded prompts. A request for a test says nothing
        about whether it passed.
      </p>
      <div className={s.matrix}>
        <table>
          <thead>
            <tr>
              <th>Signal</th>
              {d.months.map((m) => (
                <th key={m}>{m.slice(2)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {d.habits.map((row, i) => (
              <tr key={row.name}>
                <th>
                  <button
                    aria-pressed={i === selected}
                    onClick={() => choose(i)}
                  >
                    {row.name} · {row.n}
                  </button>
                </th>
                {row.counts.map((n, j) => (
                  <td
                    key={j}
                    title={n + " of " + d.denominator[j]}
                    style={{
                      background: `color-mix(in srgb,var(--color-accent) ${Math.min(65, (350 * n) / d.denominator[j])}%,var(--color-bg-elev))`,
                    }}
                  >
                    {((100 * n) / d.denominator[j]).toFixed(1)}%
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>{h.name}</h2>
      <p>{h.projects.length} project groups · excerpts in date order</p>
      <div className={s.cards}>
        {h.samples.map((t) => (
          <article key={t.id}>
            <small>
              {date(t.at)} · {t.source}
            </small>
            <blockquote>{t.text}</blockquote>
            <a href={t.href}>Read turn ↗</a>
          </article>
        ))}
      </div>
    </>
  );
}
function Feed({ d }: { d: Timeline }) {
  const [offset, move] = useState(0);
  const [seed, tick] = useState(() => Math.floor(Date.now() / day));
  useEffect(() => {
    const timer = setInterval(() => tick(Math.floor(Date.now() / day)), 60000);
    return () => clearInterval(timer);
  }, []);
  const cards = d.feed
    .map((_, i) => d.feed[(seed + offset + i) % d.feed.length])
    .slice(0, 6);
  return (
    <>
      <div className={s.toolbar}>
        <p>
          Older prompts sharing language with your last 30 days. Selections
          rotate daily.
        </p>
        <button disabled={d.feed.length <= 6} onClick={() => move(offset + 6)}>
          Show more <ChevronRight size={14} />
        </button>
      </div>
      {!cards.length && <p>No qualifying matches yet.</p>}
      {cards.map((c) => (
        <article className={s.returning} key={c.then.id}>
          <small>
            {c.name} · {c.gap} days apart
          </small>
          <h2>{c.shared.slice(0, 3).join(" / ")}</h2>
          <div className={s.pair}>
            {[c.then, c.recent].map((t) => (
              <div key={t.id}>
                <small>
                  {date(t.at)} · {t.source}
                </small>
                <blockquote>{t.text}</blockquote>
                <a href={t.href}>Read turn ↗</a>
              </div>
            ))}
          </div>
          <a href={compareLink(c.then.href, c.recent.href)}>
            Compare transcripts <Columns2 size={15} />
          </a>
        </article>
      ))}
    </>
  );
}
function compareLink(a: string, b: string) {
  return "#compare?" + new URLSearchParams({ a, b });
}
export default function Studio() {
  const [mode, set] = useState<Mode>("history"),
    [d, load] = useState<Timeline>(),
    [failed, fail] = useState(false),
    [ready, init] = useState(false);
  useEffect(() => {
    function restore() {
      const key = location.hash.slice(1).split("?")[0];
      set(Object.hasOwn(modes, key) ? (key as Mode) : "history");
      if (key === "compare") window.scrollTo(0, 0);
      init(true);
    }
    restore();
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, []);
  useEffect(() => {
    if (!ready || mode === "compare" || d) return;
    const ctrl = new AbortController();
    fetch("/api/atlas", {
      method: "POST",
      body: JSON.stringify({ view: "history", overviewOnly:true }),
      signal: ctrl.signal,
    })
      .then((r) => r.json())
      .then((r) => {
        if (!ctrl.signal.aborted) {
          load(r.tree?.timeline);
          fail(!r.tree?.timeline);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) fail(true);
      });
    return () => ctrl.abort();
  }, [mode, d, ready]);
  return (
    <div className={s.studio}>
      <header>
        <svg viewBox="0 0 460 145" aria-hidden="true">
          {Array.from({ length: 22 }, (_, i) => (
            <path
              key={i}
              d={`M0 ${121 + i} C100 ${128 - i * 4} 115 ${-50 + i * 11} 229 ${55 + i * 3} S385 ${140 - i * 8} 465 ${10 + i * 5}`}
              fill="none"
              stroke={["#9485ee", "#609fff", "#45c793"][Math.floor(i / 8)]}
              opacity={0.25 + (i % 8) * 0.07}
            />
          ))}
        </svg>
        <small>
          <Telescope size={16} /> OpenEval / Research studio
        </small>
        <h1>{modes[mode]}</h1>
        <Link href="/atlas#biography">
          <BookOpen size={16} /> Biographies
        </Link>
      </header>
      <nav>
        {(Object.keys(modes) as Mode[]).map((k) => {
          const Icon = icons[k];
          return (
            <a
              key={k}
              href={"#" + k}
              aria-current={k === mode ? "page" : undefined}
            >
              <Icon size={16} />
              {modes[k]}
            </a>
          );
        })}
      </nav>
      {mode === "compare" ? (
        <Compare />
      ) : !d ? (
        <p role="status">
          {failed
            ? "Index unavailable. Refresh Atlas."
            : "Assembling your history…"}
        </p>
      ) : !d.count ? (
        <p>No eligible prompts.</p>
      ) : mode === "patterns" ? (
        <Patterns d={d} />
      ) : mode === "feed" ? (
        <Feed d={d} />
      ) : (
        <MapView d={d} />
      )}
    </div>
  );
}
