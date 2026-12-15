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
  Play,
  Pause,
  SkipBack,
  SkipForward,
  History,
  GitPullRequest,
  Archive,
  Braces,
  Network,
  Search,
} from "lucide-react";
import type { lab } from "@/lib/atlas/lab";
import type { LabParams } from "@/lib/atlas/revisions";
import { identityColor } from "@/lib/identity-color";
import { investigate } from "@/components/reading-library";
import { Collect } from "@/app/research/Notebook";
import s from "./chronicle.module.css";
type Data = ReturnType<typeof lab>;
type Dev = NonNullable<Data["development"]>;
type Hit = Dev["matches"][number]["links"][number];
const modes = {
  replay: ["Replay", History],
  lost: ["Lost implementations", Archive],
  matches: ["Commit matches", GitPullRequest],
  evolution: ["Symbol history", Braces],
  compare: ["Architecture", Network],
} as const;
type Mode = keyof typeof modes;
type State = LabParams & { lens: Mode };
const { url, go } = routeFor("chronicle");
const time = (n: number) =>
  new Date(n).toISOString().slice(0, 16).replace("T", " ");
const day = (n: number) => time(n).slice(0, 10);
const short = (sha: string) => sha.slice(0, 8);
const context = (p: State) => ({ group: p.group, repoId: p.repoId });
const source = (p: State, rev: string, fileRef?: string, symbol?: string) =>
  url({ ...context(p), lens: "git", rev, fileRef, symbol }, "lab");
function Evidence({ links, at, p }: { links: Hit[]; at: number; p: State }) {
  return (
    <>
      {links.map((x, i) => {
        const min = Math.floor(Math.abs(at - x.at) / 60000);
        return (
          <article className={s.quote} key={x.href + i}>
            <div className={s.row}>
              <i style={{ background: identityColor(x.source) }} />
              <b>{x.source}</b>
              {x.role}
              <small>
                {min >= 60 ? Math.floor(min / 60) + "h" : min + "m"}{" "}
                {x.at > at + 999 ? "after" : "before"}
              </small>
            </div>
            <p>{x.text}</p>
            <small>
              Matched {x.why.join(" · ")}
              {x.beyond && " · More evidence in full turn"}
            </small>
            <div className={s.row}>
              <a href={x.href}>Turn {x.turn} ↗</a>
              <a href={investigate(x.href, p.feature, p.group, p.repoId)}>
                Investigate
              </a>
              {x.actions.map((a) => (
                <a key={a.href} href={a.href}>
                  {a.event} ↗
                </a>
              ))}
              <a href={url({ ...context(p), lens: "matches", instant: x.at })}>
                Other commits
              </a>
            </div>
          </article>
        );
      })}
    </>
  );
}
type Props = { p: State; d: Dev };
function Player({ d, p }: Props) {
  const frames = d.replay;
  const [i, set] = useState(
    Math.max(
      0,
      frames.findIndex((f) => f.sha === d.rev),
    ),
  );
  const [play, run] = useState(false),
    [speed, rate] = useState(3000);
  const f = frames[i];
  useEffect(() => {
    if (!play) return;
    const id = setTimeout(() => {
      if (i + 1 < frames.length) set(i + 1);
      else run(false);
    }, speed);
    return () => clearTimeout(id);
  }, [i, speed, play, frames.length]);
  if (!f)
    return (
      <p>No source commits match. Clear the filter or search another path.</p>
    );
  const max = Math.max(...frames.map((x) => x.count));
  const sources = [
    ...new Set(frames.flatMap((x) => x.links.map((t) => t.source))),
  ];
  const step = (n: number) => {
    run(false);
    set(n);
  };
  const pin = { ...p, rev: f.sha };
  return (
    <>
      <section className={s.deck}>
        <div className={s.row}>
          <small>
            {day(frames[0].at)} — {day(frames.at(-1)!.at)}
          </small>
          <span />
          {d.older && (
            <button onClick={() => go({ ...p, rev: d.older })}>
              ← Earlier
            </button>
          )}
          {d.newer && (
            <button onClick={() => go({ ...p, rev: d.newer })}>Later →</button>
          )}
          <small>
            {i + 1} / {frames.length}
          </small>
        </div>
        <div className={s.bars}>
          {frames.map((x, n) => (
            <button
              key={x.sha}
              aria-label={
                short(x.sha) + " · " + x.count + " files · " + x.title
              }
              title={time(x.at) + " · " + x.count + " files · " + x.title}
              aria-pressed={n === i}
              onClick={() => step(n)}
            >
              <em
                style={{
                  height: Math.round(8 + 74 * Math.sqrt(x.count / max)) + "px",
                }}
              />
              <div>
                {sources.map((name) => (
                  <i
                    key={name}
                    style={{
                      background: x.links.some((h) => h.source === name)
                        ? identityColor(name)
                        : "transparent",
                    }}
                  />
                ))}
              </div>
            </button>
          ))}
        </div>
        <div className={s.row}>
          <small>Changed files · √ scale</small>
          {sources.map((name) => (
            <small key={name}>
              <i style={{ background: identityColor(name) }} /> {name}
            </small>
          ))}
          <span />
          <small>Earlier mentions</small>
        </div>
        <div className={s.controls}>
          <button
            aria-label="Previous commit"
            disabled={!i}
            onClick={() => step(i - 1)}
          >
            <SkipBack size={17} />
          </button>
          <button
            className={s.play}
            aria-label={play ? "Pause" : "Play"}
            onClick={() => {
              if (!play && i === frames.length - 1) set(0);
              run(!play);
            }}
          >
            {play ? <Pause /> : <Play />}
          </button>
          <button
            aria-label="Next commit"
            disabled={i === frames.length - 1}
            onClick={() => step(i + 1)}
          >
            <SkipForward size={17} />
          </button>
          <input
            type="range"
            aria-label="Commit position"
            min={0}
            max={frames.length - 1}
            value={i}
            onChange={(e) => step(+e.target.value)}
          />
          <select
            aria-label="Seconds per commit"
            value={speed}
            onChange={(e) => rate(+e.target.value)}
          >
            {[1, 3, 6, 10].map((x) => (
              <option key={x} value={x * 1000}>
                {x}s
              </option>
            ))}
          </select>
        </div>
      </section>
      <div className={s.row}>
        <small>
          {time(f.at)} UTC · {short(f.sha)}
        </small>
        <span />
        <a href={url(pin)}>Permalink</a>
        <Collect href={url(pin)} title={f.title} />
      </div>
      <h2 aria-live={play ? "off" : "polite"}>{f.title || short(f.sha)}</h2>
      <div className={s.split}>
        <section>
          <div className={s.row}>
            <h3>
              {f.count} changed {f.count === 1 ? "file" : "files"}
            </h3>
            <span />
            {f.parent && d.timeline.some((t) => t.sha === f.parent) && (
              <a
                href={url({
                  ...context(p),
                  lens: "compare",
                  baseRev: f.parent,
                  rev: f.sha,
                })}
              >
                Compare imports ↗
              </a>
            )}
          </div>
          <select
            value={f.file}
            aria-label="Changed file"
            onChange={(e) => go({ ...pin, fileRef: e.target.value })}
          >
            {f.files.map((c) => (
              <option key={c.file} value={c.file}>
                {c.kind} · {c.file}
              </option>
            ))}
          </select>
          {f.count > f.files.length && (
            <small>Showing {f.files.length} files</small>
          )}
          <p>
            First differing line ·{" "}
            <a
              href={source(
                p,
                f.files[0].oid ? f.sha : f.parent,
                f.files[0].oid ? f.file : f.files[0].former,
              )}
            >
              Inspect snapshot ↗
            </a>
          </p>
          {f.old && (
            <pre className={s.minus}>
              − L{f.old.line} · Parent{"\n"}
              {f.old.text || "End of file"}
            </pre>
          )}
          {f.now && (
            <pre className={s.plus}>
              + L{f.now.line} · Revision{"\n"}
              {f.now.text || "End of file"}
            </pre>
          )}
          {((!f.old && f.files[0].old) || (!f.now && f.files[0].oid)) && (
            <p>Preview unavailable within the source limits.</p>
          )}
          <div className={s.row}>
            {f.symbols.map((symbol, n) => (
              <a
                key={n}
                href={url({
                  ...context(p),
                  lens: "evolution",
                  fileRef: f.file,
                  symbol,
                })}
              >
                {symbol} ↗
              </a>
            ))}
          </div>
        </section>
        <section>
          <h3>Conversation at this point</h3>
          {!f.links.length && (
            <p>No earlier mention matched in the sampled turns.</p>
          )}
          <Evidence links={f.links} at={f.at} p={p} />
          {!!f.following.length && (
            <details>
              <summary>Later mentions · {f.following.length}</summary>
              <Evidence links={f.following} at={f.at} p={p} />
            </details>
          )}
        </section>
      </div>
    </>
  );
}
function Research({ p, d }: Props) {
  const { lost: l, evolution: e, compare: c } = d;
  const jump = (sha: string) => (
    <a href={url({ ...context(p), lens: "replay", rev: sha })}>
      Replay {short(sha)} ↗
    </a>
  );
  if (l)
    return (
      <>
        <h2>
          {l.found.toLocaleString()} candidates across {l.groups} file changes
        </h2>
        <p>
          Removed in a commit, with no surviving match in the inspected HEAD
          files. A rewrite, intentional retirement or move can look the same.
          Uncommitted work is outside this search.
        </p>
        <small>
          {l.checked} / {l.total} changes checked · {l.live} / {l.head} HEAD
          files · {l.skipped} possible survivors excluded
        </small>
        {l.items.map((x) => (
          <details key={x.file + x.name}>
            <summary>
              <small>
                {day(x.at)} · {x.kind}
              </small>
              <strong>
                {x.name || x.file}
                {x.related.length > 0 && " + " + x.related.length + " more"}
              </strong>
              {x.name && x.file}
            </summary>
            <div className={s.split}>
              <section>
                <h3>{x.title}</h3>
                <pre className={s.minus}>{x.preview}</pre>
                <div className={s.row}>
                  <a href={source(p, x.parent, x.file, x.name)}>
                    Before removal ↗
                  </a>
                  <a
                    href={url(
                      {
                        ...context(p),
                        lens: "rebuild",
                        fileRef: x.file,
                        rev: x.sha,
                      },
                      "inventions",
                    )}
                  >
                    Reconstruct feature
                  </a>
                  {jump(x.sha)}
                  <a
                    href={url({
                      ...context(p),
                      lens: "evolution",
                      fileRef: x.file,
                      symbol: x.name,
                    })}
                  >
                    Symbol history
                  </a>
                  <Collect
                    href={source(p, x.parent, x.file, x.name)}
                    title={x.name || x.file}
                  />
                </div>
              </section>
              <section>
                {x.related.length > 0 && (
                  <details>
                    <summary>
                      Other removals in this file ({x.related.length})
                    </summary>
                    <div className={s.names}>
                      {x.related.map((name) => (
                        <a key={name} href={source(p, x.parent, x.file, name)}>
                          {name}
                        </a>
                      ))}
                    </div>
                  </details>
                )}
                <h3>Nearby discussion</h3>
                {!x.links.length && <p>No matching mention found.</p>}
                <Evidence links={x.links} at={x.at} p={p} />
              </section>
            </div>
          </details>
        ))}
        {l.groups > 40 && (
          <p>Showing the latest 40 file changes. Narrow by path or symbol.</p>
        )}
      </>
    );
  if (e)
    return (
      <>
        <div className={s.row}>
          <select
            aria-label="File"
            value={d.file}
            onChange={(x) =>
              go({ ...p, fileRef: x.target.value, symbol: undefined })
            }
          >
            {[...new Set([d.file, ...d.files])].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select
            aria-label="Symbol"
            value={e.symbol || ""}
            onChange={(x) => go({ ...p, symbol: x.target.value })}
          >
            {[...new Set([e.symbol, ...e.options])].map((x) => (
              <option key={x || ""}>{x || "No declarations"}</option>
            ))}
          </select>
        </div>
        <h2>
          {e.changes.length} recorded{" "}
          {e.changes.length === 1 ? "change" : "changes"}
        </h2>
        <p>
          {e.checked} / {e.total} file revisions inspected. Compares up to 80
          lines per declaration. Matching bodies suggest renames. The file menu
          lists up to 500 paths.
        </p>
        {e.changes.map((x, i) => (
          <details key={x.sha} open={i === 0}>
            <summary>
              <small>
                {day(x.at)} · {x.kind}
              </small>
              <strong>{x.title}</strong>
              {x.former !== x.file ? x.former + " → " : ""}
              {x.file}
            </summary>
            <div className={s.split}>
              <section>
                {x.from && (
                  <>
                    <a href={source(p, x.parent, x.former, x.from.name)}>
                      Parent · {x.from.name} ↗
                    </a>
                    <pre className={s.minus}>{x.from.preview}</pre>
                  </>
                )}
                {x.to && (
                  <>
                    <a href={source(p, x.sha, x.file, x.to.name)}>
                      Revision · {x.to.name} ↗
                    </a>
                    <pre className={s.plus}>{x.to.preview}</pre>
                  </>
                )}
                {jump(x.sha)}
              </section>
              <section>
                <Evidence links={x.links} at={x.at} p={p} />
              </section>
            </div>
          </details>
        ))}
      </>
    );
  if (c)
    return (
      <>
        <h2>Imports across time</h2>
        <p>
          {c.compared} of {c.total} files compared · {c.prior} → {c.current}{" "}
          resolved local imports. Dynamic and unresolved references are
          excluded.
        </p>
        <div className={s.split}>
          <section>
            <h3>Most changed folders</h3>
            <small>Non-documentation files · Added / edited / removed</small>
            {c.folders.map((r) => (
              <div key={r.name} className={s.area}>
                <span>{r.name}</span>
                <div
                  className={s.volume}
                  style={{
                    width:
                      (36 * (r.added + r.changed + r.removed)) /
                        (c.folders[0].added +
                          c.folders[0].changed +
                          c.folders[0].removed) +
                      "%",
                  }}
                >
                  <i style={{ flex: r.added }} />
                  <i style={{ flex: r.changed }} />
                  <i style={{ flex: r.removed }} />
                </div>
                +{r.added} / {r.changed} / −{r.removed}
              </div>
            ))}
            <h3>{c.edgeChanges} import changes</h3>
            {!c.edgeChanges && (
              <p>
                No changes resolved by the local import parser. C# type
                references are outside its coverage.
              </p>
            )}
            {c.areas.map(([name, n]) => (
              <div key={name} className={s.area}>
                <span>{name}</span>
                <meter min={0} max={c.areas[0][1]} value={n} />
                {n}
              </div>
            ))}
          </section>
          <section>
            {[
              [c.newFiles, c.added, c.after, "added"],
              [c.oldFiles, c.removed, c.before, "removed"],
            ].map(([files, n, sha, title]) => (
              <details key={String(title)}>
                <summary>
                  {n} files {title}
                </summary>
                {(files as string[]).map((x) => (
                  <p key={x}>
                    <a href={source(p, String(sha), x)}>{x}</a>
                  </p>
                ))}
              </details>
            ))}
            <small>Up to 40 paths per list</small>
          </section>
        </div>
        <h3>Import changes · {c.diffs.length} shown</h3>
        {c.diffs.map((x, i) => {
          const sha = x.kind === "Added" ? c.after : c.before;
          return (
            <div key={i} className={s.edge}>
              <b>{x.kind}</b>
              <a href={source(p, sha, x.file)}>{x.file}</a>→
              <a href={source(p, sha, x.target)}>{x.target}</a>
            </div>
          );
        })}
      </>
    );
  return (
    <>
      <h2>{d.matchCount} candidate commits</h2>
      <p>
        Ranked by commit ID, path or filename and time proximity. File mentions
        must fall within seven days. Recorded tool links belong to the prompt. A
        match alone cannot establish authorship.
      </p>
      {p.instant && (
        <a href={url({ ...context(p), lens: "matches" })}>
          Clear turn time · {time(p.instant)} UTC ×
        </a>
      )}
      <details>
        <summary>Choose a turn by timestamp · {d.selected} in scope</summary>
        {d.choices.map((x, i) => (
          <p key={i}>
            <a href={url({ ...p, instant: x.at })}>
              {time(x.at)} · {x.source} · {x.text.slice(0, 100)}
            </a>
          </p>
        ))}
        <small>Latest 40 shown</small>
      </details>
      {d.matches.map((x) => (
        <div key={x.sha} className={s.split}>
          <section>
            <small>{time(x.at)} UTC</small>
            <h3>{x.title}</h3>
            {jump(x.sha)}
          </section>
          <section>
            <Evidence links={x.links} at={x.at} p={p} />
          </section>
        </div>
      ))}
      {d.matchCount > 25 && (
        <p>Showing the strongest 25 matches. Refine the search for more.</p>
      )}
    </>
  );
}
function Panel({ state }: { state: State }) {
  const { data: data, retry } = useResearch(state);
  if (data === undefined)
    return <ResearchError retry={retry} reset="/chronicle#replay" />;
  if (!data)
    return (
      <div role="status" className={s.loading}>
        Reading commits and local evidence…
      </div>
    );
  const d = data.development,
    p = { ...state, group: data.group, repoId: data.repo?.id };
  function select(base: boolean) {
    return (
      d && (
        <label>
          {base ? "From" : p.lens === "compare" ? "To" : "Jump to"}{" "}
          <select
            aria-label={base ? "Base revision" : "Revision"}
            value={base ? d.base : d.rev}
            onChange={(e) =>
              go({
                ...p,
                [base ? "baseRev" : "rev"]: e.target.value,
                fileQuery: undefined,
              })
            }
          >
            {d.timeline.map((t) => (
              <option key={t.sha} value={t.sha}>
                {day(t.at)} · {short(t.sha)} · {t.title.slice(0, 65)}
              </option>
            ))}
          </select>
        </label>
      )
    );
  }
  return (
    <>
      <div className={s.row}>
        <select
          aria-label="Project"
          value={data.group}
          onChange={(e) => go({ lens: p.lens, group: e.target.value })}
        >
          {data.available.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Checkout"
          value={data.repo?.id || ""}
          onChange={(e) =>
            go({ lens: p.lens, group: p.group, repoId: e.target.value })
          }
        >
          {!data.repo && <option value="">Choose checkout</option>}
          {data.repos.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </div>
      <nav>
        {(Object.keys(modes) as Mode[]).map((k) => {
          const [name, Icon] = modes[k];
          return (
            <a
              key={k}
              aria-current={p.lens === k ? "page" : undefined}
              href={url({ ...context(p), lens: k })}
            >
              <Icon size={17} />
              {name}
            </a>
          );
        })}
      </nav>
      {!d ? (
        <p>
          Source history is unavailable. Choose a local Git checkout or{" "}
          <a href={url({ ...context(p), lens: "replay" })}>return to HEAD</a>.
        </p>
      ) : (
        <>
          <div className={s.row}>
            {p.lens === "compare" && select(true)}
            {["replay", "compare"].includes(p.lens) && select(false)}
            {p.lens !== "compare" && (
              <form
                className={s.row}
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  go({
                    ...context(p),
                    lens: p.lens,
                    fileQuery: String(form.get("q") || ""),
                    symbol: String(form.get("symbol") || ""),
                    feature: String(form.get("feature") || ""),
                  });
                }}
              >
                <input
                  aria-label="Filter history"
                  name="q"
                  maxLength={160}
                  placeholder={
                    ["lost", "evolution"].includes(p.lens)
                      ? "Filter paths"
                      : "Path, subject or SHA"
                  }
                  defaultValue={p.fileQuery}
                />
                {p.lens === "lost" && (
                  <input
                    name="symbol"
                    aria-label="Declaration"
                    maxLength={120}
                    defaultValue={p.symbol}
                    placeholder="Declaration"
                  />
                )}
                {p.lens === "matches" && (
                  <input
                    name="feature"
                    aria-label="Conversation text"
                    maxLength={160}
                    defaultValue={p.feature}
                    placeholder="Conversation contains…"
                  />
                )}
                <button>
                  <Search size={15} /> Search
                </button>
                {(p.fileQuery || p.feature || p.symbol) && (
                  <a href={url({ ...context(p), lens: p.lens })}>Reset</a>
                )}
              </form>
            )}
          </div>
          {p.lens === "replay" ? (
            <Player d={d} p={p} />
          ) : (
            <Research d={d} p={p} />
          )}
          <footer>
            HEAD {short(d.head)} · Latest source {short(d.timeline[0].sha)} ·{" "}
            {d.timeline.length.toLocaleString()} source commits ·{" "}
            {d.history.toLocaleString()} first-parent commits read (limit 5,000){" "}
            {p.lens !== "compare" &&
              " · " + d.turns.toLocaleString() + " sampled project turns"}
            <p>
              Times in UTC. A shared project can include multiple checkouts.
              Links indicate mentions, not proof of a change.
            </p>
          </footer>
        </>
      )}
    </>
  );
}
export default function Chronicle() {
  const p = useResearchRoute(modes, "replay");
  return (
    <div className={s.page}>
      <header>
        <small>OpenEval &nbsp; / &nbsp; Project history</small>
        <h1>Development replay</h1>
      </header>
      <ResearchViews current="chronicle" selection={p} />
      {p && <Panel state={p} key={JSON.stringify(p)} />}
    </div>
  );
}
