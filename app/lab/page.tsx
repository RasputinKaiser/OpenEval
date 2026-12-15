"use client";
import {
  ResearchViews,
  ResearchError,
  useResearchRoute,
  useResearch,
} from "@/components/ResearchViews";
import { routeFor } from "@/components/research-routes";
import { useState } from "react";
import {
  GitBranch,
  GitCommitHorizontal,
  BookOpen,
  Network,
  ScanSearch,
  Code2,
  Route,
  ArrowUpRight,
} from "lucide-react";
import type { lab } from "@/lib/atlas/lab";
import type { LabParams } from "@/lib/atlas/revisions";
import { Collect } from "@/app/research/Notebook";
import { identityColor } from "@/lib/identity-color";
import s from "./lab.module.css";
type Data = ReturnType<typeof lab>;
type Hit = Data["exact"]["items"][number];
const modes = {
  git: "Git history",
  trace: "Symbol trail",
  find: "Concept search",
  modules: "Architecture",
  lineage: "Lineage",
  edition: "Editions",
};
const icons = {
  git: GitBranch,
  trace: Code2,
  find: ScanSearch,
  modules: Network,
  lineage: Route,
  edition: BookOpen,
};
type Mode = keyof typeof modes;
type State = LabParams & { lens: Mode };
const day = (n: number) => new Date(n).toISOString().slice(0, 10);
const clock = (n: number) =>
  new Date(n).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const { url, go } = routeFor("lab");
function Quote({ hit, context }: { hit: Hit; context?: State }) {
  return (
    <article
      className={s.quote}
      style={{ borderLeftColor: identityColor(hit.source) }}
    >
      <small>
        {day(hit.at)} · {hit.source} · {hit.kind}
        {hit.similarity != null ? " · approximate" : ""}
      </small>
      <blockquote>{hit.text}</blockquote>
      <div className={s.row}>
        <a href={hit.href}>Turn {hit.turn} ↗</a>
        {context && (
          <a
            href={
              "/chronicle#matches?group=" +
              context.group +
              "&repoId=" +
              context.repoId +
              "&instant=" +
              hit.at
            }
          >
            Commit matches ↗
          </a>
        )}
        {context && (
          <a
            href={url({
              lens: "git",
              group: context.group,
              repoId: context.repoId,
              fileRef: context.fileRef,
              instant: hit.at,
              symbol: context.symbol,
            })}
          >
            Source at this turn ↗
          </a>
        )}
        <Collect
          href={hit.href}
          title={hit.source + " · " + day(hit.at) + " · " + hit.turn}
        />
      </div>
    </article>
  );
}
function Evidence({
  title,
  hits,
  context,
}: {
  title: string;
  hits: Data["exact"];
  context?: State;
}) {
  const [limit, more] = useState(3);
  const first = hits.items[0],
    last = hits.items.at(-1);
  return (
    <section className={s.evidence}>
      <div className={s.row}>
        <h3>
          {title} · {hits.count}
        </h3>
        {first && last && first !== last && (
          <a
            href={
              "/studio#compare?" +
              new URLSearchParams({ a: first.href, b: last.href })
            }
          >
            Compare first and last ↗
          </a>
        )}
      </div>
      {!hits.count && <p>No indexed mentions for this selection.</p>}
      {hits.count > 30 && (
        <small>First and last 15 matches shown in date order.</small>
      )}
      {hits.items.slice(0, limit).map((h) => (
        <Quote key={h.href} hit={h} context={context} />
      ))}
      {limit < hits.items.length && (
        <button onClick={() => more(limit + 6)}>More evidence</button>
      )}
    </section>
  );
}
type Preview = NonNullable<NonNullable<Data["git"]>["preview"]>;
function Source({ preview, p }: { preview: Preview; p: State }) {
  const max = preview.n;
  return (
    <>
      <div className={s.row}>
        <select
          aria-label="Declaration"
          value={preview.symbols.find((t) => t.name === p.symbol)?.line ?? ""}
          onChange={(e) => {
            const item = preview.symbols.find(
              (t) => t.line === +e.target.value,
            );
            if (item) go({ ...p, symbol: item.name, line: item.line });
          }}
        >
          <option value="">Jump to a declaration</option>
          {preview.symbols.map((t) => (
            <option key={t.line} value={t.line}>
              {t.name} · {t.line}
            </option>
          ))}
        </select>
        <form
          className={s.row}
          onSubmit={(e) => {
            e.preventDefault();
            go({
              ...p,
              line: Number(new FormData(e.currentTarget).get("line")),
              symbol: undefined,
            });
          }}
        >
          <input
            type="number"
            aria-label="Line number"
            min={1}
            max={max}
            name="line"
            defaultValue={preview.line}
            required
          />
          <button>Go</button>
        </form>
      </div>
      <pre className={s.source}>
        {preview.lines.map((l, i) => (
          <div key={i} data-current={preview.start + i === preview.line}>
            <span>{preview.start + i}</span>
            {l}
          </div>
        ))}
      </pre>
      <div className={s.row}>
        <button
          disabled={preview.start <= 1}
          onClick={() =>
            go({
              ...p,
              line: Math.max(1, preview.start - 32),
              symbol: undefined,
            })
          }
        >
          Earlier lines
        </button>
        <small>
          {preview.start}–{preview.start + preview.lines.length - 1} of {max}
        </small>
        <button
          disabled={preview.start + preview.lines.length > max}
          onClick={() =>
            go({
              ...p,
              line: preview.start + preview.lines.length,
              symbol: undefined,
            })
          }
        >
          Later lines
        </button>
      </div>
    </>
  );
}
function Browse({ p, d }: { p: State; d: Data }) {
  const git = d.git,
    history = p.lens === "git",
    preview = history ? git?.preview : d.current;
  const [diff, change] = useState(false);
  const list = git?.items ?? d.list;
  return (
    <>
      <form
        className={s.row}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const query = String(f.get("fileQuery") || "");
          const asOf = String(f.get("date") || "") || undefined;
          go({
            ...p,
            fileQuery: query,
            asOf,
            rev: asOf !== p.asOf ? undefined : p.rev,
            fileRef: query !== (p.fileQuery ?? "") ? undefined : p.fileRef,
            instant: asOf ? undefined : p.instant,
            line: undefined,
            symbol: undefined,
          });
        }}
      >
        {history && (
          <label>
            As of UTC
            <input
              type="date"
              name="date"
              aria-label="As of UTC"
              defaultValue={p.asOf}
              max={day(Date.now())}
            />
          </label>
        )}
        <input
          type="search"
          name="fileQuery"
          aria-label="Filter paths"
          placeholder="Filter paths in this checkout"
          maxLength={160}
          defaultValue={p.fileQuery}
        />
        <button>{history ? "Browse snapshot" : "Find files"}</button>
        {history && (p.asOf || p.rev || p.instant) && (
          <a
            href={url({
              ...p,
              asOf: undefined,
              rev: undefined,
              instant: undefined,
            })}
          >
            Latest commit
          </a>
        )}
      </form>
      {p.instant && (
        <p>Source cutoff · {clock(p.instant)} · selected transcript turn</p>
      )}
      {git?.error ? (
        <p role="alert">{git.error} Choose another date or checkout.</p>
      ) : (
        <>
          {git?.commit ? (
            <div className={s.commit}>
              <GitCommitHorizontal size={25} />
              <b>{git.commit.sha.slice(0, 12)}</b>
              <span>{clock(git.commit.at)}</span>
              <small>Local HEAD · first-parent history</small>
              <a href={url({ ...p, rev: git.commit.sha, fileRef: d.file })}>
                Pin this revision ↗
              </a>
            </div>
          ) : (
            <p>
              Working files on disk · first 96 KB per source. Choose a
              declaration to follow its transcript trail.
            </p>
          )}
          <div className={s.browser}>
            <aside>
              <small>{git?.total ?? d.total} source paths · first 100</small>
              <div>
                {list.map((f) => (
                  <a
                    key={f}
                    aria-current={f === d.file ? "page" : undefined}
                    href={url({
                      ...p,
                      fileRef: f,
                      symbol: undefined,
                      line: undefined,
                    })}
                  >
                    {f}
                  </a>
                ))}
              </div>
            </aside>
            <div>
              <h2>{d.file || "No matching paths"}</h2>
              {git?.changes && git.changes.length > 0 && (
                <>
                  <small>
                    Changes at this path · latest {git.changes.length}
                  </small>
                  <div className={s.timeline}>
                    {git.changes.map((c, i) => (
                      <a
                        key={c.sha}
                        aria-current={i === 0 ? "step" : undefined}
                        title={clock(c.at)}
                        href={url({
                          ...p,
                          rev: c.sha,
                          fileRef: d.file,
                          line: undefined,
                          symbol: undefined,
                        })}
                      >
                        <i />
                        {day(c.at)}
                        <b>{c.sha.slice(0, 8)}</b>
                      </a>
                    ))}
                  </div>
                </>
              )}
              {!preview ? (
                <p>
                  {git?.commit && !git.oid && d.file ? (
                    <>
                      <strong>
                        No eligible file at this path in this snapshot.
                      </strong>{" "}
                      It may have been added later, renamed or excluded.{" "}
                      <a
                        href={url({
                          lens: "git",
                          group: d.group,
                          repoId: d.repo?.id,
                          nextFrom: git.commit.sha,
                          fileRef: d.file,
                          symbol: p.symbol,
                        })}
                      >
                        Leave cutoff and find next change ↗
                      </a>
                    </>
                  ) : (
                    "No readable source preview for this selection. Try another path."
                  )}
                </p>
              ) : (
                <>
                  <div className={s.row}>
                    {git?.difference && (
                      <>
                        <button
                          aria-pressed={!diff}
                          onClick={() => change(false)}
                        >
                          Source
                        </button>
                        <button
                          aria-pressed={diff}
                          onClick={() => change(true)}
                        >
                          Changes from {git.prior?.sha.slice(0, 8)}
                        </button>
                      </>
                    )}
                    <a
                      href={url({
                        lens: history ? "trace" : "git",
                        group: d.group,
                        repoId: d.repo?.id,
                        fileRef: d.file,
                        symbol: p.symbol,
                      })}
                    >
                      {history ? "Trace in current source" : "Git history"} ↗
                    </a>
                    <a
                      href={url({
                        lens: "modules",
                        group: d.group,
                        repoId: d.repo?.id,
                        fileRef: d.file,
                      })}
                    >
                      Current imports ↗
                    </a>
                  </div>
                  {diff && git?.difference ? (
                    <>
                      <small>
                        First difference · old and new line numbers · up to 60
                        lines
                      </small>
                      <pre className={s.source}>
                        {git.difference.lines.map((l, i) => (
                          <div
                            key={i}
                            data-op={!l.a ? "add" : !l.b ? "remove" : "same"}
                          >
                            <span>{l.a ?? "+"}</span>
                            <span>{l.b ?? "−"}</span>
                            {l.text}
                          </div>
                        ))}
                      </pre>
                    </>
                  ) : (
                    <Source p={{ ...p, fileRef: d.file }} preview={preview} />
                  )}
                </>
              )}
            </div>
          </div>
          {history && (
            <p>
              Conversation dates use the selected cutoff. A pinned revision
              limits them to the commit time. Matching wording cannot establish
              authorship.
            </p>
          )}
          {p.symbol && (
            <Evidence
              context={{ ...p, fileRef: d.file }}
              title={"Literal identifier · " + p.symbol}
              hits={d.symbols}
            />
          )}
          {d.file && (
            <Evidence
              context={{ ...p, fileRef: d.file }}
              title={"Filename · " + d.file.split("/").pop()}
              hits={d.exact}
            />
          )}
          {!history && p.symbol && (
            <Evidence title="Related language" hits={d.concepts} />
          )}
        </>
      )}
    </>
  );
}
function Search({ p, d }: { p: State; d: Data }) {
  const r = d.search;
  return (
    <>
      <form
        className={s.row}
        onSubmit={(e) => {
          e.preventDefault();
          go({
            ...p,
            feature: String(new FormData(e.currentTarget).get("phrase")).trim(),
          });
        }}
      >
        <input
          type="search"
          aria-label="Concept"
          required
          maxLength={160}
          name="phrase"
          defaultValue={p.feature}
          placeholder="Search a concept, such as river overflow"
        />
        <button>Search</button>
      </form>
      <div className={s.row}>
        {[
          "river overflow",
          "transcript window",
          "speculative decoding",
          "memory usage",
        ].map((w) => (
          <a key={w} href={url({ ...p, feature: w })}>
            {w} ↗
          </a>
        ))}
      </div>
      {p.feature && r && (
        <>
          <p>
            {r.semantic ? "Local word vectors and text" : "Text matches only"} ·{" "}
            {r.read} of {r.available} source files inspected · up to 96 KB per
            file. Conversations span the project group.{" "}
            {r.semantic && (
              <span>
                {r.sections} sections · {r.reused} reused · {r.stored} saved
              </span>
            )}
          </p>
          <div className={s.split}>
            <div>
              <h3>Current source · {r.results.length}</h3>
              {r.results.map((x) => (
                <article key={x.file}>
                  <small>
                    {x.kind} · line {x.line}
                    {x.similarity != null
                      ? " · cosine " + x.similarity.toFixed(2)
                      : ""}
                  </small>
                  <h4>
                    <a
                      href={url({
                        lens: "trace",
                        group: d.group,
                        repoId: d.repo?.id,
                        fileRef: x.file,
                        line: x.line,
                      })}
                    >
                      {x.file} ↗
                    </a>
                  </h4>
                  <code>{x.text}</code>
                </article>
              ))}
              {!r.results.length && <p>No matching source lines.</p>}
            </div>
            <Evidence title="Conversations" hits={d.concepts} />
          </div>
        </>
      )}
      {p.feature && p.lens === "lineage" && (
        <>
          <p>
            Projects ordered by their earliest indexed phrase match. Source
            examples are current. Shared terms suggest a connection to
            investigate, without proving transfer.
          </p>
          {d.lineage.map((x, i) => (
            <article key={x.id} className={s.lineage}>
              <div>
                <small>
                  {x.first ? day(x.first.at) : "No dated match"} · {x.n}{" "}
                  mentions
                </small>
                <h2>{x.name}</h2>
                <small>
                  {x.checkout} · {x.read} / {x.available} files
                </small>
                {x.code.map((h) => (
                  <a
                    key={h.file}
                    href={url({
                      lens: "trace",
                      group: x.id,
                      repoId: x.repo,
                      fileRef: h.file,
                      line: h.line,
                    })}
                  >
                    {h.file} · {h.line} ↗
                  </a>
                ))}
                {!x.code.length && (
                  <p>No full phrase coverage in sampled source lines.</p>
                )}
              </div>
              <div>
                {x.first && <Quote hit={x.first} />}
                {x.first && i > 0 && d.lineage[0].first && (
                  <div>
                    <a
                      href={
                        "/studio#compare?" +
                        new URLSearchParams({
                          a: d.lineage[0].first.href,
                          b: x.first.href,
                        })
                      }
                    >
                      Compare first mentions with {d.lineage[0].name} ↗
                    </a>
                  </div>
                )}
                {x.first && x.last && (
                  <a
                    href={
                      "/studio#compare?" +
                      new URLSearchParams({ a: x.first.href, b: x.last.href })
                    }
                  >
                    Compare with {day(x.last.at)} ↗
                  </a>
                )}
              </div>
            </article>
          ))}
        </>
      )}
    </>
  );
}
function Modules({ p, d }: { p: State; d: Data }) {
  const r = d.search!;
  const jump = (fileRef: string) => url({ ...p, fileRef });
  return (
    <>
      <p>
        {r.edges.toLocaleString()} resolved local imports · {r.read} /{" "}
        {r.available} current files sampled. Select a module to recenter.
        Dynamic imports and unsupported languages can leave gaps.
      </p>
      <div className={s.row}>
        <select
          value={r.center}
          aria-label="Module"
          onChange={(e) => go({ ...p, fileRef: e.target.value })}
        >
          {r.center && !r.hubs.some(([f]) => f === r.center) && (
            <option>{r.center}</option>
          )}
          {r.hubs.map(([f, n]) => (
            <option key={f} value={f}>
              {f} · {n} links
            </option>
          ))}
        </select>
        {r.center && (
          <a
            href={url({
              lens: "trace",
              group: d.group,
              repoId: d.repo?.id,
              fileRef: r.center,
            })}
          >
            Follow in transcripts ↗
          </a>
        )}
      </div>
      <div className={s.diagram}>
        <div>
          <svg
            viewBox="0 0 900 456"
            aria-hidden="true"
            preserveAspectRatio="none"
          >
            {[r.incoming, r.outgoing].map((side, j) =>
              side.slice(0, 8).map((f, i) => {
                const y = 228 + (i - (Math.min(side.length, 8) - 1) / 2) * 54;
                return (
                  <path
                    key={j + f}
                    d={
                      j
                        ? `M540 228 C630 228 595 ${y} 690 ${y}`
                        : `M210 ${y} C310 ${y} 266 228 360 228`
                    }
                    stroke={j ? "#e8a569" : "#828bef"}
                    strokeWidth={2}
                    fill="none"
                  />
                );
              }),
            )}
          </svg>
          <div>
            {r.incoming.slice(0, 8).map((f) => (
              <a key={f} href={jump(f)} title={f}>
                {f.split("/").pop()} →
              </a>
            ))}
          </div>
          <strong>{r.center || "No resolved links"}</strong>
          <div>
            {r.outgoing.slice(0, 8).map((f) => (
              <a key={f} href={jump(f)} title={f}>
                → {f.split("/").pop()}
              </a>
            ))}
          </div>
        </div>
      </div>
      <div className={s.split}>
        {[r.incoming, r.outgoing].map((list, i) => (
          <div key={i}>
            <h3>
              {i ? "Imports" : "Imported by"} · {list.length}
            </h3>
            {list.map((f) => (
              <a className={s.path} key={f} href={jump(f)}>
                {f} ↗
              </a>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
function Edition({ d, p }: { d: Data; p: State }) {
  const e = d.edition!,
    snap = d.snapshot;
  const monthly = p.periodKey?.length === 7;
  const bars = monthly ? (e.months[0]?.days ?? []) : e.months;
  const peak = Math.max(1, ...bars.map((m) => m.n));
  return (
    <>
      <form
        className={s.row}
        onSubmit={(evt) => {
          evt.preventDefault();
          const f = new FormData(evt.currentTarget);
          go({
            ...p,
            periodKey: String(f.get("year")) + String(f.get("month")),
            fileQuery: String(f.get("file") || ""),
            fileRef: undefined,
          });
        }}
      >
        <input
          aria-label="Year"
          name="year"
          type="number"
          required
          min={1970}
          max={new Date().getUTCFullYear()}
          defaultValue={p.periodKey?.slice(0, 4)}
        />
        <select
          name="month"
          aria-label="Month"
          defaultValue={p.periodKey?.slice(4) ?? ""}
        >
          <option value="">Full year</option>
          {Array.from({ length: 12 }, (_, i) => (
            <option key={i} value={"-" + String(i + 1).padStart(2, "0")}>
              {new Date(2000, i, 1).toLocaleDateString("en-US", {
                month: "long",
              })}
            </option>
          ))}
        </select>
        <input
          aria-label="Source example"
          name="file"
          placeholder="Optional source filename"
          defaultValue={p.fileQuery || p.fileRef}
          maxLength={160}
        />
        <button>Assemble</button>
        <button type="button" onClick={() => window.print()}>
          Print
        </button>
      </form>
      <section className={s.cover}>
        <small>THE DEVELOPMENT RECORD / {p.periodKey}</small>
        <h2>{d.name}</h2>
        <p>
          {e.count} prompts · {e.months.length} recorded{" "}
          {e.months.length === 1 ? "month" : "months"} · {d.repo?.name}
        </p>
        <div className={s.columns} data-daily={monthly}>
          {bars.map((m) => (
            <a
              key={m.key}
              title={m.key + " · " + m.n + " prompts"}
              href={
                monthly
                  ? "/research#time?" +
                    new URLSearchParams({
                      group: d.group,
                      until: p.periodKey + "-" + m.key,
                    })
                  : url({ ...p, periodKey: m.key })
              }
            >
              <b>{m.n}</b>
              <span style={{ height: Math.max(6, (m.n * 145) / peak) }}>
                {m.sources.map((x) => (
                  <i
                    key={x.name}
                    title={x.name + " · " + x.n}
                    style={{ flex: x.n, background: identityColor(x.name) }}
                  />
                ))}
              </span>
              {m.key}
            </a>
          ))}
        </div>
        <div className={s.row}>
          {e.sources.map((h) => (
            <span key={h.name}>
              <i style={{ background: identityColor(h.name) }} />
              {h.name} · {h.n}
            </span>
          ))}
        </div>
      </section>
      {snap?.commit && snap.preview ? (
        <article>
          <small>
            Source plate / {day(snap.commit.at)} ·{" "}
            {snap.commit.sha.slice(0, 10)}
          </small>
          <h3>{snap.file}</h3>
          <p>
            Committed source at the period cutoff. Conversations cover the
            project group.
          </p>
          <pre className={s.source}>
            {snap.preview.lines.slice(0, 12).map((l, i) => (
              <div key={i}>
                <span>{snap.preview!.start + i}</span>
                {l}
              </div>
            ))}
          </pre>
          <a
            href={url({
              lens: "git",
              group: d.group,
              repoId: d.repo?.id,
              fileRef: snap.file,
              rev: snap.commit.sha,
            })}
          >
            Inspect this revision ↗
          </a>
        </article>
      ) : (
        <p>
          No matching source plate for this cutoff. Try a different filename.
        </p>
      )}
      {e.months.map((m, i) => (
        <article className={s.chapter} key={m.key}>
          <div>
            <small>
              {String(i + 1).padStart(2, "0")} / {m.key}
            </small>
            <h2>
              {m.topics
                .slice(0, 3)
                .map((x) => x.name)
                .join(" · ") || m.key}
            </h2>
            {m.priority && (
              <p>
                {m.priority.name} appeared in {m.priority.n} of {m.n} prompts.
              </p>
            )}
          </div>
          <div>
            {m.examples.map((t) => (
              <div key={t.href}>
                <blockquote>{t.text}</blockquote>
                <a href={t.href}>
                  {day(t.at)} · {t.source} · turn {t.turn} ↗
                </a>
              </div>
            ))}
          </div>
        </article>
      ))}
    </>
  );
}
function Panel({ p }: { p: State }) {
  const { data: d, retry } = useResearch(p);
  if (d === undefined) return <ResearchError retry={retry} reset="/lab#git" />;
  if (!d) return <p role="status">Reading local evidence…</p>;
  const state = {
    ...p,
    group: d.group,
    repoId: d.repo?.id,
    ...(p.nextFrom && d.git?.commit
      ? { rev: d.git.commit.sha, nextFrom: undefined }
      : {}),
  };
  return (
    <>
      <div className={s.row}>
        <select
          aria-label="Project"
          value={d.group}
          onChange={(e) =>
            go({
              lens: p.lens,
              group: e.target.value,
              feature: p.feature,
              periodKey: p.periodKey,
            })
          }
        >
          {!d.repo && <option value="">Select project</option>}
          {d.available.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Checkout"
          value={d.repo?.id ?? ""}
          onChange={(e) =>
            go({
              lens: p.lens,
              group: d.group,
              repoId: e.target.value,
              feature: p.feature,
              periodKey: p.periodKey,
              asOf: p.asOf,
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
        {d.repo && d.file && (
          <a
            href={
              "/chronicle#evolution?group=" +
              d.group +
              "&repoId=" +
              d.repo.id +
              "&fileRef=" +
              encodeURIComponent(d.file) +
              "&symbol=" +
              encodeURIComponent(p.symbol || "")
            }
          >
            Symbol history ↗
          </a>
        )}
        <Collect
          href={url({
            ...state,
            rev: d.git?.commit?.sha,
            fileRef: d.git?.file || p.fileRef,
          })}
          title={[
            d.name,
            modes[p.lens],
            p.feature || p.symbol || d.git?.file || p.periodKey,
          ]
            .filter(Boolean)
            .join(" · ")}
        />
      </div>
      {!d.repo ? (
        <p>Choose an available local checkout.</p>
      ) : p.lens === "git" || p.lens === "trace" ? (
        <Browse d={d} p={state} />
      ) : p.lens === "modules" ? (
        <Modules d={d} p={state} />
      ) : p.lens === "edition" ? (
        <Edition d={d} p={state} />
      ) : (
        <Search d={d} p={state} />
      )}
    </>
  );
}
export default function Lab() {
  const p = useResearchRoute(modes, "git");
  const lens = p?.lens ?? "git";
  return (
    <div className={s.lab}>
      <header>
        <small>
          <GitBranch size={16} /> OpenEval / Source history
        </small>
        <h1>{modes[lens]}</h1>
        <a href="/research">
          Project research <ArrowUpRight size={14} />
        </a>
      </header>
      <ResearchViews current="lab" selection={p} />
      <nav>
        {(Object.keys(modes) as Mode[]).map((k) => {
          const Icon = icons[k];
          return (
            <a
              key={k}
              aria-current={k === lens ? "page" : undefined}
              href={url({
                lens: k,
                group: p?.group,
                repoId: p?.repoId,
                fileRef:
                  k === "git" || k === "trace" || k === "modules"
                    ? p?.fileRef
                    : undefined,
                feature:
                  k === "find" || k === "lineage" ? p?.feature : undefined,
              })}
            >
              <Icon size={15} />
              {modes[k]}
            </a>
          );
        })}
      </nav>
      {p && <Panel key={url(p)} p={p} />}
    </div>
  );
}
