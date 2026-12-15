"use client";

import Link from "next/link";
import { fmtTime } from "@/lib/format";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Play, Pause, SkipBack, SkipForward, Radio, Search, AlertTriangle, GitBranch, FileText, Wrench, MessageSquare, RefreshCw, ChevronRight, SlidersHorizontal, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import clsx from "clsx";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { useRedactedShow } from "@/lib/use-redaction";
import { RedactToggle } from "../RedactToggle";
import { ReplayEvidence } from "./ReplayEvidence";
import { playbackDelay, type ReplayManifest, type ReplayPage, type ReplayEvent, type ReplayDetail, type ReplayTrack } from "@/lib/replay/types";
import "./replay.css";

type Panel = "events" | "agents" | "evidence";
const speeds = [0.5, 1, 2, 4, 8];
const kinds = ["all", "activity", "chat", "tools", "errors", "reasoning", "meta"];
const stamp = (at?: number | null) => at == null ? "Time unavailable" : fmtTime(at) + " UTC";
class ReplayRequestError extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new ReplayRequestError(body.error || `Replay request failed (${response.status})`, response.status);
  return body as T;
}

export default function ReplayClient({ sourceId, sessionId }: { sourceId: string; sessionId: string }) {
  const [track, setTrack] = useState(sessionId);
  const [knownTracks, setKnownTracks] = useState<ReplayTrack[]>([]);
  const [manifest, setManifest] = useState<ReplayManifest | null>(null);
  const [page, setPage] = useState<ReplayPage | null>(null);
  const [selected, setSelected] = useState<ReplayEvent | null>(null);
  const [detail, setDetail] = useState<ReplayDetail | null>(null);
  const [kind, setKind] = useState("all");
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search, 200);
  const [offset, setOffset] = useState(0);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [following, setFollowing] = useState(false);
  const [followIdle, setFollowIdle] = useState(false);
  const trackPositions = useRef(new Map<string, { id: string | null; kind: string; search: string }>());
  const [livePinned, setLivePinned] = useState(false);
  const [seenCount, setSeenCount] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [skipIdle, setSkipIdle] = useState(true);
  const [agentsCollapsed, setAgentsCollapsed] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>("events");
  const [sourceUnavailable, setSourceUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [backoff, setBackoff] = useState(2000);
  const [refresh, setRefresh] = useState(0);
  const [ready, setReady] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef(manifest); currentRef.current = manifest;
  const selectionRef = useRef(selected); selectionRef.current = selected;
  const busy = useRef(false);
  const pollAbort = useRef<AbortController | null>(null);
  const requestEpoch = useRef(0);
  const treeAt = useRef(0);
  const refreshRequested = useRef(false);
  const navigationPending = useRef(false);
  const advanceSelection = useRef<"first" | "last" | null>(null);
  const { redact, setRedact, show } = useRedactedShow([sourceId, sessionId, track, manifest?.title ?? "", ...(page?.events.flatMap(e => [e.label, e.preview]) ?? []), detail?.content ?? "", detail?.eventContent?.text ?? "", detail?.pairedEvent?.preview ?? "", ...knownTracks.map(t => t.label)], { secrets: true });

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setKnownTracks([]); trackPositions.current.clear();
    setTrack(p.get("track") || sessionId);
    setTargetId(p.get("event"));
    setKind(kinds.includes(p.get("kind") || "") ? p.get("kind")! : "all");
    setSearch(p.get("q") || "");
    setReady(true);
  }, [sourceId, sessionId]);

  const writeUrl = useCallback((event: ReplayEvent | null, nextTrack = track, nextKind = kind, nextQuery = search) => {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries({ track: nextTrack === sessionId ? "" : nextTrack, event: event?.id ?? "", kind: nextKind === "all" ? "" : nextKind, q: nextQuery })) {
      if (value) url.searchParams.set(key, value); else url.searchParams.delete(key);
    }
    window.history.replaceState(window.history.state, "", url);
  }, [track, kind, search, sessionId]);

  useEffect(() => {
    const epoch = ++requestEpoch.current;
    pollAbort.current?.abort(); busy.current = false;
    setManifest(null); currentRef.current = null; setPage(null); setSelected(null); selectionRef.current = null; setDetail(null);
    advanceSelection.current = null; navigationPending.current = false;
    setScrollTop(0); if (listRef.current) listRef.current.scrollTop = 0;
    setOffset(0); setPlaying(false); setFollowing(false); setLivePinned(false); setSeenCount(0); setSourceUnavailable(false); setError(null); setPageError(null); setNotice(null); setDetailError(null); treeAt.current = 0;
    return () => { requestEpoch.current = epoch + 1; pollAbort.current?.abort(); };
  }, [sourceId, track, refresh]);

  const poll = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const epoch = requestEpoch.current;
    const controller = new AbortController(); pollAbort.current = controller;
    const p = new URLSearchParams({ sourceId, sessionId: track });
    const old = currentRef.current;
    if (old) p.set("generation", old.generation);
    if (refreshRequested.current) p.set("refresh", "1");
    // Let the first event window render before broader lineage discovery.
    const tree = Boolean(old) && Date.now() - treeAt.current > 10000;
    if (tree) p.set("tree", "1");
    try {
      const next = await getJson<ReplayManifest>(`/api/collection/replay?${p}`, controller.signal);
      if (epoch !== requestEpoch.current) return;
      refreshRequested.current = false;
      if (tree) treeAt.current = Date.now();
      if (next.tracks) setKnownTracks(next.tracks);
      const merged = { ...next, tracks: next.tracks ?? old?.tracks, lineageNotice: next.lineageNotice ?? old?.lineageNotice };
      currentRef.current = merged; setManifest(merged); setError(null); setBackoff(2000);
      setFollowIdle(Boolean(old && next.count === old.count));
      if (!old) setSeenCount(next.count);
      if (next.status === "source_changed" || next.status === "unavailable") { setFollowing(false); setPlaying(false); }
      if (livePinned && next.count > (old?.count ?? 0)) {
        advanceSelection.current = "last"; setOffset(Math.max(0, next.count - 240)); setSeenCount(next.count);
      }
    } catch (e) {
      if (controller.signal.aborted || epoch !== requestEpoch.current) return;
      if (e instanceof ReplayRequestError && (e.status === 404 || e.status === 410)) { setSourceUnavailable(true); setFollowing(false); setPlaying(false); }
      setError(e instanceof Error ? e.message : "Connection interrupted"); setBackoff(v => Math.min(30000, v * 2));
    } finally { if (epoch === requestEpoch.current) busy.current = false; }
  }, [sourceId, track, livePinned]);
  useVisibilityPoll(poll, error ? backoff : manifest?.status === "indexing" ? 250 : 2000,
    [sourceId, track, refresh, ready, following], ready && !sourceUnavailable && (!manifest || !manifest.tracks || manifest.status === "indexing" || following));

  useEffect(() => {
    if (!manifest) return;
    const controller = new AbortController();
    const p = new URLSearchParams({ sourceId, sessionId: track, generation: manifest.generation, offset: String(offset), kind, q: query });
    if (targetId) p.set("eventId", targetId);
    setPageError(null);
    getJson<ReplayPage>(`/api/collection/replay/events?${p}`, controller.signal).then(next => {
      setPage(next);
      const requested = advanceSelection.current;
      const retained = selectionRef.current;
      const choice = requested === "last" ? next.events.at(-1) : targetId ? next.events.find(e => e.id === targetId) : requested === "first" || !retained ? next.events[0] : next.events.find(e => e.id === retained.id);
      if (choice) {
        setSelected(choice); selectionRef.current = choice;
        if (navigationPending.current) { writeUrl(choice); navigationPending.current = false; }
      }
      if (requested || targetId) { setScrollTop(0); if (listRef.current) listRef.current.scrollTop = 0; }
      if (requested) advanceSelection.current = null;
    }).catch(e => { if (!controller.signal.aborted) { setPageError(e.message); setPlaying(false); } });
    return () => controller.abort();
  }, [sourceId, track, manifest?.generation, manifest?.count, manifest?.status, offset, kind, query, targetId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setDetail(null); setDetailError(null);
    if (!selected || !manifest) return;
    const controller = new AbortController();
    const p = new URLSearchParams({ sourceId, sessionId: track, generation: manifest.generation, id: selected.id });
    getJson<ReplayDetail>(`/api/collection/replay/event?${p}`, controller.signal).then(setDetail).catch(e => {
      if (!controller.signal.aborted) setDetailError(e.message);
    });
    return () => controller.abort();
  }, [sourceId, track, selected?.id, manifest?.generation, manifest?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = useCallback((event: ReplayEvent, manual = true) => {
    setSelected(event); selectionRef.current = event;
    if (manual) { setPlaying(false); setLivePinned(false); advanceSelection.current = null; setTargetId(null); setNotice(null); if (page) setOffset(page.offset); writeUrl(event); }
    const index = page?.events.findIndex(e => e.id === event.id) ?? -1;
    if (listRef.current && index >= 0) {
      const top = index * 76;
      if (top < listRef.current.scrollTop || top + 76 > listRef.current.scrollTop + listRef.current.clientHeight) listRef.current.scrollTop = Math.max(0, top - 152);
    }
  }, [page, writeUrl]);
  const step = useCallback((direction: -1 | 1, manual = true) => {
    if (!page || !selected) return;
    const index = page.events.findIndex(e => e.id === selected.id);
    const next = page.events[index + direction];
    if (next) choose(next, manual);
    else if (direction > 0 && page.nextCursor) { navigationPending.current = manual; if (manual) setPlaying(false); advanceSelection.current = "first"; setTargetId(null); setOffset(page.offset + page.events.length); }
    else if (direction < 0 && page.offset > 0) { navigationPending.current = manual; if (manual) setPlaying(false); advanceSelection.current = "last"; setTargetId(null); setOffset(Math.max(0, page.offset - 240)); }
    else { setPlaying(false); writeUrl(selected); }
  }, [page, selected, choose, writeUrl]);
  useEffect(() => {
    if (!playing || !selected || !page || !manifest) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const next = page.events[page.events.findIndex(e => e.id === selected.id) + 1];
    if (next) timer = setTimeout(() => step(1, false), playbackDelay(selected, next, manifest.timing, speed, skipIdle));
    else if (page.nextCursor) {
      // Obtain the next timestamp before crossing a page boundary. A page fetch
      // must not replace a recorded gap with a synthetic 100ms transition.
      const p = new URLSearchParams({ sourceId, sessionId: track, generation: manifest.generation, cursor: page.nextCursor, kind, q: query });
      getJson<ReplayPage>(`/api/collection/replay/events?${p}`, controller.signal).then(nextPage => {
        const first = nextPage.events[0];
        if (!first || controller.signal.aborted) return;
        timer = setTimeout(() => {
          setTargetId(null); setOffset(nextPage.offset); setPage(nextPage);
          setSelected(first); selectionRef.current = first;
          setScrollTop(0); if (listRef.current) listRef.current.scrollTop = 0;
        }, playbackDelay(selected, first, manifest.timing, speed, skipIdle));
      }).catch(e => { if (!controller.signal.aborted) { setPlaying(false); setPageError(e.message); } });
    } else { setPlaying(false); writeUrl(selected); }
    return () => { clearTimeout(timer); controller.abort(); };
  }, [playing, selected, page, manifest, speed, skipIdle, step, sourceId, track, kind, query, writeUrl]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOptionsOpen(false); return; }
      if (event.target instanceof HTMLElement && (event.target.closest("input,textarea,select,button,a,summary") || event.target.isContentEditable)) return;
      if (event.code === "Space") { event.preventDefault(); setPlaying(v => { if (v) writeUrl(selectionRef.current); return !v; }); setFollowing(false); }
      if (event.key === "ArrowRight") { event.preventDefault(); step(1); }
      if (event.key === "ArrowLeft") { event.preventDefault(); step(-1); }
    };
    window.addEventListener("keydown", handler); return () => window.removeEventListener("keydown", handler);
  }, [step, writeUrl]);

  function seek(position: number) {
    setPlaying(false); setLivePinned(false); setTargetId(null);
    const event = page?.events.find(e => e.sequence === position);
    if (event) choose(event); else { setKind("all"); setSearch(""); setOffset(position); advanceSelection.current = "first"; navigationPending.current = true; }
  }
  function changeFilter(nextKind: string, nextQuery = search) {
    setNotice(null); setKind(nextKind); setSearch(nextQuery); setScrollTop(0); if (listRef.current) listRef.current.scrollTop = 0; setOffset(0); setTargetId(null); setSelected(null); selectionRef.current = null; setPlaying(false); setLivePinned(false); writeUrl(null, track, nextKind, nextQuery);
  }
  function jumpLive() { setKind("all"); setSearch(""); setTargetId(null); setLivePinned(true); setPlaying(false); setSeenCount(manifest?.count ?? 0); advanceSelection.current = "last"; navigationPending.current = true; setOffset(Math.max(0, (manifest?.count ?? 0) - 240)); if (page?.events.at(-1)?.sequence === (manifest?.count ?? 0) - 1) { advanceSelection.current = null; navigationPending.current = false; choose(page.events.at(-1)!, false); writeUrl(page.events.at(-1)!, track, "all", ""); } }
  async function nextError() {
    if (!manifest) return;
    setPlaying(false); setLivePinned(false);
    try {
      const epoch = requestEpoch.current;
      const p = new URLSearchParams({ sourceId, sessionId: track, generation: manifest.generation, kind: "errors", afterSequence: String(selected?.sequence ?? -1) });
      const errors = await getJson<ReplayPage>(`/api/collection/replay/events?${p}`);
      if (epoch !== requestEpoch.current) return;
      const found = errors.events[0];
      if (found) { setKind("all"); setSearch(""); setNotice(null); setTargetId(found.id); writeUrl(found, track, "all", ""); }
      else setNotice(manifest.status === "indexing" ? "No later error in indexed evidence yet." : "No later recorded error. Use the timeline to revisit earlier events.");
    } catch (e) { setPageError(e instanceof Error ? e.message : "Could not find the next error."); }
  }
  useEffect(() => {
    const list = listRef.current;
    const index = page?.events.findIndex(e => e.id === selected?.id) ?? -1;
    if (!list || index < 0) return;
    const top = index * 76;
    if (top < list.scrollTop || top + 76 > list.scrollTop + list.clientHeight) list.scrollTop = Math.max(0, top - 152);
  }, [selected?.id, page, panel]);
  const tracks = manifest?.tracks ?? knownTracks;
  const selectedIndex = page?.events.findIndex(e => e.id === selected?.id) ?? -1;
  const prev = selectedIndex > 0 ? page?.events[selectedIndex - 1] : undefined;
  const idleGap = selected?.at != null && prev?.at != null ? selected.at - prev.at : 0;
  const start = Math.max(0, Math.floor(scrollTop / 76) - 4);
  const visible = page?.events.slice(start, start + 16) ?? [];
  const status = sourceUnavailable ? "Source unavailable" : error ? "Disconnected · retrying" : manifest?.status === "source_changed" ? "Source changed" : manifest?.status === "unavailable" ? "Source unavailable" : manifest?.status === "indexing" ? "Catching up" : following ? followIdle ? "Following · idle" : "Following · new activity" : "Recorded session";
  const transcriptHref = `/collection/session?sourceId=${encodeURIComponent(sourceId)}&sessionId=${encodeURIComponent(track)}`;
  const counts = useMemo(() => ({ tracks: tracks.length || 1, newEvents: Math.max(0, (manifest?.count ?? 0) - seenCount) }), [tracks.length, manifest?.count, seenCount]);

  const atEnd = !!page && selectedIndex === page.events.length - 1 && !page.nextCursor;
  const timingLabel = !manifest ? "Opening source…" : manifest.timing === "recorded" ? "Recorded timestamps" : "Event-paced";
  const coverageLabel = !manifest ? "Opening source…" : sourceUnavailable ? "Unavailable" : manifest?.status === "indexing" ? "Indexing · partial coverage" : manifest?.status === "unavailable" ? "Retained projection" : manifest?.status === "source_changed" ? "Source changed" : "Indexed source";
  return <div className="replay-workspace">
    <div className="replay-breadcrumb"><Link href="/collection"><ArrowLeft size={14} /> Collection</Link><span>/</span><span>Session replay</span><span className={clsx("replay-status", following && "is-live")} role="status"><Radio size={12} />{status}</span></div>
    <header className="replay-heading"><div><p className="replay-eyebrow">Observe / Replay</p><h1>{show(manifest?.title || "Session replay")}</h1>
      <div className="replay-metrics" aria-label="Session coverage"><span><strong>{manifest?.count.toLocaleString() ?? "—"}</strong> indexed events</span><span>{counts.tracks} {counts.tracks === 1 ? "track" : "tracks"}</span><span title={manifest?.timing === "event-paced" ? "Missing or regressing timestamps: playback advances one event per second at 1×." : "Playback uses recorded timestamps; the timeline preserves event order."}>{timingLabel}</span><span className={manifest?.status !== "ready" ? "replay-coverage" : "replay-coverage-ready"}>{coverageLabel}</span></div>
    </div><div className="replay-heading-actions"><RedactToggle redact={redact} onToggle={() => setRedact(v => !v)} /><Link className="replay-button" href={transcriptHref} onClick={() => { setPlaying(false); writeUrl(selected); }}><FileText size={15} />Transcript</Link></div></header>
    {(error || manifest?.message) && <div className="replay-notice" role="alert"><AlertTriangle size={16} /><span>{show(error || manifest?.message || "")}</span><button className="replay-button" onClick={() => { refreshRequested.current = true; setTargetId(null); writeUrl(null); setRefresh(v => v + 1); }}><RefreshCw size={14} />Refresh source</button></div>}
    <section className="replay-transport" aria-label="Replay controls">
      <button className="replay-icon" aria-label="Previous event" disabled={!selected || (selected.sequence === 0 && offset === 0)} onClick={() => step(-1)}><SkipBack size={17} /></button>
      <button className="replay-button replay-primary" disabled={!selected} onClick={() => { if (playing) writeUrl(selected); setPlaying(!playing); setFollowing(false); setLivePinned(false); }}>{playing ? <Pause size={16} /> : <Play size={16} />}{playing ? "Pause" : "Play"}</button>
      <button className="replay-icon" aria-label="Next event" disabled={!selected || atEnd} onClick={() => step(1)}><SkipForward size={17} /></button>
      <label className="replay-speed">Speed<select value={speed} onChange={e => setSpeed(Number(e.target.value))} aria-label="Playback speed">{speeds.map(s => <option key={s} value={s}>{s}×</option>)}</select></label>
      <button className="replay-icon replay-options-toggle" aria-label="Playback options" aria-expanded={optionsOpen} aria-controls="replay-options" onClick={() => setOptionsOpen(v => !v)}><SlidersHorizontal size={17} /></button>
      <button className="replay-button replay-next-error" aria-label="Next error" onClick={() => void nextError()} disabled={!manifest}><AlertTriangle size={14} /><span>Next error</span></button>
      <div id="replay-options" className={clsx("replay-options", optionsOpen && "is-open")}>
      <label className="replay-check"><input type="checkbox" checked={skipIdle} onChange={e => setSkipIdle(e.target.checked)} />Skip idle gaps</label>
      <div className="replay-transport-spacer" />
      <button className={clsx("replay-button", following && "replay-active")} disabled={!manifest || ["source_changed", "unavailable"].includes(manifest.status)} aria-pressed={following} onClick={() => { setFollowing(!following); setPlaying(false); if (!following) jumpLive(); }}><Radio size={15} />{following ? "Stop following" : "Follow live"}</button>
      {(following || counts.newEvents > 0) && <button className="replay-button" onClick={jumpLive}>Jump to live{counts.newEvents ? ` · ${counts.newEvents} new` : ""}</button>}
      </div>
    </section>
    {counts.newEvents > 0 && following && <div className="replay-mobile-live"><span>{counts.newEvents} new recorded {counts.newEvents === 1 ? "event" : "events"}</span><button className="replay-button" onClick={() => { jumpLive(); setOptionsOpen(false); }}>Jump to latest</button></div>}
    <section className="replay-timeline" aria-label="Activity timeline"><div className="replay-section-label"><span>Activity · source order</span><span>{selected ? `Event ${selected.sequence + 1} · ${stamp(selected.at)}` : "Select an event"}</span></div><div className="replay-bars">{manifest?.timeline.map(bin => <button key={bin.sequence} title={`${bin.count} events · ${bin.errors} errors · ${stamp(bin.at)}`} aria-label={`Seek to event ${bin.sequence + 1}`} onClick={() => seek(bin.sequence)} style={{ height: `${Math.max(8, Math.min(22, 6 + Math.log2(bin.count + 1) * 4))}px` }} className={clsx(bin.errors > 0 && "has-errors", selected && selected.sequence >= bin.sequence && selected.sequence < bin.sequence + bin.count && "is-selected")} />)}</div><input aria-label="Replay position" type="range" min={0} max={Math.max(0, (manifest?.count ?? 1) - 1)} value={selected?.sequence ?? 0} aria-valuetext={selected ? `Event ${selected.sequence + 1} of ${manifest?.count ?? 0}: ${show(selected.label)}` : "No event selected"} disabled={!manifest?.count} onChange={e => seek(Number(e.target.value))} /><div className="replay-section-label"><span>{manifest?.status === "indexing" ? "Only indexed evidence is seekable while indexing continues." : "Select a moment to inspect its evidence."}</span><span>{skipIdle && idleGap > 2000 ? `${(idleGap / 1000).toFixed(1)}s recorded idle gap` : manifest?.timing === "event-paced" ? "1 event/second at 1× · pacing is synthetic" : ""}</span></div></section>
    {notice && <div className="replay-inline-notice replay-feedback" role="status"><span>{notice}</span><button className="replay-icon" aria-label="Dismiss navigation notice" onClick={() => setNotice(null)}><X size={14} /></button></div>}
    <nav className="replay-mobile-tabs" aria-label="Replay panels">{(["events", "agents", "evidence"] as Panel[]).map(p => <button className="replay-button" key={p} aria-pressed={panel === p} onClick={() => setPanel(p)}>{p === "events" ? "Events" : p === "agents" ? "Agents" : `Evidence${selected ? ` · ${selected.sequence + 1}` : ""}`}</button>)}</nav>
    <div className={clsx("replay-columns", agentsCollapsed && "agents-collapsed")}>
      <aside className={clsx("replay-card replay-agents", panel === "agents" && "replay-mobile-visible")}><div className="replay-agent-heading"><h2><GitBranch size={15} />Agent tracks <span>({counts.tracks})</span></h2><button className="replay-icon replay-collapse-agents" aria-label={agentsCollapsed ? "Expand agent tracks" : "Collapse agent tracks"} aria-expanded={!agentsCollapsed} onClick={() => setAgentsCollapsed(v => !v)}>{agentsCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}</button></div><details open><summary className="replay-tree-summary">Recorded session tree</summary><div className="replay-track-list">{tracks.map(t => <button key={t.sessionId} style={{ paddingLeft: 8 + Math.min(t.depth ?? 0, 4) * 10 }} className={clsx("replay-track", t.sessionId === track && "is-selected")} title={show(t.label)} disabled={t.ambiguous} aria-pressed={t.sessionId === track} onClick={() => { trackPositions.current.set(track, { id: selected?.id ?? null, kind, search });
        const saved = trackPositions.current.get(t.sessionId);
        setTargetId(saved?.id ?? null); setKind(saved?.kind ?? "all"); setSearch(saved?.search ?? "");
        setTrack(t.sessionId); setPanel("events"); writeUrl(saved?.id ? { id: saved.id } as ReplayEvent : null, t.sessionId, saved?.kind ?? "all", saved?.search ?? ""); }}><span className="replay-track-icon"><GitBranch size={14} /></span><span><strong>{show(t.label)}</strong><small>{t.ambiguous ? "Ambiguous identity" : !t.available ? "Raw unavailable" : t.relation === "parent" ? "Parent track" : t.parentSessionId ? "Child track" : "Root track"}</small></span><ChevronRight size={13} /></button>)}</div></details><p className="replay-footnote">{manifest?.lineageNotice || (knownTracks.length ? "Recorded linked sessions. Unavailable recordings remain listed." : "Opening recorded lineage…")}</p></aside>
      <section className={clsx("replay-card replay-events", panel === "events" && "replay-mobile-visible")} aria-label="Session events"><div className="replay-events-heading"><h2>Event stream</h2><span>{page?.total.toLocaleString() ?? "—"} {manifest?.status === "indexing" ? "indexed matches" : "events"}</span></div><label className="replay-search"><Search size={15} /><input aria-label="Search indexed evidence" placeholder="Search indexed evidence…" maxLength={300} value={search} onChange={e => changeFilter(kind, e.target.value)} /></label><div className="replay-filters" aria-label="Event types">{kinds.map(k => <button key={k} aria-pressed={kind === k} onClick={() => changeFilter(k)}>{k === "all" ? "All events" : k === "activity" ? "Activity" : k === "chat" ? "Conversation" : k[0].toUpperCase() + k.slice(1)}</button>)}</div>
        {manifest?.coverage === "partial" && <p className="replay-search-coverage" role="status">Indexing continues. Search and filters cover indexed previews only.</p>}
        {query && manifest?.coverage === "complete" && <p className="replay-search-coverage">Matches in indexed previews. Expanded source content is not searched.</p>}
        {pageError && <div className="replay-inline-notice" role="status">{show(pageError)} <button onClick={() => { setTargetId(null); setOffset(0); setPageError(null); setRefresh(v => v + 1); }}>Reload events</button></div>}
        {!page ? <p className="replay-empty" role="status">Loading recorded events…</p> : page.events.length === 0 ? <p className="replay-empty">{query || kind !== "all" ? "No indexed events match these filters. Clear them to return to the session." : manifest?.status === "indexing" ? "The first event window is being indexed." : "No complete recorded events are available yet."}</p> : <div className="replay-event-list" ref={listRef} onScroll={e => setScrollTop(e.currentTarget.scrollTop)}><div style={{ height: page.events.length * 76, position: "relative" }}>{visible.map((event, index) => <button key={event.id} className={clsx("replay-event", event.id === selected?.id && "is-selected", event.kind === "errors" && "is-error")} style={{ top: (start + index) * 76 }} aria-pressed={event.id === selected?.id} aria-label={`Event ${event.sequence + 1}: ${show(event.label)}`} onClick={() => { choose(event); setPanel("evidence"); }}><span className="replay-event-number" aria-hidden="true">{event.sequence + 1}</span><span className="replay-event-symbol">{event.kind === "errors" ? <AlertTriangle size={16} /> : event.tool ? <Wrench size={16} /> : <MessageSquare size={16} />}</span><span className="replay-event-copy"><span><strong>{show(event.label)}</strong><time>{stamp(event.at)}</time></span><span className="replay-event-preview">{show(event.preview || "Source metadata")}</span><span className="replay-event-meta">#{event.sequence + 1} · {event.kind}{event.inherited ? " · inherited context" : ""}{event.tool?.phase ? ` · ${event.tool.phase}` : ""}</span></span></button>)}</div></div>}
        {(query || kind !== "all") && <button className="replay-clear-filter" onClick={() => changeFilter("all", "")}><X size={12} />Clear filters</button>}
        <div className="replay-pagination"><button className="replay-button" disabled={!page || page.offset === 0} onClick={() => { navigationPending.current = true; setPlaying(false); advanceSelection.current = "first"; setTargetId(null); setOffset(Math.max(0, (page?.offset ?? 0) - 240)); if (listRef.current) listRef.current.scrollTop = 0; }}>Previous window</button><span>{page?.events.length ? `${page.offset + 1}–${page.offset + page.events.length}` : "0"} / {page?.total ?? "—"}</span><button className="replay-button" disabled={!page?.nextCursor} onClick={() => { navigationPending.current = true; setPlaying(false); advanceSelection.current = "first"; setTargetId(null); setOffset((page?.offset ?? 0) + (page?.events.length ?? 0)); if (listRef.current) listRef.current.scrollTop = 0; }}>Next window</button></div>
      </section>
      <ReplayEvidence selected={selected} detail={detail} detailError={detailError} total={manifest?.count ?? 0} show={show} visible={panel === "evidence"} onPair={(id) => { setKind("all"); setSearch(""); setPlaying(false); setLivePinned(false); navigationPending.current = true; setTargetId(id); }} onTranscript={() => { setPlaying(false); writeUrl(selected); }} />
    </div>
  </div>;
}
