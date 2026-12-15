"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, FileText, Hash, Search, Timer } from "lucide-react";
import clsx from "clsx";
import type { ReplayManifest } from "@/lib/replay/types";
import type { Investigation, InvestigationMode } from "@/lib/replay/investigate";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { useRedactedShow } from "@/lib/use-redaction";
import { HighlightText, RecordedSearchLinks } from "./TranscriptSearch";
import { literalPattern } from "@/lib/live/reader-text";
import { fmtDuration, fmtInt, fmtTime } from "@/lib/format";

const views = { all: "All events", prompts: "Your prompts", chat: "Conversation", tools: "Tools", errors: "Errors", slow: "Slowest calls" };
const control = "inline-flex items-center justify-center gap-1.5 min-h-11 rounded-md border border-bd px-3 text-xs text-fg-muted hover:bg-bg-elev disabled:opacity-50";
const selected = "border-accent text-accent-soft bg-bg-elev";

async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Could not load session evidence.");
  return body;
}

export default function TranscriptInvestigation({ sourceId, sessionId, children, jump, brief }: {
  sourceId: string; sessionId: string; children: ReactNode; jump?: ReactNode; brief: ReactNode;
}) {
  const params = useSearchParams();
  const initial = params.get("inspect") || "";
  const active = Object.hasOwn(views, initial);
  type Panel = "search" | "jump" | "brief";
  const [panel, setPanel] = useState<Panel | null>(active ? "search" : params.has("evidenceId") ? "brief" : null);
  const [more, showMore] = useState(false);
  const toggle = (next: Panel) => setPanel(value => value === next ? null : next);
  return <section className="reader-tools" aria-label="Session tools">
    <div className="reader-actions">
      <button type="button" aria-expanded={panel === "search"} onClick={() => toggle("search")}>
        <Search size={16} aria-hidden/> Search session
      </button>
      {jump && <button type="button" aria-expanded={panel === "jump"} onClick={() => toggle("jump")}>
        <Hash size={15} aria-hidden/> Go to turn
      </button>}
      <button type="button" aria-expanded={more} className="reader-more" onClick={() => showMore(!more)}>
        More <ChevronDown size={14} aria-hidden />
      </button>
      <div className="reader-secondary" data-open={more || undefined}>
      <button type="button" aria-expanded={panel === "brief"} onClick={() => toggle("brief")}>
        <FileText size={15} aria-hidden/> Session brief
      </button>
      {children}
      </div>
    </div>
    {panel === "jump" && jump}
    {panel === "brief" && brief}
    {panel === "search" && <div className="investigation py-3">
      <InvestigationPanel key={JSON.stringify([sourceId, sessionId, params.get("find")])}
        sourceId={sourceId} sessionId={sessionId} fromCollection={params.has("excerpt") || params.has("pathHint")}
        initial={active ? initial as InvestigationMode : "all"} initialTool={params.get("tool") ?? ""} initialText={params.get("find")?.slice(0, 512) ?? ""} />
    </div>}
  </section>;
}

function InvestigationPanel({ sourceId, sessionId, initial, initialTool, initialText, fromCollection }: {
  sourceId: string; sessionId: string; initial: InvestigationMode; initialTool: string; initialText: string; fromCollection: boolean;
}) {
  const [manifest, setManifest] = useState<ReplayManifest>();
  const [batch, setBatch] = useState(0);
  const [indexing, setIndexing] = useState(true);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const visibility = () => setHidden(document.hidden);
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  const [mode, setMode] = useState(initial);
  const [tool, setTool] = useState(initialTool);
  const [text, setText] = useState(initialText);
  const [expandTerms, setExpandTerms] = useState(fromCollection);
  const q = useDebouncedValue(text.trim(), 250);
  const [focus, setFocus] = useState("");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [searchError, setSearchError] = useState("");
  const [result, setResult] = useState<{ key: string; value: Investigation }>();
  const base = new URLSearchParams({sourceId, sessionId}).toString();

  const [completedBatch, setCompletedBatch] = useState(-1);
  useEffect(() => {
    if (paused || hidden || completedBatch === batch) return;
    const controller = new AbortController();
    setError(""); setIndexing(true);
    async function index() {
      let generation: string | undefined;
      // Each advance consumes at most 240 events. Yield between batches and
      // let the reader decide whether to continue on very large recordings.
      for (let i = 0; i < 32 && !controller.signal.aborted; i++) {
        const request = new URLSearchParams(base);
        if (generation) request.set("generation", generation);
        const next = await read<ReplayManifest>("/api/collection/replay?" + request, controller.signal);
        if (controller.signal.aborted) return;
        generation = next.generation;
        if (!next.continuation || i === 0 || (i+1) % 8 === 0) setManifest(next);
        if (!next.continuation) break;
        await new Promise((resolve) => setTimeout(resolve, 45));
      }
    }
    void index().catch((e) => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) { setIndexing(false); setCompletedBatch(batch); } });
    return () => controller.abort();
  }, [base, batch, completedBatch, paused, hidden]);

  const generation = manifest?.generation;
  const fallback = expandTerms && q === initialText && mode === initial && !tool;
  const key = JSON.stringify([base, generation, mode, tool, q, page, fallback]);
  const updateInput = (newPage = 1) => { setPage(newPage); setFocus(""); };
  useEffect(() => {
    if (!generation || hidden || q !== text.trim()) return;
    const controller = new AbortController();
    setSearchError("");
    const p = new URLSearchParams({sourceId, sessionId, generation, mode, tool, q, page: String(page), focus});
    if (fallback) p.set("fallback", "terms");
    read<Investigation>("/api/collection/replay/investigate?" + p, controller.signal)
      .then((value) => { if (!controller.signal.aborted) setResult({key, value}); })
      .catch((e) => { if (!controller.signal.aborted) setSearchError(e.message); });
    return () => controller.abort();
  }, [key, sourceId, sessionId, generation, mode, tool, q, page, focus, batch, manifest?.status, manifest?.count, hidden, text, fallback]);

  const data = result?.key === key && q === text.trim() && result.value.generation === generation ? result.value : null;
  const refreshing = !searchError && data && (data.count !== manifest?.count || (!!focus && data.target !== focus && data.hits.some((hit) => hit.id === focus)));
  const redactionFields = useMemo(() => [tool, ...[...data?.hits ?? [], ...data?.context ?? []].flatMap((e) => [e.label, e.preview])], [data, tool]);
  const { show } = useRedactedShow(redactionFields, { secrets: true });
  const matchPattern = useMemo(() => {
    if (!q) return;
    const literals = [...(data?.terms ?? [q])].sort((a, b) => b.length - a.length);
    return new RegExp(literals.map(t => literalPattern(t).source).join("|"), "giu");
  }, [data?.terms, q]);
  const highlight = (value: string) => <HighlightText text={show(value)} query={matchPattern ?? ""} />;
  const selectMode = (v: InvestigationMode) => {
    setMode(v);
    updateInput();
    if (v === "prompts" || v === "chat") setTool("");
  };
  const filters = Object.keys(views) as InvestigationMode[];
  const replay = (event?: string) => "/collection/replay?" + base + (event ? "&event=" + encodeURIComponent(event) : "");
  const summary = error || searchError || manifest?.message;
  return <div>
    <div className="investigation-filters" role="group" aria-label="Search by event type">
      {filters.map(v => <button type="button" key={v} aria-pressed={mode === v}
        className={clsx(control, mode === v && selected)} onClick={() => selectMode(v)}>{views[v]}</button>)}
    </div>
    <div className="investigation-query">
      <select aria-label="Event type" value={mode} onChange={e => selectMode(e.target.value as InvestigationMode)}>
        {filters.map(v => <option value={v} key={v}>{views[v]}</option>)}
      </select>
      <input className="grow min-w-0 w-48 rounded-md border border-bd bg-bg px-3 text-base sm:text-sm min-h-11" type="search" value={text}
        maxLength={512} placeholder="Search indexed labels and previews…" aria-label="Search session index" onChange={(e) => { setExpandTerms(false); setText(e.target.value); updateInput(); }}/>
      {tool && <button className={control} onClick={() => { setTool(""); updateInput(); }}>Clear tool · {show(tool)} ×</button>}
      {indexing
        ? <button type="button" className={control} onClick={() => setPaused(v => !v)}>{paused ? "Resume indexing" : "Pause indexing"}</button>
        : <button type="button" className={control} onClick={() => setBatch((b) => b+1)}>{manifest?.continuation ? "Continue indexing" : "Refresh index"}</button>}
    </div>
    <div className="investigation-status">
    <p className="text-sm text-fg-muted leading-5" role="status">
      {manifest ? `${fmtInt(manifest.count)} events indexed · ${manifest.coverage} coverage` : paused ? "Indexing paused" : error ? "Index unavailable" : "Opening local index…"}
      {indexing && manifest && (paused ? " · Paused" : " · Updating…")}{data && ` · ${fmtInt(data.total)} ${data.terms ? (data.total === 1 ? "matching event" : "matching events") : (data.total === 1 ? "match" : "matches")}`}{refreshing && " · Updating results…"}
    </p>
    <RecordedSearchLinks query={text.trim()} />
    </div>
    {summary && <div role="alert" className="text-warn text-xs my-2">{show(summary)} <button type="button" className={control} disabled={indexing} onClick={() => setBatch((b) => b+1)}>Retry</button> <Link className="underline" href={replay()}>Open Replay to review source</Link></div>}
    {mode === "slow" && <p className="text-sm text-fg-muted mt-1 leading-5">Elapsed time between paired call and result timestamps. Concurrent calls may overlap.</p>}
    {data?.terms && <div className="investigation-terms">
      <p>No exact phrase in the previews. Showing events with any term.</p>
      <div role="group" aria-label="Search for one term">
        {data.terms.map(term => <button type="button" key={term} onClick={() => {
          setExpandTerms(false); setText(term); updateInput();
        }}><Search size={13} aria-hidden />{show(term)}</button>)}
        <button type="button" onClick={() => { setExpandTerms(false); updateInput(); }}>Exact phrase only</button>
      </div>
    </div>}
    {data && (data.hits.length === 0
      ? <div className="py-5 text-sm text-fg-muted">No matches in {data.complete ? "the indexed previews" : "the indexed portion so far"}.{fromCollection && q === initialText && " Collection can match words across events."}
          {fromCollection && !expandTerms && <button className="underline ml-2" onClick={() => {
            setExpandTerms(true); setMode(initial); setText(initialText); setTool(initialTool); updateInput();
          }}>Restore Collection search</button>}</div>
      : <div className="grid gap-3 mt-3 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div className="min-w-0">
          <div key={JSON.stringify([mode, q, tool, data.page])} className="max-h-72 md:max-h-96 overflow-y-auto space-y-1 pr-1">
            {data.hits.map((hit) => <button key={hit.id} type="button" onClick={() => setFocus(hit.id)}
              aria-pressed={hit.id===data.target} className={clsx("w-full text-left text-sm p-2.5 border rounded-lg leading-5",hit.id===data.target ? selected : "border-bd hover:bg-bg-elev")}>
              <span className="flex items-center gap-2"><span className="truncate font-medium">#{hit.sequence+1} · {highlight(hit.label)}</span>
                {hit.elapsed != null && <span className="ml-auto flex items-center gap-1 shrink-0 mono"><Timer size={12}/>{hit.elapsed===0?"0ms":fmtDuration(hit.elapsed)}</span>}
              </span>
              <span className="block text-fg-muted line-clamp-2 break-words">{hit.reasoning ? "Reasoning collapsed" : highlight(hit.preview)}</span>
            </button>)}
          </div>
          {data.pages > 1 && <div className="flex gap-3 items-center mt-2 text-xs">
            <button type="button" className={control} disabled={data.page === 1} onClick={() => updateInput(data.page-1)}>Previous</button>
            {data.page} / {data.pages}
            <button type="button" className={control} disabled={data.page === data.pages} onClick={() => updateInput(data.page+1)}>Next</button>
          </div>}
        </div>
        <div className="min-w-0 bg-bg rounded-lg p-3 border border-bd">
          <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
            <h3 className="font-medium text-sm">Surrounding events</h3>
            <Link href={replay(data.target)} prefetch={false} className={clsx(control,"text-accent-soft")}>Inspect in Replay →</Link>
          </div>
          <div className="max-h-96 overflow-y-auto space-y-1" key={data.target}>
            {data.context.map((e) => <Link href={replay(e.id)} prefetch={false} key={e.id} className={clsx("block p-2 rounded text-sm leading-6 [overflow-wrap:anywhere] hover:bg-bg-elev",e.id===data.target && "bg-bg-elev border-l border-accent")}>
              <span className={clsx("font-medium",e.kind==="errors" && "text-err")}>#{e.sequence+1} · {highlight(e.label)}</span>
              <span className="ml-2 text-xs text-fg-muted">{e.at == null ? "Time unknown" : fmtTime(e.at) + " UTC"}{e.inherited && " · inherited"}{e.statusSource && " · " + e.statusSource + " status"}</span>
              <span className={clsx("block whitespace-pre-wrap", e.id!==data.target && "line-clamp-2 text-fg-muted")}>{e.reasoning ? "Reasoning collapsed" : highlight(e.preview)}</span>
            </Link>)}
          </div>
        </div>
      </div>)}
    <p className="text-sm text-fg-muted mt-3 leading-5">The index covers event previews and tool output. Full text and notes search the recorded text for the exact phrase.</p>
  </div>;
}
