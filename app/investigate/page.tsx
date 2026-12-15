"use client";
import { Workspaces } from "@/components/Workspaces";
import { researchUrl } from "@/components/research-routes";
import { useEvidence } from "@/components/ResearchViews";
import { useState, useEffect } from "react";
import {
  BookOpen,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Search,
  History,
  Lightbulb,
  Code2,
  MessagesSquare,
} from "lucide-react";

import {
  useReading,
  investigate,
  transcriptLink,
} from "@/components/reading-library";
import { identityColor } from "@/lib/identity-color";
import { Collect } from "@/app/research/Notebook";
import s from "./work.module.css";

type Selection = {
  read: string;
  group: string;
  repoId: string;
  feature: string;
};
const empty = { read: "", group: "", repoId: "", feature: "" };
function readSelection() {
  const q = new URLSearchParams(location.hash.slice(1));
  return {
    read: transcriptLink(q.get("read") || "") || "",
    group: q.get("group") || "",
    repoId: q.get("repoId") || "",
    feature: (q.get("feature") || "").slice(0, 160),
  };
}
function Source({
  group,
  repoId,
  file,
  rev,
  line,
}: {
  group: string;
  repoId: string;
  file: string;
  rev: string;
  line: number;
}) {
  const d = useEvidence(
    JSON.stringify({
      view: "lab",
      lens: "git",
      group,
      repoId,
      fileRef: file,
      rev,
      line,
    }),
  );
  const code = d?.git?.preview;
  if (!code)
    return (
      <p role="status">
        {d === null
          ? "Reading the historical file…"
          : "No source preview available for this change."}
      </p>
    );
  return (
    <div className={s.code}>
      <a
        href={researchUrl(
          { lens: "git", group, repoId, fileRef: file, rev, line },
          "lab",
        )}
      >
        {file} ↗
      </a>
      <pre>
        {code.lines.map((text, i) => (
          <span key={i} data-current={i + code.start === line}>
            <small>{code.start + i}</small>
            {text}
            {"\n"}
          </span>
        ))}
      </pre>
    </div>
  );
}
export default function Investigation() {
  const { rows: recent } = useReading();
  const [params, update] = useState<Selection>(),
    [panel, show] = useState("History"),
    [step, seek] = useState(0),
    [commit, pinCommit] = useState(""),
    [side, flip] = useState("Evidence"),
    [split, width] = useState(50);
  useEffect(() => {
    function restore() {
      const next = readSelection();
      update(next);
      const q = new URLSearchParams(location.hash.slice(1));
      flip(
        q.get("pane") === "Evidence"
          ? "Evidence"
          : next.read
            ? "Transcript"
            : "Evidence",
      );
      const ratio = Number(q.get("split"));
      width(ratio>=33&&ratio<=67?ratio:50);
      const index = Number(q.get("step"));
      seek(Number.isInteger(index) && index >= 0 && index < 49 ? index : 0);
      pinCommit(q.get("commit") || "");
      const view = q.get("view");
      show(view && ["History","Turns","Source","Ideas"].includes(view)?view:"History");
    }
    if(!location.hash)try{
      const prior=localStorage.getItem("oe.last-investigation");
      if(prior?.startsWith("/investigate#")&&prior.length<=16000)history.replaceState(null,"",prior);
    }catch{}
    restore();
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, []);
  const { read, group, repoId, feature } = params ?? empty;
  const d = useEvidence(
    params
      ? JSON.stringify({
          view: "lab",
          lens: "rebuild",
          group: group || undefined,
          repoId: repoId || undefined,
          feature,
        })
      : "",
  );
  const ideas = useEvidence(
    panel === "Ideas"
      ? JSON.stringify({ view: "lab", lens: "ideas", feature })
      : "",
  );
  const story = d?.journey?.story,
    events = story?.events ?? [],
    x = commit
      ? events.find((e) => e.sha === commit)
      : (events[step] ?? events[0]);
  useEffect(() => {
    if (commit && x) {
      seek(story?.events.indexOf(x) ?? 0);
      pinCommit("");
    }
  }, [commit, x, story]);
  function change(p: Partial<Selection>) {
    const next = { ...(params ?? empty), ...p };
    const destination=new URLSearchParams(investigate(next.read,next.feature,next.group,next.repoId).split("#")[1]);
    destination.set("split",String(split));
    destination.set("view",panel);
    destination.set("pane",p.read?"Transcript":side);
    if(next.group===group&&next.repoId===repoId&&next.feature===feature){
      destination.set("step",String(step));
      if(x)destination.set("commit",x.sha);
    }
    location.hash=destination.toString();
  }
  const selected = read ? new URLSearchParams(read.split("?")[1]) : undefined;
  const target = selected?.get("turn") || selected?.get("seek");
  const title = feature || story?.anchor || d?.name || "Project";
  const file = x?.kind === "D" ? x.former : x?.file;
  const rev = x?.kind === "D" ? x.parent : x?.sha;
  const href =
    investigate(read, feature, d?.group || group, d?.repo?.id || repoId) +
    "&step=" +
    step +
    "&view=" +
    panel +
    "&split=" +
    split +
    "&pane=" +
    side +
    (x ? "&commit=" + x.sha : "");
  useEffect(()=>{
    if(!params||!(read||group||repoId||feature))return;
    try{localStorage.setItem("oe.last-investigation",href);}catch{}
  },[href,params,read,group,repoId,feature]);
  return (
    <div className={s.workspace}>
      <header className={s.bar}>
        <h1>Investigate</h1>
        <div className={s.tools}>
          <Workspaces
            href={href}
            label={[
              title,
              panel,
              x?.sha.slice(0, 8),
              file?.split("/").at(-1),
              target ? "Turn " + target : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          />
          <a href={"/passages#q=" + encodeURIComponent(feature)}>Deep search</a>
          <a href="/collection/reading">Reading library</a>
          {(read||group||repoId||feature)&&<button onClick={()=>{
            try{localStorage.removeItem("oe.last-investigation");}catch{}
            history.pushState(null,"","/investigate");update(empty);show("History");seek(0);pinCommit("");flip("Evidence");width(50);
            window.dispatchEvent(new Event("oe:workspace"));
          }}>New investigation</button>}
          {read && <Collect href={href} title={title.slice(0, 230)} />}
          <label className={s.split}>
            Split
            <input
              type="range"
              aria-label="Transcript width"
              value={split}
              min={33}
              max={67}
              onChange={(e) => width(+e.target.value)}
            />
          </label>
        </div>
      </header>
      <div className={s.tools}>
        <select
          aria-label="Project"
          value={d?.group || group}
          onChange={(e) => change({ group: e.target.value, repoId: "" })}
        >
          {d?.available.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Checkout"
          value={d?.repo?.id || repoId}
          onChange={(e) => change({ repoId: e.target.value })}
        >
          {d?.repos.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <form
          className={s.find}
          onSubmit={(e) => {
            e.preventDefault();
            change({
              feature: String(
                new FormData(e.currentTarget).get("term") || "",
              ).trim(),
            });
          }}
        >
          <Search size={16} />
          <input
            name="term"
            aria-label="Feature or path"
            key={feature}
            defaultValue={feature}
            placeholder="Feature or path"
            maxLength={160}
          />
          <button>Trace</button>
        </form>
      </div>
      <div className={s.switch}>
        {["Transcript", "Evidence"].map((k) => (
          <button aria-pressed={side === k} key={k} onClick={() => flip(k)}>
            {k}
          </button>
        ))}
      </div>
      <div
        className={s.desk}
        data-side={side}
        style={{ "--split": split + "%" } as React.CSSProperties}
      >
        <section className={s.paper}>
          <div className={s.bar}>
            <h2>
              <BookOpen size={18} /> {selected?.get("sourceId") || "Transcript"}
              {target ? " · Turn " + target : ""}
            </h2>
            {read && (
              <a href={read}>
                Open full page <ArrowUpRight size={15} />
              </a>
            )}
          </div>
          {read ? (
            <iframe title="Pinned transcript" src={read + "&desk=1"} />
          ) : (
            <div className={s.scroll}>
              <h3>Choose a conversation</h3>
              <p>
                Pick a recent read or open a related turn from the evidence
                pane. The transcript stays in place as you explore.
              </p>
              {recent.map((r) => (
                <button
                  className={s.pick}
                  key={r.id}
                  onClick={() => change({ read: r.href })}
                >
                  {r.title || r.source} · Turn {r.turn}{" "}
                  <small>{new Date(r.at).toLocaleDateString()}</small>
                </button>
              ))}
              <a href="/inventions">Find an idea →</a>
            </div>
          )}
        </section>
        <section className={s.paper}>
          <nav className={s.tabs} aria-label="Evidence panels">
            {(
              [
                ["History", History],
                ["Source", Code2],
                ["Turns", MessagesSquare],
                ["Ideas", Lightbulb],
              ] as const
            ).map(([k, Icon]) => (
              <button
                key={String(k)}
                aria-pressed={panel === k}
                onClick={() => show(String(k))}
              >
                <Icon size={16} />
                {String(k)}
              </button>
            ))}
          </nav>
          <div className={s.scroll} key={panel}>
            {panel === "Ideas" ? (
              <>
                <h2>{feature || "Recurring ideas"}</h2>
                {!ideas ? (
                  <p role="status">
                    {ideas === null
                      ? "Comparing project histories…"
                      : "Ideas unavailable."}
                  </p>
                ) : (
                  <>
                    <p>
                      Exact phrases across all sampled projects. Pick a turn to
                      keep it beside the current source.
                    </p>
                    {ideas.atlas?.items.slice(0, 12).map((t) => (
                      <details key={t.name} open={!!feature}>
                        <summary>
                          {t.name} · {t.chats} chats · {t.gap} day gap
                        </summary>
                        {t.samples.map((hit) => (
                          <article key={hit.href} className={s.hit}>
                            <small>
                              {new Date(hit.at).toISOString().slice(0, 10)} ·{" "}
                              {hit.source}
                            </small>
                            <p>{hit.text}</p>
                            <button onClick={() => change({ read: hit.href })}>
                              Read turn {hit.turn}
                            </button>
                          </article>
                        ))}
                      </details>
                    ))}
                    {!!feature && (
                      <>
                        <h3>Similar language</h3>
                        <p>These are suggestions from local word vectors.</p>
                        {ideas.atlas?.related?.items.map((t) => (
                          <article key={t.hit.href} className={s.hit}>
                            <small>
                              {t.name} · {t.similarity.toFixed(2)} similarity
                            </small>
                            <p>{t.hit.text}</p>
                            <button
                              onClick={() => change({ read: t.hit.href })}
                            >
                              Read turn {t.hit.turn}
                            </button>
                          </article>
                        ))}
                        {!ideas.atlas?.related?.items.length && (
                          <p>No related turns available.</p>
                        )}
                      </>
                    )}
                  </>
                )}
              </>
            ) : !d ? (
              <p role="status">
                {d === null
                  ? "Matching local history…"
                  : "History unavailable. Try a different search."}
              </p>
            ) : (
              <>
                <h2>{title}</h2>
                {commit && !x && (
                  <p role="alert">
                    Saved commit unavailable in these results.{" "}
                    <button
                      onClick={() => {
                        pinCommit("");
                        seek(0);
                      }}
                    >
                      Show current results
                    </button>
                  </p>
                )}
                <p>
                  {story?.primary ?? 0} matching commits ·{" "}
                  {story?.references ?? 0} sampled mentions. Links indicate
                  possible connections.
                </p>
                {panel !== "Turns" &&
                  (x ? (
                    <>
                      <div className={s.bar}>
                        <button
                          aria-label="Earlier commit"
                          disabled={!step}
                          onClick={() => seek(step - 1)}
                        >
                          <ChevronLeft size={16} />
                        </button>
                        <span>
                          {step + 1} / {events.length} ·{" "}
                          {new Date(x.at).toISOString().slice(0, 10)}
                        </span>
                        <button
                          aria-label="Later commit"
                          disabled={step === events.length - 1}
                          onClick={() => seek(step + 1)}
                        >
                          <ChevronRight size={16} />
                        </button>
                      </div>
                      <div className={s.trail}>
                        {events.map((e, i) => (
                          <button
                            key={e.sha}
                            title={e.title}
                            aria-label={e.sha.slice(0, 8) + " " + e.title}
                            aria-pressed={i === step}
                            onClick={() => seek(i)}
                          >
                            <span
                              style={{
                                height:
                                  8 +
                                  40 *
                                    Math.sqrt(
                                      e.files /
                                        Math.max(...events.map((y) => y.files)),
                                    ),
                              }}
                            />
                          </button>
                        ))}
                      </div>
                      <small>
                        {x.sha.slice(0, 8)} · {x.files} files · {x.added} added
                        · {x.removed} removed
                      </small>
                      <h3>{x.title}</h3>
                      {panel === "Source" ? (
                        file && rev && d.repo ? (
                          <Source
                            group={d.group}
                            repoId={d.repo.id}
                            rev={rev}
                            file={file}
                            line={x.line}
                          />
                        ) : (
                          <p>Source unavailable.</p>
                        )
                      ) : (
                        <>
                          <button
                            className={s.pick}
                            onClick={() => show("Source")}
                          >
                            {file} · L{x.line} →
                          </button>
                          {x.before && (
                            <pre className={s.minus}>{x.before}</pre>
                          )}
                          {x.after && <pre className={s.plus}>{x.after}</pre>}
                        </>
                      )}
                    </>
                  ) : (
                    <p>
                      No commit found. Try another checkout or a shorter term.
                    </p>
                  ))}
                {panel !== "Source" && (
                  <>
                    <h3>
                      {panel === "Turns"
                        ? "Conversation timeline"
                        : "Nearby mentions"}
                    </h3>
                    {(panel === "Turns" ? story?.quotes : x?.links)?.map(
                      (t) => (
                        <article key={t.href} className={s.hit}>
                          <small>
                            <i
                              style={{ background: identityColor(t.source) }}
                            />{" "}
                            {t.source} ·{" "}
                            {new Date(t.at).toISOString().slice(0, 10)}
                          </small>
                          <p>{t.text}</p>
                          <button
                            onClick={() => {
                              change({
                                read: t.href,
                                group: d.group,
                                repoId: d.repo?.id,
                              });
                              flip("Transcript");
                            }}
                          >
                            Read turn {t.turn} here
                          </button>
                        </article>
                      ),
                    )}
                    {!x?.links.length && panel === "History" && (
                      <button onClick={() => show("Turns")}>
                        Browse other mentions
                      </button>
                    )}
                  </>
                )}
                <a
                  href={
                    "/inventions#rebuild?" +
                    new URLSearchParams({
                      group: d.group,
                      repoId: d.repo?.id || "",
                      feature,
                    })
                  }
                >
                  Full feature history ↗
                </a>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
