"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { takeReturnedResult } from "./TranscriptReturn";
import { ArrowLeft, ArrowUpRight, DatabaseZap, RefreshCw, Search } from "lucide-react";
import { useRedactedShow } from "@/lib/use-redaction";
import { compactDisplayPath } from "@/lib/redaction";
import { fmtNumFull, fmtRel } from "@/lib/format";
import { identityColor } from "@/lib/identity-color";
import { resultCopy, resultHref, searchSummary, indexMessage } from "./collection-results";
import { SEARCH_LIMIT, useCollectionSearch } from "./useCollectionSearch";

function highlight(value: string) {
  return value.split(/«([^«»]+)»/gu).map((part, i) => i % 2 ? <mark key={i}>{part}</mark> : part);
}

interface Props {
  active: boolean;
  query: string;
  legacy: boolean;
  generatedAtMs: number;
  sources: ReadonlyArray<{id: string; label: string}>;
  onSelect: (section: string) => void;
}

export default function CollectionSearch({active, query, legacy, generatedAtMs, sources, onSelect}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const {draft, setDraft, submit, hits, error, index, monitorIndex} = useCollectionSearch(query, legacy, active);
  const fields = useMemo(() => (hits ?? []).flatMap(h => [h.project, h.file, h.title, h.snippet]), [hits]);
  const {show, redact} = useRedactedShow(fields, {secrets: true});
  const indexing = index.status === "running" || index.status === "stopping";
  const term = draft.trim();
  const searching = active && !!term && !hits && !error;
  const warning = index.error || indexMessage(index.status);
  const deep = term.length >= 2 && term.length <= 160 ? "/passages#" + new URLSearchParams({q: term}) : "/passages";
  const progress = index.progress;
  const results = useRef<HTMLOListElement>(null);
  const [opened, setOpened] = useState<string>();
  useEffect(() => {
    setOpened(undefined);
    if (!hits) return;
    const links = Array.from(results.current?.querySelectorAll("a") ?? []);
    const index = takeReturnedResult(links.map(a => a.pathname + a.search));
    if (index === undefined) return;
    const anchor = links[index];
    setOpened(anchor.pathname + anchor.search);
    const frame = requestAnimationFrame(() => {
      // Typing or moving focus while the results loaded takes precedence.
      if (!anchor.isConnected || (document.activeElement !== document.body && document.activeElement !== anchor)) return;
      anchor.focus({ preventScroll: true });
      anchor.scrollIntoView({ block: "center", behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [hits]);

  function browse() {
    if (!active || !location.hash) onSelect("sessions");
    submit(draft);
    input.current?.focus({preventScroll: true});
  }

  return <div id="sessions" className="collection-finder">
    <form id="find-session" className="collection-launch" role="search" aria-label="Search the collection"
      onSubmit={e => {e.preventDefault(); browse();}}>
      {searching ? <RefreshCw size={18} className="animate-spin" aria-hidden /> : <Search size={18} aria-hidden />}
      <input type="search" ref={input} aria-label="Search recorded excerpts" maxLength={512}
        placeholder="Search excerpts" value={draft} onChange={e => {
          setDraft(e.target.value);
          if (active && !e.target.value) submit("");
        }}/>
      <button type="submit" disabled={active && (!term || (searching && term === query))}>
        {term || active ? "Search" : <>Browse<span> sessions</span></>}
      </button>
    </form>
    {active && <>
      <div className="finder-actions">
        <button onClick={() => {submit(""); onSelect("all"); window.scrollTo({top: 0}); input.current?.focus({preventScroll:true});}}>
          <ArrowLeft size={15} aria-hidden />Full report
        </button>
        <Link href={deep} prefetch={false}>Deep search <ArrowUpRight size={15} aria-hidden /></Link>
        <button disabled={index.status === "stopping"} onClick={() => void monitorIndex(indexing ? "stop" : "start")}>
          <DatabaseZap size={15} aria-hidden />
          {index.status === "stopping" ? "Stopping…" : indexing ? "Stop indexing" : "Update index"}
        </button>
      </div>
      {(progress || warning) && <p className="finder-index" role="status">
        {progress && <span>{fmtNumFull(progress.total - progress.remaining)} of {fmtNumFull(progress.total)} files indexed. </span>}
        {warning && <span className="text-warn">{warning}</span>}
      </p>}
      {error && <p className="finder-retry" role="alert">{error} <button onClick={() => submit(draft)}>Retry</button></p>}
      <p role="status" className="finder-summary">
        {searching ? "Searching saved excerpts…" : hits ? searchSummary(hits.length, SEARCH_LIMIT) : ""}
      </p>
      {hits?.length === 0 && <p className="text-sm text-fg-muted mb-4">
        Try fewer words. Deep search can also find passages outside these excerpts.
      </p>}
      {!!hits?.length && <ol ref={results} className="finder-results">
        {hits.slice(0, SEARCH_LIMIT).map((h, i) => {
          const href = resultHref(h, query);
          const returning = opened === href;
          const label = sources.find(s => s.id === h.sourceId)?.label || h.sourceId;
          const project = compactDisplayPath(h.project, redact);
          const {headline, detail, highlighted} = resultCopy(show(h.title), show(h.snippet));
          const title = headline || project || "Untitled session";
          return <li key={h.file}>
            <Link prefetch={false} href={href} data-returned={returning || undefined}>
              <span className="finder-meta">
                <span><i style={{background:identityColor(h.sourceId)}}/>{label}</span>
                {project && project !== title && <span>{project}</span>}
                {returning && <span className="finder-opened">Last opened · {i + 1} of {Math.min(hits.length, SEARCH_LIMIT)}</span>}
                {!h.sessionId && h.excerpt && <span>Saved text</span>}
                {h.at > 0 && <span>{fmtRel(h.at, generatedAtMs)}</span>}
              </span>
              <strong>{highlighted ? highlight(title) : title}</strong>
              {detail && <span className="finder-excerpt">{highlight(detail)}</span>}
              <ArrowUpRight size={17} aria-hidden />
            </Link>
          </li>;
        })}
      </ol>}
    </>}
  </div>;
}
