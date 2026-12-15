"use client";

import MessageBody from "./MessageBody";
import {investigate,readerLink,recent} from "./reading-library";
import {identityColor} from "@/lib/identity-color";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { Loader2, MessageSquare, Wrench, AlertTriangle, ListFilter, Search, X, ScanLine, ImageIcon, FileIcon, ChevronUp, ChevronDown } from "lucide-react";
import type { LiveTranscriptTurn, TranscriptNormalization } from "@/lib/live";
import { fmtDateTime, fmtInt, fmtNum, fmtStableDateTime, fmtTime } from "@/lib/format";
import { useRedactedShow } from "@/lib/use-redaction";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { transcriptOrder } from "./transcript-order";
import { pairing } from "./turn-forensics";
import TurnForensics from "./TurnForensics";
import {TranscriptSearch} from "./TranscriptSearch";
import ReadingRoom from "./ReadingRoom";
import TranscriptReader from "./TranscriptReader";
import { evidenceKey, readerMap } from "./transcript-reader";
import ErrorHopper from "./ErrorHopper";
import { RedactToggle } from "./RedactToggle";
import { AgentReasoningBlock, isAgentReasoningTurn } from "./live/AgentReasoningBlock";

import {type Filter,type TurnCounts,type TranscriptPage,PAGE_SIZE,RENDER_WINDOW,countTurns,initialCounts,isCount} from "./transcript-page";
import ToolPreview from "./ToolPreview";

/**
 * Interactive transcript viewer: role-styled turns (conversation reads like a
 * conversation, plumbing stays quiet) with filter chips. Turn anchors keep
 * their ORIGINAL indexes so the error hopper works under any filter.
 */

const SEVERITY_TONE: Record<LiveTranscriptTurn["severity"], string> = {
  info: "",
  warning: "border-warn/40 bg-warn/5",
  error: "border-err/40 bg-err/5",
};

function roleTone(t: LiveTranscriptTurn): string {
  if (t.severity !== "info") return "";
  switch (t.role) {
    case "user": return "border-l border-l-accent bg-accent/[0.04]";
    case "assistant": return "border-l border-l-accent/40";
    case "tool": return "border-bd/40";
    default: return "border-bd/30 opacity-70";
  }
}

// Use the same sight line for jumps and manual scrolling. Centering through
// scrollIntoView also includes CSS scroll margins and can select a neighbor.
function readingLine() {return Math.round(window.innerHeight * 0.55)}
export default function TranscriptClient({
  turns,
  sourceId,
  sessionId,
  deepRevision,deepOffset,
  indexedTarget,
  initialCursor,
  hasMore: initialHasMore = false,
  totalTurns = turns.length,
  totalCounts,
  normalization,
}: {
  turns: LiveTranscriptTurn[];
  sourceId: string;
  sessionId: string;
  deepRevision?:string; deepOffset?:number;
  indexedTarget?: number;
  initialCursor?: string | null;
  hasMore?: boolean;
  totalTurns?: number;
  totalCounts?: Partial<TurnCounts>;
  normalization?: TranscriptNormalization;
}) {
  const [loadedTurns, setLoadedTurns] = useState(turns);
  const [knownTotal, setKnownTotal] = useState(() => Math.max(totalTurns, turns.length));
  const [nextCursor, setNextCursor] = useState<string | null>(initialCursor ?? null);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [knownCounts, setKnownCounts] = useState<TurnCounts>(() => initialCounts(turns, totalTurns, totalCounts));
  const defaultFilter: Filter = (totalCounts?.chat ?? countTurns(turns).chat) > 0 && turns.some(t=>t.role==="user"||t.role==="assistant"&&!t.reasoning&&!isAgentReasoningTurn(t)) ? "chat" : "all";
  const [logical, setLogical] = useState(false);
  const [size, setSize] = useState("standard");
  const [compactBar,fold]=useState(false);
  const [book,setBook]=useState(false);
  const [wide,setWide]=useState(false);
  useEffect(()=>{
    try{
      const prefs=JSON.parse(localStorage.getItem("openeval.reading.style")||"{}");
      if(["standard","compact","large"].includes(prefs.size))setSize(prefs.size)
      setBook(prefs.book===true);setWide(prefs.wide===true)
    }catch{}
  },[])
  function styleChange(next:{size?:string;book?:boolean;wide?:boolean}){
    const prefs={size,book,wide,...next}
    if(reading!=null)setOrderAnchor(current??null)
    setBook(prefs.book);setWide(prefs.wide);setSize(prefs.size)
    try{localStorage.setItem("openeval.reading.style",JSON.stringify(prefs))}catch{}
  }
  const [orderAnchor, setOrderAnchor] = useState<number | null>(null);
  const [filter, setFilter] = useState<Filter>(defaultFilter);
  const [q, setQ] = useState("");
  const [mounted, setMounted] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sourceNotice, setSourceNotice] = useState<string | null>(null);
  const [knownNormalization, setKnownNormalization] = useState(normalization);
  const requestGeneration = useRef(0);
  const requestInFlight = useRef(false);
  const pending = useRef<AbortController | null>(null);
  const evidenceLocated = useRef(false);
  const [windowStart, setWindowStart] = useState(0);
  const [anchor, setAnchor] = useState<number | null>(null);
  const loadedTurnsRef = useRef(turns);
  const [locating, setLocating] = useState(false);
  const [highlight, setHighlight] = useState<number | null>(null);
  const stopLocating = () => { evidenceLocated.current = true; setLocating(false); };
  const dq = useDebouncedValue(q, 150).trim().toLowerCase();

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    requestGeneration.current += 1;
    requestInFlight.current = false;
    loadedTurnsRef.current = turns;
    setLocating(false);
    setHighlight(null);
    setReading(null);
    setDestination(null);
    setLoadedTurns(turns);
    setLoadingMore(false);
    setWindowStart(0);
    setAnchor(null);
    evidenceLocated.current = false;
    setKnownTotal(Math.max(totalTurns, turns.length));
    setKnownCounts(initialCounts(turns, totalTurns, totalCounts));
    setFilter(defaultFilter);
    setLogical(false);
    setOrderAnchor(null);
    setQ("");
    setLoadError(null);
    setSourceNotice(null);
    setKnownNormalization(normalization);
    setNextCursor(initialCursor ?? null);
    setHasMore(initialHasMore);
    return () => { requestGeneration.current++; pending.current?.abort(); };
  }, [defaultFilter, sourceId, sessionId, turns, totalTurns, totalCounts, normalization, initialCursor, initialHasMore]);

  // Harvest from the file path and the transcript itself so bare mentions in
  // prompts/output get scrubbed; secrets on — session logs are exactly where
  // pasted keys and tokens end up.
  const harvestFrom = useMemo(() => [sourceId, sessionId, ...loadedTurns.flatMap((t) => [t.preview, t.label])], [loadedTurns, sourceId, sessionId]);
  const { redact, setRedact, show } = useRedactedShow(harvestFrom, { secrets: true });

  const notesCount=useMemo(()=>loadedTurns.filter(t=>t.role==="assistant"&&(t.reasoning||isAgentReasoningTurn(t))).length,[loadedTurns]);
  const counts = knownCounts;
  const map = useMemo(() => readerMap(loadedTurns), [loadedTurns]);
  const reconstruction = useMemo(() => transcriptOrder(loadedTurns, map.calls), [loadedTurns, map]);
  const firstMoved = reconstruction.moved.keys().next().value;

  const visible = useMemo(() => {
    const pass = (t: LiveTranscriptTurn) => {
      switch (filter) {
        case "chat": return t.role === "user" || (t.role === "assistant" && !t.reasoning && !isAgentReasoningTurn(t));
        case "tools": return t.role === "tool" || t.severity === "error";
        case "errors": return t.severity === "error";
        default: return true;
      }
    };
    const matches = (t: LiveTranscriptTurn) =>
      !dq
      || t.preview.toLowerCase().includes(dq)
      || t.label.toLowerCase().includes(dq)
      || t.tool?.name.toLowerCase().includes(dq)
      || t.tool?.callId?.toLowerCase().includes(dq);
    const rows: { t: LiveTranscriptTurn; i: number }[] = [];
    for (let pos = 0; pos < loadedTurns.length; pos++) {
      const i = logical ? reconstruction.order[pos] : pos;
      const t = loadedTurns[i];
      if (pass(t) && matches(t)) rows.push({ t, i });
    }
    return rows;
  }, [loadedTurns, filter, dq, logical, reconstruction]);

  const visibleErrorIdx = useMemo(
    () => visible.filter(({ t }) => t.severity === "error").map(({ i }) => i),
    [visible],
  );
  const matchIndexes = useMemo(() => (dq ? visible.map(({ i }) => i) : []), [dq, visible]);
  const [matchPos, setMatchPos] = useState(-1);

  useEffect(() => {
    setMatchPos(-1);
  }, [filter, dq, loadedTurns.length, logical]);

  function jumpToMatch(direction: 1 | -1) {
    if (matchIndexes.length === 0) return;
    const next = matchPos < 0
      ? direction === 1 ? 0 : matchIndexes.length - 1
      : Math.min(Math.max(matchPos + direction, 0), matchIndexes.length - 1);
    setMatchPos(next);
    jump(matchIndexes[next]);
  }

  const first = Math.min(windowStart, Math.max(0, visible.length - RENDER_WINDOW));
  const showNext = first + RENDER_WINDOW < visible.length;
  const jump = useCallback((index: number) => {
    const pos = visible.findIndex((entry) => entry.i === index);
    if (pos < 0) return;
    setWindowStart(Math.max(0, Math.min(pos - RENDER_WINDOW / 2, visible.length - RENDER_WINDOW)));
    setAnchor(index);
    setHighlight(index);
    setReading(index);
  }, [visible]);
  useEffect(() => {
    if (anchor === null) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(`turn-${anchor}`);
      if(target){
        const rect=target.getBoundingClientRect()
        const dock=target.closest(".transcript-canvas")?.querySelector(".reader-dock")
        const minimum=(dock?.getBoundingClientRect().height??0)+18
        const top=Math.max(minimum,readingLine()-rect.height/2)
        window.scrollBy({top:rect.top-top,behavior:"instant"})
        if (!resizeAnchor.current) target.focus({preventScroll:true})
        setReading(anchor)
      }
      resizeAnchor.current = false;
      setAnchor(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [anchor]);
  useEffect(() => { setWindowStart(0); }, [dq, filter]);

  // Redacted text per visible turn, cached — the scrub stack is regex-heavy
  // and must not re-run across thousands of rows on unrelated re-renders.
  // The window already bounds DOM work. Intrinsic-height placeholders inside
  // it would move a jumped-to turn when preceding cards get real heights.
  const rendered = useMemo(
    () => visible.slice(first, first + RENDER_WINDOW).map(({ t, i }) => ({ t, i, label: show(t.label), preview: t.preview ? show(t.preview) : "" })),
    [visible, show, first],
  );

  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [reading, setReading] = useState<number | null>(null);
  // A dock resize reflows preceding messages. Preserve the selected turn
  // before a layout-induced scroll can become the new library position.
  const resizing = useRef(false);
  const resizeAnchor = useRef(false);
  useLayoutEffect(() => {
    if (reading == null || locating) return;
    let frame = 0;
    function resize() {
      resizing.current = true;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        resizing.current = false;
        resizeAnchor.current = true;
        setAnchor(reading);
      });
    }
    window.addEventListener("resize", resize);
    return () => {
      resizing.current = false;
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, [reading, locating]);
  const [destination, setDestination] = useState<number | null>(null);
  const current = reading != null && rendered.some(row => row.i === reading) ? reading : rendered[0]?.i;
  useEffect(() => {
    if (orderAnchor == null) return;
    jump(orderAnchor);
    setOrderAnchor(null);
  }, [orderAnchor, jump]);
  function switchOrder(next: boolean, focus = current) {
    if (focus != null && (reading != null || focus !== current)) setOrderAnchor(focus);
    setLogical(next);
  }
  function navigate(i: number) {
    stopLocating();
    setQ("");
    setFilter("all");
    setDestination(i);
  }
  useEffect(() => {
    if (destination == null || filter !== "all" || dq) return;
    jump(destination);
    setDestination(null);
  }, [destination, filter, dq, jump]);

  // Advance half a window at a time. Measure the same retained card on
  // either side of the commit so mixed-height rows stay under the pointer.
  const retained = useRef<{ element: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const keep = retained.current;
    retained.current = null;
    if (keep?.element.isConnected && anchor == null) {
      window.scrollBy({ top: keep.element.getBoundingClientRect().top - keep.top, behavior: "instant" });
    }
  }, [first, anchor]);
  useEffect(() => {
    let frame = 0;
    function track() {
      frame = 0;
      if (resizing.current || !window.innerWidth || !window.innerHeight || !list.current || anchor !== null || locating || destination != null) return;
      const children = list.current.children;
      const line = readingLine();
      if (list.current.getBoundingClientRect().top > line) return;
      for (let n = 0; n < rendered.length; n++) {
        const element = children[n] as HTMLElement;
        const rect = element.getBoundingClientRect();
        if (rect.bottom < line && n < rendered.length - 1) continue;
        setReading(rendered[n].i);
        const step = RENDER_WINDOW / 2;
        const next = n >= RENDER_WINDOW - 12 && showNext ? Math.min(visible.length - RENDER_WINDOW, first + step)
          : n < 12 && first > 0 ? Math.max(0, first - step) : first;
        if (next !== first) {
          retained.current = { element, top: rect.top };
          setWindowStart(next);
        }
        break;
      }
    }
    function scroll() { if (!frame) frame = requestAnimationFrame(track); }
    window.addEventListener("scroll", scroll, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", scroll); };
  }, [rendered, first, showNext, anchor, locating, destination, visible.length]);
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey ||
        (e.target instanceof HTMLElement && e.target.closest("input,textarea,select,[contenteditable],dialog,[role=dialog]"))) return;
      if (e.key === "/") { e.preventDefault(); fold(false);requestAnimationFrame(()=>search.current?.focus()); return; }
      if (current == null || (e.key !== "j" && e.key !== "k")) return;
      const pos = visible.findIndex(row => row.i === current);
      const next = visible[pos + (e.key === "j" ? 1 : -1)];
      if (next) { e.preventDefault(); stopLocating(); jump(next.i); }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [current, visible, jump]);

  const CHIPS: Array<{ key: Filter; label: string; icon: typeof ListFilter; n: number }> = [
    { key: "all", label: "All", icon: ListFilter, n: counts.all },
    { key: "chat", label: "Conversation", icon: MessageSquare, n: Math.max(0,counts.chat-notesCount) },
    { key: "tools", label: "Tools", icon: Wrench, n: counts.tools },
    { key: "errors", label: "Errors", icon: AlertTriangle, n: counts.errors },
  ];

  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;
  const loadMoreStable = useCallback(() => loadMoreRef.current(), []);
  async function loadMore() {
    const currentTurns = loadedTurnsRef.current;
    if (requestInFlight.current || !hasMore) return;
    requestInFlight.current = true;
    const generation = requestGeneration.current + 1;
    requestGeneration.current = generation;
    const offset = currentTurns.length;
    const controller = new AbortController();
    pending.current = controller;
    setLoadingMore(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({ sourceId, sessionId, limit: String(PAGE_SIZE) });
      if (nextCursor) {
        params.set("cursor", nextCursor);
        params.delete("sourceId");
        params.delete("sessionId");
      }
      const response = await fetch(`/api/collection/transcript?${params.toString()}`, { cache: "no-store", signal: controller.signal });
      const result = await response.json() as TranscriptPage;
      if (generation !== requestGeneration.current) return;
      if (!response.ok) throw new Error(result.error ?? "Transcript window could not be loaded.");
      const nextTurns = result.turns ?? [];
      if (result.offset !== undefined && result.offset !== offset) {
        throw new Error("Transcript window offset changed; reload the transcript.");
      }
      if (result.total !== undefined && (!isCount(result.total) || result.total < offset || result.total < currentTurns.length)) {
        throw new Error("Transcript changed on disk; reload the transcript.");
      }
      if (nextTurns.length === 0 && (result.total ?? offset) > offset) {
        throw new Error("Transcript window made no progress; reload the transcript.");
      }
      const current = loadedTurnsRef.current;
      if (current.length !== offset) {
        throw new Error("Transcript window changed while loading; reload the transcript.");
      }
      const next = [...current, ...nextTurns];
      const nextTotal = Math.max(result.total ?? next.length, next.length);
      loadedTurnsRef.current = next;
      setLoadedTurns(next);
      setKnownTotal(nextTotal);
      setNextCursor(result.nextCursor ?? null);
      setHasMore(result.hasMore === true && result.nextCursor != null);
      // The API supplies counts for one window. The filter bar covers all
      // loaded turns. Reaching EOF reveals the total, not a file change.
      const added = countTurns(nextTurns);
      setKnownCounts((prior) => ({
        all: nextTotal, chat: prior.chat + added.chat,
        tools: prior.tools + added.tools, errors: prior.errors + added.errors,
      }));
      if (result.normalization) setKnownNormalization(result.normalization);
    } catch (error) {
      if (generation !== requestGeneration.current) return;
      setLoadError(error instanceof Error ? error.message : "Transcript window could not be loaded.");
    } finally {
      if (generation === requestGeneration.current) {
        requestInFlight.current = false;
        setLoadingMore(false);
      }
    }
  }

  // Follow a source-qualified Replay link once. Changing a filter or
  // cancelling the lookup gives control back to the reader.
  useEffect(() => {
    if (evidenceLocated.current) return;
    const params = new URLSearchParams(window.location.search);
    const check = params.get("readerCheck");
    function follow(index: number) {
      stopLocating();
      if (check && (!loadedTurns[index] || evidenceKey(loadedTurns[index]) !== check)) {
        setSourceNotice("Saved evidence changed. The bookmarked event could not be verified.");
        return;
      }
      jump(index);
    }
    if (indexedTarget != null) {
      if (filter !== "all" || q) { setFilter("all"); setQ(""); return; }
      follow(indexedTarget);
      return;
    }
    const record = Number(params.get("record"));
    const expansion = Number(params.get("expansion") ?? 0);
    if (!Number.isSafeInteger(record) || record < 1 || record > 10000000 || !Number.isSafeInteger(expansion) || expansion < 0) return;
    const rowId = params.has("row") ? Number(params.get("row")) : null;
    const index = loadedTurns.findIndex(t => (rowId != null ? t.record?.rowId === rowId : t.record?.index === record) && t.record?.expansion === expansion);
    setLocating(true);
    if (filter !== "all" || q) { setFilter("all"); setQ(""); return; }
    if (dq) return;
    if (index >= 0) {
      follow(index);
    } else if (hasMore && !loadingMore && !loadError) { void loadMoreStable(); }
    else if (!hasMore || loadError) {
      setSourceNotice(loadError || "The referenced event is not present in this source revision.");
      stopLocating();
    }
  }, [loadedTurns, hasMore, loadingMore, loadError, loadMoreStable, filter, q, dq, jump, indexedTarget]);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || loadingMore || showNext || loadError || dq || visible.length < 12) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !requestInFlight.current) {
          void loadMoreStable();
        }
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loadMoreStable, showNext, loadError, dq, visible.length]);

  const absoluteTurn=(deepOffset??0)+(current??0)+1
  const openAt=useMemo(()=>current==null?"":readerLink(sourceId,sessionId,evidenceKey(loadedTurns[current]),absoluteTurn,deepRevision),[sourceId,sessionId,current,loadedTurns,absoluteTurn,deepRevision])
  useEffect(()=>{
    if(!openAt||locating||destination!=null||anchor!=null||reading==null)return
    const timer=setTimeout(()=>{try{recent(sourceId,sessionId,openAt,absoluteTurn)}catch{/* Storage is optional. */}},450)
    return ()=>clearTimeout(timer)
  },[openAt,sourceId,sessionId,absoluteTurn,reading,anchor,locating,destination])
  const position=visible.findIndex(row=>row.i===current)
  const progress=visible.length?Math.round(100*(position+1)/visible.length):0
  function step(delta:number){
    const next=visible[position+delta]
    if(next){stopLocating();jump(next.i)}
  }
  return (
    <div className={clsx("transcript-canvas",book&&"book-face",wide&&"wide-prose")} style={{"--speaker":identityColor(sourceId)} as React.CSSProperties}>
      <div
        className="reader-dock sticky top-2 max-h-[46dvh] overflow-y-auto z-20 -mx-2 mb-3 space-y-2 rounded-lg border border-bd bg-bg/95 p-2 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-bg/80"
      >
        <div className="reader-position">
          <i aria-hidden/>
          <span><strong>{current==null?"No visible turns":"Turn "+fmtInt((deepOffset??0)+current+1)}</strong><small>{filter==="chat"?"Conversation":filter==="all"?"All turns":filter==="tools"?"Tools":"Errors"} · {Math.max(0,position+1)} / {visible.length} shown</small></span>
          <progress aria-label="Reading position within filtered turns" max={100} value={progress}/>
          <button type="button" aria-label="Previous visible turn" title="Previous turn (K)" disabled={position<=0} onClick={()=>step(-1)}><ChevronUp size={17}/></button>
          <button type="button" aria-label="Next visible turn" title="Next turn (J)" disabled={position<0||position+1>=visible.length} onClick={()=>step(1)}><ChevronDown size={17}/></button>
          <button type="button" aria-expanded={!compactBar} onClick={()=>{if(current!=null)jump(current);fold(!compactBar)}}>{compactBar?"Controls":"Focus"}</button>
        </div>
      <div hidden={compactBar} className="reader-settings">
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="mr-1 text-[10px] font-medium uppercase tracking-[0.12em] text-fg-dim">View</span>
        <div className="flex max-w-full items-center gap-1.5 overflow-x-auto [&>button]:shrink-0" role="group" aria-label="Turn filter">
        {CHIPS.map(({ key, label, icon: Icon, n }) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => { stopLocating(); setFilter(key); }}
            disabled={n === 0 && key !== "all"}
            className={clsx(
              "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors disabled:opacity-40",
              filter === key
                ? "border-accent/50 bg-accent/10 text-accent-soft"
                : "border-bd text-fg-muted hover:bg-bg-elev hover:text-fg",
            )}
          >
            <Icon className="size-3" />
            {label}
            <span className={clsx("mono tabular-nums", key === "errors" && n > 0 && "text-err")}>{fmtNum(n)}</span>
          </button>
        ))}
        </div>
        <span className="sr-only">
          {filter === "chat" ? "Conversation first" : filter === "tools" ? "Tool evidence" : filter === "errors" ? "Error signals" : "All normalized events"}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-xs text-fg-muted">
          <select aria-label="Transcript order" value={logical ? "logical" : "source"}
            onChange={e => switchOrder(e.target.value === "logical")}
            className="rounded-md border border-bd bg-bg px-2 py-2">
            <option value="source">Source order</option>
            <option value="logical">Reconstructed ({reconstruction.moved.size})</option>
          </select>
          <button className="style-toggle" aria-pressed={book} onClick={()=>styleChange({book:!book})}>Serif</button>
          <button className="style-toggle" aria-pressed={wide} onClick={()=>styleChange({wide:!wide})}>Wide</button>
          <select aria-label="Reading text size" value={size}
            onChange={e => styleChange({size:e.target.value})}
            className="rounded-md border border-bd bg-bg px-2 py-2">
            <option value="compact">Aa · Small</option>
            <option value="standard">Aa · Regular</option>
            <option value="large">Aa · Large</option>
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3 text-fg-dim" />
          <input
            ref={search}
            onKeyDown={e => { if (e.key === "Enter") jumpToMatch(e.shiftKey ? -1 : 1); }}
            value={q}
            onChange={(e) => { stopLocating(); setQ(e.target.value); }}
            placeholder="Find in loaded turns…"
            className="w-48 min-h-11 pl-7 pr-6 py-1 text-base sm:text-sm bg-bg border border-bd rounded-full focus:outline-none focus:border-accent placeholder:text-fg-dim transition-[border-color]"
            aria-label="Search transcript text"
          />
          {q && (
            <button onClick={() => setQ("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-fg-dim hover:text-fg" aria-label="Clear search">
              <X className="size-3" />
            </button>
          )}
        </div>
        {dq && (
          <div className="flex min-w-0 basis-full items-center gap-1 text-[10px] text-fg-dim mono tabular-nums whitespace-nowrap sm:basis-auto">
            <span className="min-w-0 truncate" role="status" aria-live="polite">{fmtNum(visible.length)} match{visible.length === 1 ? "" : "es"} in loaded turns</span>
            {matchIndexes.length > 0 && (
              <>
                <span className="sr-only">Use previous and next match controls to navigate.</span>
                <button
                  type="button"
                  onClick={() => jumpToMatch(-1)}
                  disabled={matchPos <= 0}
                  aria-label="Previous transcript match"
                  className="grid min-h-8 min-w-8 place-items-center rounded-md border border-bd hover:bg-bg-elev disabled:opacity-40"
                >
                  <ChevronUp className="size-3" />
                </button>
                <span aria-hidden="true">{matchPos >= 0 ? `${matchPos + 1}/${matchIndexes.length}` : "Jump"}</span>
                <button
                  type="button"
                  onClick={() => jumpToMatch(1)}
                  disabled={matchPos >= matchIndexes.length - 1}
                  aria-label="Next transcript match"
                  className="grid min-h-8 min-w-8 place-items-center rounded-md border border-bd hover:bg-bg-elev disabled:opacity-40"
                >
                  <ChevronDown className="size-3" />
                </button>
              </>
            )}
          </div>
        )}
        <RedactToggle compact redact={redact} onToggle={() => setRedact((v) => !v)} />
      </div>
      </div>
      </div>
      <div className="reader-extras" hidden={compactBar&&!locating}>
      <div className="reading-shortcuts">
        <a href="/collection/reading">Reading library</a>
        {openAt&&<a href={investigate(openAt)} target="_top">Investigate this turn ↗</a>}
      </div>
      {sourceId&&sessionId&&<TranscriptSearch key={JSON.stringify([sourceId,sessionId])} sourceId={sourceId} sessionId={sessionId} show={show} count={notesCount}/>}
      <ReadingRoom turns={loadedTurns} target={indexedTarget} current={current??0} source={sourceId} session={sessionId} show={show} navigate={navigate} revision={deepRevision} offset={deepOffset}/>
      <TranscriptReader key={JSON.stringify([sourceId, sessionId])} turns={loadedTurns} sourceId={sourceId} sessionId={sessionId}
        map={map} current={current ?? -1} moved={reading != null && current === reading} navigate={navigate} show={show} />
      {locating && <div role="status" className="flex items-center gap-3 text-sm text-fg-muted">
        Locating recorded event · {fmtInt(loadedTurns.length)} turns loaded
        <button className="min-h-11 text-accent-soft" onClick={stopLocating}>Stop</button>
      </div>}
      </div>
      {logical && <div className="mb-3 rounded-md border border-accent/25 bg-accent/5 px-4 py-3 text-sm leading-6 text-fg-muted" role="status">
        <strong className="text-fg">Reconstructed order · {reconstruction.moved.size} loaded {reconstruction.moved.size === 1 ? "pair" : "pairs"} moved.</strong>{" "}
        Only early results with a unique matching call in the same context move after their call. Times and record coordinates stay unchanged. Numbers refer to the loaded source order. Loading more events can reveal duplicates.
        {firstMoved != null && <button className="ml-2 text-accent-soft underline" onClick={() => navigate(firstMoved)}>
          Show first moved result · clear filters
        </button>}
      </div>}
      {knownNormalization && (knownNormalization.suppressedMirrors > 0 || knownNormalization.compoundRecords > 0) && (
        <div className="mb-3 flex items-start gap-2 rounded-md border border-bd bg-bg-elev px-3 py-2 text-[11px] text-fg-muted" role="status">
          <ScanLine className="mt-0.5 size-3.5 shrink-0 text-accent-soft" />
          <span>
            Latest parsed window
            {knownNormalization.suppressedMirrors > 0 && <> · {fmtNum(knownNormalization.suppressedMirrors)} mirrored protocol cop{knownNormalization.suppressedMirrors === 1 ? "y" : "ies"} hidden</>}
            {knownNormalization.compoundRecords > 0 && <> · {fmtNum(knownNormalization.compoundRecords)} compound record{knownNormalization.compoundRecords === 1 ? "" : "s"} split into individual turns</>}
            {" · "}raw transcript unchanged
          </span>
        </div>
      )}

      {sourceNotice && <p className="mb-3 text-sm text-warn" role="status">{show(sourceNotice)}</p>}
      {/* Hops over the errors VISIBLE under the current filter/search — ids keep
          original indexes, so anchors always exist. Key resets its cursor when
          the visible set changes shape. */}
      {visibleErrorIdx.length > 0 && <ErrorHopper key={`${logical}:${filter}:${dq}`} errorTurnIndexes={visibleErrorIdx} onJump={jump} />}

      {visible.length > RENDER_WINDOW && <div className="my-3 flex items-center justify-between flex-wrap gap-2 text-sm text-fg-muted">
        <button type="button" className="min-h-11 px-3 border border-bd rounded-md disabled:opacity-50" disabled={!first} onClick={() => jump(visible[Math.max(0, first - RENDER_WINDOW)].i)}>Earlier turns</button>
        <span className="tabular-nums">{first + 1}–{first + rendered.length} of {visible.length} loaded matches</span>
        <button type="button" className="min-h-11 px-3 border border-bd rounded-md disabled:opacity-50" disabled={!showNext} onClick={() => jump(visible[first + RENDER_WINDOW].i)}>Later turns</button>
      </div>}
      <div ref={list} className="mx-auto max-w-[54rem] space-y-3 [overflow-anchor:none]">
            {rendered.length === 0 && (
              <div className="card p-6 text-center text-sm text-fg-dim">
                {dq
                  ? hasMore || loadedTurns.length < knownTotal
                    ? "No matches in the loaded window. Load next to continue searching."
                    : indexedTarget != null ? "No matches in this indexed window." : "No matches in this transcript."
                  : counts[filter] > 0 ? "No matching turns in the shown window." : "Nothing matches this filter."}
              </div>
            )}
        {rendered.map(({ t, i, label, preview },slot) => {
          // Keep source turn IDs addressable while collapsing empty runs.
          if (t.reasoning&&["encrypted","truncated"].includes(t.reasoning.kind)||t.reasoning&&preview.startsWith("(unavailable reasoning)")){
            const missing=(n:number)=>{const r=rendered[n];return r?.t.reasoning&&(["encrypted","truncated"].includes(r.t.reasoning.kind)||r.preview.startsWith("(unavailable reasoning)"))};
            if(missing(slot-1))return null;
            let end=slot+1;
            while(end<rendered.length&&missing(end))end++;
            return <div key={i} className="text-xs text-fg-muted py-1">
              {rendered.slice(slot,end).map(r=><span className="scroll-mt-24" tabIndex={-1} key={r.i} id={`turn-${r.i}`}/>)}
              {end-slot} reasoning {end-slot===1?"record":"records"} · No readable text saved
            </div>
          }
          const meta = t.role === "meta" && t.severity === "info";
          const related = t.tool?.callId?.trim() ? map.calls.get(t.tool.callId) : undefined;
          const agentReasoning = isAgentReasoningTurn(t);
          const prose = !agentReasoning && (t.role === "user" || t.role === "assistant");
          const movedAfter = reconstruction.moved.get(i);
          const linkedResult = reconstruction.after.get(i);
          const issue = reconstruction.issues.get(i);
          const marker = reconstruction.breaks.get(i);
          return (
            <div key={i} id={`turn-${i}`} data-speaker={prose?t.role:undefined} tabIndex={-1} aria-current={highlight === i ? "true" : undefined}
              className={clsx(highlight === i && "ring-2 ring-accent-soft", "card border rounded-md scroll-mt-24", SEVERITY_TONE[t.severity], roleTone(t), agentReasoning ? "border-accent/30 bg-accent/[0.02] p-2" : meta ? "px-3 py-1" : prose ? "px-4 py-4 sm:px-7 sm:py-5" : "px-4 py-3")}>
              {(marker || t.inherited || issue || movedAfter != null || linkedResult != null) && (
                <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-bd pb-2 text-xs leading-5 text-fg-muted">
                  {marker && <strong>{marker}</strong>}
                  {t.inherited && !marker?.includes("Inherited") && <span>Inherited context</span>}
                  {issue && <span className="text-warn">{issue} · source order retained</span>}
                  {movedAfter != null && <span className="text-accent-soft">
                    Loaded #{i + 1} · {logical ? "Result moved after" : "Result recorded before"} call #{movedAfter + 1}
                  </span>}
                  {linkedResult != null && <span className="text-accent-soft">Loaded #{i + 1} · Earlier result #{linkedResult + 1}</span>}
                  {(movedAfter != null || linkedResult != null) && <button className="underline" onClick={() => switchOrder(!logical, i)}>
                    {logical ? "Show source order" : "Reconstruct order"}
                  </button>}
                </div>
              )}
              {agentReasoning ? (
                <AgentReasoningBlock expanded preview={preview} at={t.at} mounted={mounted} />
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={clsx(
                        prose ? "text-sm font-semibold [overflow-wrap:anywhere]" : "text-xs font-medium [overflow-wrap:anywhere]",
                        t.severity === "error" ? "text-err"
                          : t.severity === "warning" ? "text-warn"
                          : t.role === "user" ? "text-accent-soft"
                          : t.role === "assistant" ? "text-fg"
                          : t.role === "tool" ? "text-fg-muted mono"
                          : "text-fg-dim",
                      )}
                    >
                      {label}
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5 min-w-0 [overflow-wrap:anywhere]">
                      {t.tool?.status && (
                        <span className="rounded border border-bd px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-fg-dim">
                          {show(t.tool.status)}
                        </span>
                      )}
                      {t.tool && (
                        <span className="rounded border border-accent/20 bg-accent/5 px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-accent-soft" title={t.tool.callId ? `Call ${show(t.tool.callId)}` : undefined}>
                          {t.tool.phase === "call" ? "call" : "result"}
                        </span>
                      )}
                      {(t.media?.images ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-1 rounded border border-bd px-1.5 py-0.5 text-[9px] text-fg-dim">
                          <ImageIcon className="size-2.5" />
                          {fmtNum(t.media?.images ?? 0)} image{t.media?.images === 1 ? "" : "s"}
                        </span>
                      )}
                      {(t.media?.files ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-1 rounded border border-bd px-1.5 py-0.5 text-[9px] text-fg-dim">
                          <FileIcon className="size-2.5" />
                          {fmtNum(t.media?.files ?? 0)} file{t.media?.files === 1 ? "" : "s"}
                        </span>
                      )}
                      {t.tool?.durationMs != null && !issue && related?.length === 2 && pairing(loadedTurns, i, related).durationMs === t.tool.durationMs && (
                        <span className="text-[10px] text-fg-dim mono tabular-nums" title={t.tool.callId ? `Call ${show(t.tool.callId)}` : undefined}>
                          {t.tool.durationMs < 1000 ? `${t.tool.durationMs}ms` : `${(t.tool.durationMs / 1000).toFixed(1)}s`}
                        </span>
                      )}
                      {t.at != null && t.timing !== "missing" ? (
                        <time
                          className="text-[10px] text-fg-dim mono tabular-nums"
                          dateTime={fmtStableDateTime(t.at)}
                          title={fmtDateTime(t.at)}
                        >
                          {mounted ? fmtTime(t.at) : fmtStableDateTime(t.at)}
                        </time>
                      ) : null}
                    </span>
                  </div>
                  {preview && (t.role === "tool" || t.tool ? (
                    <ToolPreview preview={preview} tool={t.tool} />
                  ) : meta ? (
                    <div className="text-[11px] mono text-fg-dim truncate">{preview}</div>
                  ) : prose ? (
                    <div className={clsx("reader-body",size)}><MessageBody key={i} text={preview}/></div>
                  ) : (
                    <pre
                      tabIndex={0}
                      aria-label="Turn content, scrollable" data-reading={prose?"prose":undefined}
                      className={clsx(
                        "mt-1 whitespace-pre-wrap [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent rounded",
                        prose ? "mt-3 mb-3 font-sans text-fg max-w-[68ch] [text-wrap:pretty]" : "mono text-sm text-fg-muted leading-6 max-h-72 overflow-y-auto",
                        prose && (size === "large" ? "text-[1.25rem] leading-[1.75]" : size === "compact" ? "text-[0.9375rem] leading-[1.55]" : "text-[1.0625rem] leading-[1.7]"),
                      )}
                    >{preview}</pre>
                  ))}
                </>
              )}
              <TurnForensics turns={loadedTurns} index={i} sourceId={sourceId} group={related} issue={issue}
                prompts={map.prompts} show={show} navigate={navigate} />
            </div>
          );
        })}
      </div>
      <div ref={sentinelRef} aria-hidden="true" className="h-px" />
      {showNext && <button type="button" className="mt-4 min-h-11 px-4 rounded-md border border-bd text-sm text-accent-soft" onClick={() => jump(visible[first + RENDER_WINDOW].i)}>Continue reading →</button>}
      {hasMore && !showNext && (
        <div className="mt-4 flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="inline-flex items-center gap-2 rounded-md border border-bd px-3 py-1.5 text-xs text-fg-muted hover:bg-bg-elev hover:text-fg disabled:opacity-60"
          >
            {loadingMore && <Loader2 className="size-3.5 animate-spin" />}
                {loadingMore
                  ? "Loading transcript…"
                  : `Load next ${fmtNum(PAGE_SIZE)} turns${dq ? " to continue search" : ""}`}
          </button>
          <p className="text-[10px] text-fg-dim mono tabular-nums">Showing {fmtNum(loadedTurns.length)} parsed turns{hasMore ? " · more available" : ""}</p>
          {loadError && (
            <p className="text-[11px] text-err" role="alert">
              {show(loadError)}
              {/reload/i.test(loadError) && (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="underline hover:text-fg"
                  >
                    Reload transcript
                  </button>
                </>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
