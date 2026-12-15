"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import { TextSearch, ArrowRight, BookOpen } from "lucide-react";
import { ResearchSave } from "@/components/ResearchSave";
import PageHeader from "@/components/PageHeader";
import { useEvidence } from "@/components/ResearchViews";
import type { AtlasReport } from "@/lib/atlas/query";
import { identityColor } from "@/lib/identity-color";
import { investigate } from "@/components/reading-library";
import s from "./page.module.css";

type Result = NonNullable<AtlasReport["passages"]>;
function read() {
  const q = new URLSearchParams(location.hash.slice(1));
  return {
    view: "passages",
    corpus: ["archive", "tail", "live"].includes(q.get("corpus") || "")
      ? q.get("corpus")!
      : "combined",
    deep: true,
    semantic: q.get("mode") !== "literal",
    feature: q.get("q")?.trim().slice(0, 160) || "",
    project: q.get("project") || "",
    source: q.get("source") || "",
    role: q.get("role") || "",
    since: q.get("since") || undefined,
    until: q.get("until") || undefined,
    automation: q.has("automation"),
    sort: q.get("sort") || "recent",
    page: Number(q.get("page")) || 1,
  };
}
export default function Passages() {
  const [p, set] = useState<ReturnType<typeof read>>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const sync = () => set(read());
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const invalidDates = !!(p?.since && p.until && p.since > p.until);
  const active = p && p.feature.length >= 2 && !invalidDates;
  const data = useEvidence<AtlasReport>(
    active ? JSON.stringify(p) : "",
    attempt,
  );
  const result = data?.passages;
  const warmed = useRef("");
  const prepareSearch=useCallback(()=>{
    if (!p || !p.semantic || warmed.current === p.corpus || active) return;
    warmed.current = p.corpus;
    // Start the reader on focus. Never send unfinished query text.
    void fetch("/api/atlas", {
      method: "POST",
      headers: { "Content-Type": "application/json","X-OpenEval-Prepare":"1" },
      body: JSON.stringify({
        view: "passages",
        corpus: p.corpus,
        deep: true,
        semantic: true,
      }),
    }).then(r=>{
      if(!r.ok&&warmed.current===p.corpus)warmed.current="";
    }).catch(() => {
      if(warmed.current===p.corpus)warmed.current = "";
    });
  },[p,active]);
  useEffect(()=>{
    if(!p||!p.semantic||active)return;
    const start=()=>{if(!document.hidden)prepareSearch()};
    const timer=setTimeout(start,180);
    document.addEventListener("visibilitychange",start);
    return ()=>{clearTimeout(timer);document.removeEventListener("visibilitychange",start)};
  },[p,active,prepareSearch]);
  function corpusHref(id: string) {
    const next = new URLSearchParams(location.hash.slice(1));
    next.set("corpus", id);
    for (const field of ["page", "source", "project"]) next.delete(field);
    return "#" + next;
  }
  function changePage(n: number) {
    const q = new URLSearchParams(location.hash.slice(1));
    q.set("page", String(n));
    location.hash = q.toString();
    document.getElementById("matches")?.focus();
  }
  function hit(h: Result["exact"][number]) {
    return (
      <article key={h.href}>
        <div className={s.meta}>
          <span style={{ borderColor: identityColor(h.source) }}>
            {h.source}
          </span>{" "}
          {h.role === "user" ? "You" : "Assistant"} ·{" "}
          {new Date(h.at).toLocaleDateString(undefined, {
            year: "numeric",
            month: "short",
            day: "numeric",
          })}{" "}
          · Turn {h.turn.toLocaleString()}
          {p?.corpus === "combined" &&
            (h.href.startsWith("/passages/read#")
              ? " · Verified log"
              : " · Session index")}
        </div>
        <h3>
          {h.project?.split("/").filter(Boolean).at(-1) || "Unknown project"}
        </h3>
        <p>
          {h.text
            .split(
              new RegExp(
                "(" + p!.feature.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")",
                "gi",
              ),
            )
            .map((x, i) => (i % 2 ? <mark key={i}>{x}</mark> : x))}
        </p>
        <div className={s.links}>
          <a href={h.href}>
            <BookOpen size={15} />
            Read turn
          </a>
          {!h.href.startsWith("/passages/read#") ? (
            <a href={investigate(h.href, p?.feature, h.group)}>
              Investigate <ArrowRight size={15} />
            </a>
          ) : (
            <ResearchSave
              href={h.href}
              title={p?.feature + " · " + h.project + " · Turn " + h.turn}
            />
          )}
        </div>
      </article>
    );
  }
  return (
    <main className={s.page}>
      <PageHeader
        title="Deep search"
        icon={TextSearch}
        subtitle="Search the dialogue inside indexed sessions. Follow an exact phrase or find related language across projects."
      />
      {p && (
        <nav aria-label="Search collection" className={s.corpora}>
          {[
            ["combined", "Conversations", "Sessions and growing logs"],
            ["live", "Session index", "Live revisions only"],
            ["archive", "Archive", "Verified JSONL captures"],
            ["tail", "Growing logs", "Large Codex and Claude files"],
          ].map(([id, title, hint]) => {
            return (
              <a
                key={id}
                aria-current={p.corpus === id ? "page" : undefined}
                href={corpusHref(id)}
              >
                <b>{title}</b>
                <small>{hint}</small>
              </a>
            );
          })}
        </nav>
      )}
      {p && (
        <form
          key={JSON.stringify(p)}
          onSubmit={(e) => {
            e.preventDefault();
            const q = new URLSearchParams({ corpus: p.corpus });
            new FormData(e.currentTarget).forEach((v, k) => {
              if (String(v).trim()) q.set(k, String(v).trim());
            });
            if ((q.get("q")?.length ?? 0) >= 2) {
              if (location.hash.slice(1) === q.toString()) retry((n) => n + 1);
              else location.hash = q.toString();
            }
          }}
        >
          <div className={s.search}>
            <input
              onFocus={prepareSearch}
              aria-label="Search passages"
              name="q"
              type="search"
              required
              pattern=".*\S.*\S.*"
              minLength={2}
              maxLength={160}
              defaultValue={p.feature}
              placeholder="What were you trying to build?"
            />
            <button>
              Search <ArrowRight size={16} />
            </button>
          </div>
          <div className={s.options}>
            <label>
              Speaker
              <select name="role" defaultValue={p.role}>
                <option value="">Both</option>
                <option value="user">You</option>
                <option value="assistant">Assistant</option>
              </select>
            </label>
            {(p.corpus === "live" || p.corpus === "combined") && (
              <label>
                Project contains
                <input
                  name="project"
                  placeholder="Any project"
                  defaultValue={p.project}
                  maxLength={160}
                />
              </label>
            )}
            <label>
              Harness
              <input
                name="source"
                list="harness"
                placeholder="All harnesses"
                defaultValue={p.source}
                maxLength={180}
              />
            </label>
            <datalist id="harness">
              {data?.sources.map(([name]) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <label>
              From · UTC
              <input name="since" type="date" defaultValue={p.since} />
            </label>
            <label>
              Through · UTC
              <input name="until" type="date" defaultValue={p.until} />
            </label>
            <label>
              Order
              <select name="sort" defaultValue={p.sort}>
                <option value="recent">Newest first</option>
                <option value="first">Oldest first</option>
              </select>
            </label>
          </div>
          <div className={s.links}>
            <label>
              <input
                name="mode"
                type="checkbox"
                value="literal"
                defaultChecked={!p.semantic}
              />{" "}
              Exact only
            </label>
            <label>
              <input
                name="automation"
                type="checkbox"
                defaultChecked={p.automation}
              />{" "}
              Include automation
            </label>
            <a href={"#corpus=" + p.corpus}>Reset</a>
            {active && (
              <ResearchSave
                href={"/passages" + location.hash}
                title={p.corpus + " search · " + p.feature}
              />
            )}
          </div>
        </form>
      )}
      <div id="matches" tabIndex={-1} role="status">
        {invalidDates ? (
          "Choose an end date on or after the start date."
        ) : !active ? (
          <p>
            Try a phrase you remember, a file name or a design decision. Search
            covers indexed user and assistant turns with timestamps. Tool output
            and private reasoning are excluded.
          </p>
        ) : data === null ? (
          "Searching local passages…"
        ) : !result ? (
          <button onClick={() => retry((n) => n + 1)}>
            Search unavailable. Retry
          </button>
        ) : (
          <>
            {result.stats.covered.toLocaleString()} of{" "}
            {result.stats.sessions.toLocaleString()}{" "}
            {p?.corpus === "archive" ? "indexed captures" : "indexed chats"} ·{" "}
            {result.stats.rows.toLocaleString()} dialogue turns ·{" "}
            {result.stats.short.toLocaleString()} abbreviated ·{" "}
            {result.stats.spans.toLocaleString()} vector passages scored
            {result.growing && (
              <p>
                {result.growing.covered} of {result.growing.logs} growing logs
                searched · {result.growing.turns.toLocaleString()} log turns ·{" "}
                {result.growing.duplicates} overlapping matches merged
              </p>
            )}
            {p?.corpus === "live" &&
              result.stats.covered < result.stats.sessions && (
                <p>
                  Some sessions have no searchable copy at this revision. Large
                  active logs may have a verified prefix.{" "}
                  <a href={corpusHref("tail")}>
                    Search growing logs for this phrase →
                  </a>
                </p>
              )}
            {(result.stats.failed > 0 || result.stats.capped) && (
              <strong>
                {" "}
                · Partial results{" "}
                {result.stats.capped
                  ? "(result limit reached)"
                  : "(some data unavailable)"}
              </strong>
            )}
          </>
        )}
      </div>
      {result && (
        <div className={s.columns}>
          <section>
            <h2>Exact phrase</h2>
            <small>
              {result.total.toLocaleString()} turns in{" "}
              {result.chats.toLocaleString()}{" "}
              {p?.corpus === "archive" ? "captures" : "chats"}
            </small>
            {result.exact.length ? (
              result.exact.map(hit)
            ) : (
              <p>
                No exact match in this selection. Try fewer words or clear a
                filter.
              </p>
            )}
            {result.total > 24 && (
              <div className={s.links}>
                <button
                  disabled={result.page === 1}
                  onClick={() => changePage(result.page - 1)}
                >
                  Previous
                </button>
                {result.page} / {Math.ceil(result.total / 24)}
                <button
                  disabled={result.page * 24 >= result.total}
                  onClick={() => changePage(result.page + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </section>
          {p?.semantic && (
            <section>
              <h2>Similar language</h2>
              <small>Local word vectors · one suggestion per chat</small>
              {result.related.length ? (
                result.related.map(hit)
              ) : (
                <p>
                  {result.stats.spans
                    ? "No close suggestions for this phrase."
                    : "No vector scores available. Try English words or check index coverage."}
                </p>
              )}
            </section>
          )}
        </div>
      )}
    </main>
  );
}
