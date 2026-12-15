"use client";

import { useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { savedMatches, savedWindow } from "@/lib/live/reader-text";
import { HighlightText } from "@/components/TranscriptSearch";

function Context({ title, text, pattern }: { title: string; text: string; pattern?: RegExp }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{title}</summary>
    {open && <p><HighlightText text={text} query={pattern ?? ""}/></p>}
  </details>;
}

export default function SavedPassage({ label, text, query }: { label: string; text: string; query: string }) {
  const { offsets, pattern, split } = useMemo(() => savedMatches(text, query), [text, query]);
  const [position, setPosition] = useState(0);
  const marker = useRef<HTMLElement>(null);
  if (!text.trim()) return null;
  const count = offsets.length / 2;
  const current = Math.max(0, Math.min(count - 1, position));
  const at = offsets[current * 2] ?? 0, end = offsets[current * 2 + 1] ?? 0;
  const { before, after } = savedWindow(text, at, end);
  const render = (from: number, to: number) =>
    <HighlightText text={text.slice(from, to)} query={pattern ?? ""}/>;

  function move(next: number) {
    if (next < 0 || next >= count) return;
    setPosition(next);
    requestAnimationFrame(() => {
      const el = marker.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight - 90)
        el.scrollIntoView({ block: "center", behavior: "instant" });
    });
  }

  return <article aria-label={label}>
    <header>
      <h2>{label}</h2>
      {count > 0 && <div className="saved-match">
        <span role="status">{split ? "Individual terms" : "Exact match"} · {current + 1} of {count}</span>
        {count > 1 && <>
          <button type="button" aria-label={"Previous match in " + label} aria-disabled={current === 0}
            onClick={() => move(current - 1)}><ChevronLeft size={18} aria-hidden /></button>
          <button type="button" aria-label={"Next match in " + label} aria-disabled={current === count - 1}
            onClick={() => move(current + 1)}><ChevronRight size={18} aria-hidden /></button>
        </>}
      </div>}
    </header>
    <div key={at}>
      {before > 0 && <Context title="Earlier text" text={text.slice(0, before)} pattern={pattern}/>}
      <p>{render(before, at)}{count > 0 && <mark ref={marker} aria-current="true">{text.slice(at, end)}</mark>}{render(end, after)}</p>
      {after < text.length && <Context title="More saved text" text={text.slice(after)} pattern={pattern}/>}
    </div>
  </article>;
}
