"use client";

import Link from "next/link";
import {saveClip} from "./reading-shelf";
import { useEffect, useMemo, useState } from "react";
import type { LiveTranscriptTurn as Turn } from "@/lib/live";
import { parseNotes, evidenceKey, positionUrl, readerMap } from "./transcript-reader";

const colors = ["bg-fg-dim/40", "bg-fg-muted", "bg-accent-soft", "bg-warn", "bg-err"];
const names = ["Other", "Assistant", "Prompt", "Warning", "Error"];

export default function TranscriptReader({ turns, current, sourceId, sessionId, show, navigate, map, moved }: {
  turns: Turn[]; current: number; sourceId: string; sessionId: string;
  show: (v: unknown) => string; navigate: (index: number) => void;
  map: ReturnType<typeof readerMap>; moved: boolean;
}) {
  const storage = "openeval.reader.v1." + JSON.stringify([sourceId, sessionId]);
  const [status,statusText]=useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [resume, setResume] = useState("");
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const key = turns[current] ? evidenceKey(turns[current]) : "";
  useEffect(() => {
    try {
      setNotes(parseNotes(localStorage.getItem(storage)));
      setResume(localStorage.getItem(storage + ".position") ?? "");
    } catch { setFailed(true); }
  }, [storage]);
  useEffect(() => {
    if (!key || !moved) return;
    const timer = setTimeout(() => {
      try { localStorage.setItem(storage + ".position", key); } catch { setFailed(true); }
    }, 350);
    return () => clearTimeout(timer);
  }, [storage, key, moved]);

  function update(id: string, value?: string) {
    const next = { ...notes };
    if (value === undefined) delete next[id];
    else next[id] = value;
    setNotes(next);
    try { localStorage.setItem(storage, JSON.stringify(next)); } catch { setFailed(true); }
  }
  function go(index: number) { setOpen(false); navigate(index); }
  function link(id: string, text: string) {
    const index = map.records.get(id.split("@")[0]);
    if (!id.includes("@")) return <span className="text-warn">{text} · Unverified older bookmark</span>;
    if (index != null && evidenceKey(turns[index]) !== id)
      return <span className="text-warn">{text} · Evidence changed</span>;
    const href = positionUrl(sourceId, sessionId, id);
    return index != null ? <button className="text-accent-soft" onClick={() => go(index)}>{text}</button>
      : href && <a className="text-accent-soft" href={href}>{text} ↗</a>;
  }
  const chapters = useMemo(() => map.prompts.map((i, n) => (
    <option key={i} value={i}>{n + 1} · {show(turns[i].preview || turns[i].label).slice(0, 90)}</option>
  )), [map, turns, show]);
  const ids = Object.keys(notes);
  if (!turns.length) return null;
  return <div className="text-xs text-fg-muted">
    <div className="flex items-center gap-x-3 gap-y-1 flex-wrap">
      <span className="tabular-nums">Loaded source · {current + 1} / {turns.length}</span>
      {chapters.length > 0 && <select className="max-w-40 min-w-0 bg-bg py-1" aria-label="Prompt chapters in loaded turns" value="" onChange={e => go(Number(e.target.value))}>
        <option disabled value="">Chapters ({chapters.length})</option>{chapters}
      </select>}
      {key && <button className="text-accent-soft min-h-8" onClick={() => { if (!(key in notes)) update(key, ""); setOpen(true); }}>
        {key in notes ? "Saved ✓" : "Bookmark"}
      </button>}
      <button aria-expanded={open} onClick={() => setOpen(!open)}>Notes ({ids.length})</button>
      {resume && resume !== key && link(resume, "Resume")}
      <span className="ml-auto hidden sm:inline text-fg-dim">J / K move · / find</span>
    </div>
    <div className="flex gap-px items-center h-6" role="group" aria-label="Loaded transcript map in source order. Jumping clears filters and search.">
      {map.bins.map(({ start, target, priority }) => {
        const active = current >= start && current < start + map.width;
        const text = names[priority] + " · loaded turn " + (target + 1);
        return <button key={start} title={text} aria-label={text} aria-current={active || undefined} onClick={() => go(target)}
          className={`flex-1 hover:h-5 rounded-sm ${colors[priority]} ${active ? "h-5 ring-1 ring-fg" : priority > 1 ? "h-3" : "h-1.5"}`} />;
      })}
    </div>
    {failed && <p role="alert" className="text-warn">Browser storage unavailable. Changes may be lost on reload.</p>}
    {open && <div className="max-h-[30vh] overflow-auto space-y-3 py-2">
      <p>Notes stay in this browser in plain text. Avoid secrets. Bookmarks check the normalized preview and event metadata when opened.</p>
      <p>Save up to 100 excerpts in plain text on this browser. Each includes the displayed preview (up to 2,000 characters) and the current note. Avoid sensitive text.</p>
      <div className="flex flex-wrap gap-3 items-center">
        {key && key in notes && <button className="text-accent-soft min-h-10" onClick={()=>{
          try{saveClip({source:sourceId,session:sessionId,key,text:show(turns[current].preview).slice(0,2000),note:notes[key],at:Date.now()});statusText("Excerpt saved");}
          catch{statusText("Unable to save. Check storage or the 100 excerpt limit.");}
        }}>Save excerpt</button>}
        <Link prefetch={false} href="/collection/reading#excerpts" className="underline">Saved excerpts</Link><span role="status">{status}</span>
      </div>
      {!ids.length && <p>Bookmark the current turn to add a note.</p>}
      {ids.map(id => <div key={id}>
        <div className="flex justify-between mb-1">{link(id, "Record " + id.split("@")[0].replace(/\/$/, ""))}
          <button onClick={() => { if (!notes[id] || window.confirm("Delete this bookmark and note?")) update(id); }}>Remove</button>
        </div>
        <textarea aria-label={"Note for record " + id} maxLength={2000} rows={2} placeholder="Add a local note…" className="w-full rounded border border-bd bg-bg p-2" value={notes[id]} onChange={e => update(id, e.target.value)} />
      </div>)}
    </div>}
  </div>;
}
