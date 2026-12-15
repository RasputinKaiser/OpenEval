"use client";
import { useState, useEffect } from "react";
import {
  Network,
  LibraryBig,
  Files,
  History,
  BookOpen,
  Fingerprint,
} from "lucide-react";
import type { study } from "@/lib/atlas/study";
import { identityColor } from "@/lib/identity-color";
import { Collect, Notebook } from "./Notebook";
import s from "./research.module.css";
type Data = ReturnType<typeof study>;
type Piece = Data["recent"][number];
const tabs = {
  time: "Time machine",
  graph: "Archaeology",
  dna: "Project DNA",
  edition: "Retrospectives",
  files: "Source files",
  collections: "Collections",
};
type Room = keyof typeof tabs;
const icons = {
  time: History,
  graph: Network,
  dna: Fingerprint,
  edition: BookOpen,
  files: Files,
  collections: LibraryBig,
};
const date = (t: number) => new Date(t).toISOString().slice(0, 10);
const link = (tab: Room, p: Record<string, string> = {}) =>
  "/research#" + tab + "?" + new URLSearchParams(p);
function Citation({ t }: { t: Piece }) {
  return (
    <article
      className={s.piece}
      style={{ borderLeftColor: identityColor(t.source) }}
    >
      <small>
        {date(t.at)} · {t.project} · {t.source}
      </small>
      <blockquote>{t.text}</blockquote>
      <div className={s.tools}>
        <a href={t.href}>Read turn {t.turn} ↗</a>
        <Collect
          href={t.href}
          title={t.project + " · " + date(t.at) + " · turn " + t.turn}
        />
      </div>
    </article>
  );
}
const colors = [
  "#8e88ed",
  "#5699ea",
  "#dda556",
  "#58b993",
  "#ef855e",
  "#d97eab",
];
function Graph({ d }: { d: Data }) {
  const [i, set] = useState(0),
    [peer, select] = useState(-1);
  const nodes = d.graph,
    active = nodes[i] ?? nodes[0];
  if (!active) return <p>No connections for this selection.</p>;
  const locations = nodes.map((_, j) => {
    const a = (j * 2 * Math.PI) / nodes.length - Math.PI / 2;
    return [315 + Math.cos(a) * 220, 285 + Math.sin(a) * 225];
  });
  const types = [...new Set(nodes.map((n) => n.type))];
  const other = active.links.find((x) => x.to === peer);
  return (
    <>
      <div className={s.tools}>
        {types.map((t, j) => (
          <span key={t}>
            <i style={{ background: colors[j % colors.length] }} />
            {t}
          </span>
        ))}
      </div>
      <p>
        Lines connect items recorded under the same prompt. Select a node, then
        a connection to inspect the shared evidence. {d.sampleSize} prompts
        sampled from {d.count}.
      </p>
      <div className={s.split}>
        <div className={s.map}>
          <svg
            viewBox="0 0 630 570"
            role="group"
            aria-label="Prompt connections"
          >
            {nodes.flatMap((n, j) =>
              n.links
                .filter((l) => l.to > j)
                .map((l) => {
                  const focus = j === i || l.to === i;
                  return (
                    <path
                      key={j + "-" + l.to}
                      d={`M${locations[j].join(" ")} Q315 285 ${locations[l.to].join(" ")}`}
                      stroke={
                        focus ? "var(--color-accent-soft)" : "currentColor"
                      }
                      fill="none"
                      strokeWidth={focus ? Math.min(8, 1 + Math.sqrt(l.n)) : 1}
                      opacity={focus ? 0.65 : 0.11}
                    />
                  );
                }),
            )}
            {nodes.map((n, j) => {
              const [x, y] = locations[j],
                c = colors[types.indexOf(n.type) % colors.length];
              return (
                <g
                  key={j}
                  role="button"
                  tabIndex={0}
                  aria-label={n.name + " · " + n.n}
                  aria-pressed={j === i}
                  onClick={() => {
                    set(j);
                    select(-1);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      set(j);
                      select(-1);
                    }
                  }}
                  transform={`translate(${x} ${y})`}
                >
                  <title>{n.name + " · " + n.n}</title>
                  <circle
                    r={Math.min(22, 9 + Math.sqrt(n.n))}
                    fill={c}
                    stroke={i === j ? "var(--color-fg)" : "var(--color-bg)"}
                    strokeWidth={3}
                  />
                  <text
                    y={4}
                    textAnchor="middle"
                    fill="#15151b"
                    fontSize={12}
                    fontWeight={650}
                  >
                    {n.n}
                  </text>
                  <text
                    textAnchor={x < 240 ? "end" : x > 390 ? "start" : "middle"}
                    x={x < 240 ? -22 : x > 390 ? 22 : 0}
                    y={x < 240 || x > 390 ? 4 : y < 285 ? -28 : 36}
                    fontSize={13}
                    fill="currentColor"
                  >
                    {n.name.length > 12 ? n.name.slice(0, 10) + "…" : n.name}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
        <div>
          <small>
            {active.type} · {active.n} prompts
          </small>
          <h2>{active.name}</h2>
          <select
            aria-label="Graph node"
            value={i}
            onChange={(e) => {
              set(+e.target.value);
              select(-1);
            }}
          >
            {nodes.map((n, j) => (
              <option value={j} key={j}>
                {n.type} · {n.name}
              </option>
            ))}
          </select>
          <div className={s.tools}>
            {[...active.links]
              .sort((a, b) => b.n - a.n)
              .map((l) => (
                <button
                  key={l.to}
                  aria-pressed={peer === l.to}
                  onClick={() => select(l.to === peer ? -1 : l.to)}
                >
                  {nodes[l.to].name} · {l.n}
                </button>
              ))}
          </div>
          {(other ? [other.example] : active.examples.slice(0, 1)).map((t) => (
            <Citation key={t.href} t={t} />
          ))}
          {active.actions.map((a) => (
            <a key={a.href} href={a.href}>
              {date(a.at)} · {a.event} ↗{" "}
            </a>
          ))}
          {active.type === "File" && (
            <a href={link("files", { group: d.selected, q: active.name })}>
              Find in current checkout ↗
            </a>
          )}
        </div>
      </div>
    </>
  );
}
function DNA({ d }: { d: Data }) {
  const [active, set] = useState(0),
    [peer, choose] = useState("");
  const other = d.related.find((p) => p.id === peer) ?? d.related[0];
  return (
    <>
      <h2>Engineering priorities</h2>
      <p>
        How often your prompts mention each engineering priority. A prompt may
        contribute to multiple rows. Comparisons rank projects with at least
        five prompts by the distance between these eight rates.
      </p>
      <div className={s.tools}>
        <span>
          <i style={{ background: "var(--color-accent)" }} />
          <strong>
            {d.projects.find((p) => p.id === d.selected)?.name ??
              "All projects"}{" "}
            · {d.n}
          </strong>
        </span>
        {other && (
          <span>
            <i style={{ background: "#3fa785" }} />
            Compared with
          </span>
        )}
        {other && (
          <select
            aria-label="Compare project"
            value={other.id}
            onChange={(e) => choose(e.target.value)}
          >
            {d.related.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.n}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className={s.split}>
        <div>
          {d.traits.map((v, i) => {
            const a = (v.n / d.n) * 100,
              b = other ? (other.values[i] / other.n) * 100 : 0;
            return (
              <button
                key={v.name}
                className={s.trait}
                aria-pressed={active === i}
                onClick={() => set(i)}
              >
                <span>{v.name}</span>
                <span>
                  <i style={{ width: a + "%" }} />
                  {other && <i style={{ width: b + "%" }} />}
                </span>
                <span>
                  {a.toFixed(1)}%{other && <small>{b.toFixed(1)}%</small>}
                </span>
              </button>
            );
          })}
        </div>
        <div>
          <small>
            {d.traits[active].name} · {d.traits[active].n} matching prompts
          </small>
          {d.traits[active].examples.map((t) => (
            <Citation key={t.href} t={t} />
          ))}
        </div>
      </div>
    </>
  );
}
function FilesView({
  d,
  query,
  open,
}: {
  d: Data;
  query: string;
  open: (ref: string, q: string) => void;
}) {
  const f = d.live,
    file = f?.preview;
  const [symbol, pick] = useState(0);
  const chosen = file?.symbols[symbol];
  if (!f) return <p>Select a project to search its current source files.</p>;
  return (
    <>
      <p>
        Current checkout ·{" "}
        {f.roots.join(" / ") || "No matching local project root"}. Search source
        filenames and paths. A dot marks a basename mentioned in recorded
        prompts.
      </p>
      <form
        className={s.tools}
        onSubmit={(e) => {
          e.preventDefault();
          open("", String(new FormData(e.currentTarget).get("query")));
        }}
      >
        <input
          name="query"
          type="search"
          aria-label="Source path"
          defaultValue={query}
          maxLength={160}
          placeholder="Filename or path"
        />
        <button>Find files</button>
      </form>
      <small>
        {f.count} matches · {f.scanned} paths checked{" "}
        {f.partial ? "· partial inventory" : ""}{" "}
        {f.count > 80 ? "· first 80 shown" : ""}
      </small>
      <div className={s.files}>
        <aside>
          {f.items.map((x) => (
            <button
              key={x.ref}
              aria-pressed={x.ref === f.selected}
              onClick={() => open(x.ref, query)}
            >
              <small>{x.root}</small>
              {x.mentioned ? "● " : ""}
              {x.path}
            </button>
          ))}
        </aside>
        {file ? (
          <section>
            <small>
              {f.items.find((x) => x.ref === f.selected)?.root} / Current source
            </small>
            <h3>{file.path}</h3>
            <small>
              {file.bytes.toLocaleString()} bytes · modified{" "}
              {date(file.modified)} UTC
            </small>
            <p>
              {file.partial ? "First 96 KB" : "Source"} · {file.lines} lines
              inspected.{" "}
              {file.symbols.length
                ? "Declarations and headings include " +
                  file.symbols
                    .slice(0, 6)
                    .map((x) => x.name)
                    .join(", ") +
                  "."
                : "No recognized declarations in this sample."}
            </p>
            {chosen && (
              <label>
                Show example{" "}
                <select
                  aria-label="Show example"
                  value={symbol}
                  onChange={(e) => pick(+e.target.value)}
                >
                  {file.symbols.map((x, i) => (
                    <option key={x.line} value={i}>
                      {x.name} · line {x.line}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <pre>
              {(chosen?.snippet ?? file.snippet).split("\n").map((line, i) => (
                <div key={i}>
                  <span>{(chosen?.line ?? file.start) + i}</span>
                  {line}
                </div>
              ))}
            </pre>
            <div className={s.tools}>
              <Collect
                href={link("files", {
                  group: d.selected,
                  q: query,
                  ref: f.selected!,
                })}
                title={file.path}
              />
              {["git","trace","modules"].map((mode,i)=><a key={mode} href={"/lab#"+mode+"?"+new URLSearchParams({group:d.selected,repoId:f.selected!.split("/")[0],fileRef:file.path,...(chosen&&mode==="trace"?{symbol:chosen.name}:{})})}>{["Git history","Trace symbol","Module map"][i]} ↗</a>)}
              <a
                href={link("graph", {
                  group: d.selected,
                  q: file.path.split("/").pop()!,
                })}
              >
                Find transcript mentions ↗
              </a>
            </div>
          </section>
        ) : (
          <p>
            {f.missing
              ? "This saved path was not found in its original checkout."
              : f.count
                ? "Preview unavailable for this file."
                : "No readable source matches."}
          </p>
        )}
      </div>
    </>
  );
}
function Edition({ d, period }: { d: Data; period: string }) {
  const peak = Math.max(...d.months.map((m) => m.n));
  return (
    <section>
      <div className={s.tools}>
        <h2>{period} in review</h2>
        <button onClick={() => window.print()}>Print edition</button>
      </div>
      <p>
        {d.count.toLocaleString()} prompts across {d.sources.length} recorded
        harnesses. {d.leaders[0]?.name} had the most matching prompts (
        {d.leaders[0]?.n}). Recurring words included{" "}
        {d.features
          .slice(0, 4)
          .map((x) => x.name)
          .join(", ") || "no prominent terms"}
        .
      </p>
      <div className={s.bars}>
        {d.months.map((m) => (
          <a
            key={m.key}
            href={"#chapter-" + m.key}
            onClick={(e) => {
              e.preventDefault();
              document.getElementById("chapter-" + m.key)?.scrollIntoView();
            }}
          >
            {m.n}
            <i style={{ height: (92 * m.n) / peak }} />
            {m.key.slice(2)}
          </a>
        ))}
      </div>
      {d.months.map((m, i) => (
        <article id={"chapter-" + m.key} key={m.key}>
          <small>
            Chapter {i + 1} · {m.key} · {m.n} prompts
          </small>
          <h3>
            {m.topics
              .slice(0, 3)
              .map((t) => t.name)
              .join(" / ") || m.key}
          </h3>
          <p>
            {m.projects.map((t) => t.name + " (" + t.n + ")").join(" · ")}.
            Recorded in {m.sources.map((x) => x.name).join(", ")}.
          </p>
          {m.priority && (
            <p>
              {m.priority.name} came up in {m.priority.n} of {m.n} prompts (
              {((100 * m.priority.n) / m.n).toFixed(1)}%).
              {i > 0 &&
                d.months[i - 1].priority &&
                m.priority.name !== d.months[i - 1].priority?.name &&
                " The most frequent wording signal in " +
                  d.months[i - 1].key +
                  " was " +
                  d.months[i - 1].priority?.name.toLowerCase() +
                  "."}
            </p>
          )}
          <a
            href={link("time", {
              group: d.selected,
              until: date(Date.UTC(+m.key.slice(0, 4), +m.key.slice(5), 0)),
            })}
          >
            Explore this month’s endpoint ↗
          </a>
          <div className={s.cards}>
            {m.examples.map((t) => (
              <Citation key={t.href} t={t} />
            ))}
          </div>
        </article>
      ))}
    </section>
  );
}
function Time({ d, until }: { d: Data; until: string }) {
  const peak = Math.max(1, ...d.months.map((m) => m.n));
  return (
    <>
      <small>
        Through {until} · UTC · {d.count} matching prompts
      </small>
      <h2>
        {d.projects.find((x) => x.id === d.selected)?.name ?? "The archive"} as
        of {until}
      </h2>
      <p>
        Reconstructed from dated prompt excerpts. Opening the full transcript
        leaves the cutoff and may reveal later events.
      </p>
      {d.selected&&<a href={"/lab#git?"+new URLSearchParams({group:d.selected,asOf:until})}>Browse committed source through this date ↗</a>}
      <h3>Activity up to this date</h3>
      <div className={s.bars}>
        {d.months.map((m) => {
          const last = date(Date.UTC(+m.key.slice(0, 4), +m.key.slice(5), 0));
          return (
            <a
              key={m.key}
              href={link("time", {
                group: d.selected,
                until: last > until ? until : last,
              })}
              title={"Through " + m.key}
            >
              {m.n}
              <i style={{ height: Math.max(2, (84 * m.n) / peak) }} />
              {m.key.slice(2)}
            </a>
          );
        })}
      </div>
      <div className={s.tools}>
        {d.sources.map((x) => (
          <span key={x.name}>
            <i style={{ background: identityColor(x.name) }} />
            {x.name} · {x.n}
          </span>
        ))}
      </div>
      <div className={s.tools}>
        {d.features.map((x) => (
          <a
            key={x.name}
            href={link("time", { group: d.selected, q: x.name, until })}
          >
            {x.name} · {x.n}
          </a>
        ))}
      </div>
      <h3>Last recorded requests</h3>
      <div className={s.cards}>
        {d.recent.map((t) => (
          <Citation key={t.href} t={t} />
        ))}
      </div>
    </>
  );
}
function readHash() {
  const [v, str] = location.hash.slice(1).split("?");
  const room = Object.hasOwn(tabs, v) ? (v as Room) : "time";
  const q = new URLSearchParams(str),
    today = date(Date.now());
  const until = q.get("until") || today,
    period = /^\d{4}(-(?:0[1-9]|1[0-2]))?$/.test(q.get("period") ?? "")
      ? q.get("period")!
      : today.slice(0, 4);
  return {
    room,
    group: q.get("group") || "",
    query: q.get("q") || "",
    ref: q.get("ref") || "",
    until,
    period,
  };
}
function Body({ state }: { state: ReturnType<typeof readHash> }) {
  const { room, group, query, ref, period, until } = state;
  const [d, set] = useState<Data>(),
    [error, fail] = useState(false),
    [attempt, retry] = useState(0);
  const year = period.length === 4;
  const end = year
    ? period + "-12-31"
    : date(Date.UTC(+period.slice(0, 4), +period.slice(5), 0));
  const params = {
    view: "research",
    room,
    group,
    feature: room === "files" ? "" : query,
    fileRef: ref,
    fileQuery: room === "files" ? query : "",
    since: room === "edition" ? period + (year ? "-01-01" : "-01") : undefined,
    until: room === "time" ? until : room === "edition" ? end : undefined,
  };
  const body = JSON.stringify(params);
  useEffect(() => {
    if (room === "collections") return;
    const ctrl = new AbortController();
    fail(false);
    fetch("/api/atlas", { method: "POST", body, signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((data) => {
        if (!ctrl.signal.aborted) set(data);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) fail(true);
      });
    return () => ctrl.abort();
  }, [body, attempt, room]);
  if (room === "collections") return <Notebook />;
  const current = { group, q: query, period, until, ref };
  const go = (changes: Partial<typeof current>) => {
    location.hash = link(room, { ...current, ...changes }).split("#")[1];
  };
  return (
    <>
      <form
        className={s.tools}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          go({
            q: String(f.get("q") ?? ""),
            ref: "",
            until: String(f.get("until") || until),
            period: String(f.get("period") || period),
          });
        }}
      >
        {d && (
          <select
            aria-label="Project"
            value={group}
            onChange={(e) => go({ group: e.target.value, ref: "" })}
          >
            <option value="">All projects</option>
            {group && !d.projects.some((x) => x.id === group) && (
              <option value={group}>No prompts in range</option>
            )}
            {d.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.n}
              </option>
            ))}
          </select>
        )}
        {room === "time" && (
          <input
            aria-label="As of"
            name="until"
            type="date"
            required
            max={date(Date.now())}
            defaultValue={until}
          />
        )}
        {room === "edition" && (
          <>
            <select
              aria-label="Edition length"
              value={year ? "year" : "month"}
              onChange={(e) =>
                go({
                  period:
                    e.target.value === "year"
                      ? period.slice(0, 4)
                      : period + "-01",
                })
              }
            >
              <option value="year">Year</option>
              <option value="month">Month</option>
            </select>
            <input
              name="period"
              aria-label="Edition period"
              type={year ? "number" : "month"}
              min={year ? 1970 : "1970-01"}
              max={
                year
                  ? new Date().getUTCFullYear()
                  : date(Date.now()).slice(0, 7)
              }
              required
              defaultValue={period}
            />
          </>
        )}
        {room !== "files" && room !== "dna" && (
          <>
            <input
              name="q"
              type="search"
              maxLength={160}
              defaultValue={query}
              placeholder="Filter prompt text"
              aria-label="Prompt filter"
            />
            <button>Apply</button>
          </>
        )}
      </form>
      {error ? (
        <button onClick={() => retry(attempt + 1)}>
          Retry loading research
        </button>
      ) : !d ? (
        <p role="status">Reading indexed evidence…</p>
      ) : (
        <>
          {room !== "files" && (
            <Collect
              href={link(room, current)}
              title={[
                tabs[room],
                d.projects.find((x) => x.id === group)?.name,
                room === "edition" ? period : room === "time" ? until : "",
                query,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          )}
          {!d.count && room !== "files" ? (
            <p>No qualifying prompts. Change the project, date or filter.</p>
          ) : room === "files" ? (
            <FilesView d={d} query={query} open={(ref, q) => go({ ref, q })} />
          ) : room === "time" ? (
            <Time d={d} until={until} />
          ) : room === "edition" ? (
            <Edition d={d} period={period} />
          ) : room === "graph" ? (
            <Graph d={d} />
          ) : (
            <DNA d={d} />
          )}
        </>
      )}
    </>
  );
}
export default function Research() {
  const [state, set] = useState<ReturnType<typeof readHash>>();
  useEffect(() => {
    function restore() {
      set(readHash());
    }
    restore();
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, []);
  const room = state?.room ?? "time";
  return (
    <div className={s.research}>
      <header>
        <small>OpenEval / Project research</small>
        <h1>{tabs[room]}</h1>
        <a href="/museum">Project museum ↗</a>
      </header>
      <nav>
        {(Object.keys(tabs) as Room[]).map((x) => {
          const Icon = icons[x];
          return (
            <a
              key={x}
              aria-current={room === x ? "page" : undefined}
              href={link(x, { group: state?.group ?? "" })}
            >
              <Icon size={15} />
              {tabs[x]}
            </a>
          );
        })}
      </nav>
      {state && <Body state={state} key={JSON.stringify(state)} />}
    </div>
  );
}
