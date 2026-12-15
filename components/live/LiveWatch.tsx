"use client";

import { useMemo, useState } from "react";
import type { LiveSessionListItem as Session } from "@/lib/live";
import { displayText, relativeTime, sessionKey, shortId } from "./live-shared";
import { rules, watchSessions, type Rule } from "./live-watch";

export function LiveWatch({ sessions, redact, users, onSelect }: {
  sessions: Session[];
  redact: boolean;
  users: ReadonlySet<string>;
  onSelect: (session: Session, opener: HTMLButtonElement) => void;
}) {
  const [enabled, setEnabled] = useState<Rule[]>([]);
  const [limit, setLimit] = useState(6);
  const [alertLimit, setAlertLimit] = useState(6);
  const { alerts, children, parentOf } = useMemo(() => watchSessions(sessions, enabled), [sessions, enabled]);
  const row = (s: Session, note: string) => (
    <button type="button" onClick={e => onSelect(s, e.currentTarget)}
      className="min-w-0 flex-1 rounded px-2 py-2 text-left hover:bg-bg-elev">
      <span className="block truncate font-medium">
        {displayText(s.agentLabel || s.displayTitle || s.model || "Session", redact, users)}
        {!redact && <span className="ml-2 text-fg-muted">{shortId(s.sessionId)}</span>}
      </span>
      <span className="block text-fg-muted">
        {s.lastEventAt > 0 ? relativeTime(s.lastEventAt) : "Time unknown"} · {note}
      </span>
    </button>
  );
  return <div className="mb-4 grid min-w-0 items-start gap-3 text-xs lg:grid-cols-2">
    <details className="min-w-0 rounded-lg border border-bd-subtle p-3">
      <summary className="cursor-pointer font-medium">Session alerts · <span aria-live="polite" className={alerts.length ? "text-warn" : "text-fg-muted"}>
        {enabled.length ? alerts.length + " matching" : "Off"}
      </span></summary>
      <p className="my-3 text-fg-muted">Local to this view. Checks all non-archived sessions in each scan, including earlier errors.</p>
      <div className="mb-2 flex flex-wrap gap-3">
        {(Object.keys(rules) as Rule[]).map(rule => <label className="flex items-center gap-1" key={rule}>
          <input type="checkbox" checked={enabled.includes(rule)} onChange={() => setEnabled(old =>
            old.includes(rule) ? old.filter(r => r !== rule) : [...old, rule])} />
          {rules[rule]}
        </label>)}
      </div>
      {alerts.slice(0, alertLimit).map(({session, reasons}) =>
        <div className="flex border-t border-bd-subtle" key={sessionKey(session)}>
          {row(session, reasons.map(r => rules[r]).join(" · "))}
        </div>)}
      {alerts.length > alertLimit && <button type="button" className="py-2 underline" onClick={() => setAlertLimit(n => n + 12)}>More alerts</button>}
    </details>
    <details className="min-w-0 rounded-lg border border-bd-subtle p-3">
      <summary className="cursor-pointer font-medium">Subagents · {children.length} recorded</summary>
      <p className="my-3 text-fg-muted">{children.length ? "Latest recorded event first. Counts cover the whole session. Open a row for evidence." : "No child sessions identified in this scan."}</p>
      {children.slice(0, limit).map(s => {
        const parent = parentOf(s);
        return <div key={sessionKey(s)} className="flex items-center gap-2 border-t border-bd-subtle">
          {row(s, [s.numTurns + " turns", s.toolCalls + " tool calls", s.toolErrors + " tool errors",
            s.archived && "Archived", s.isError && "Failed"].filter(Boolean).join(" · "))}
          {parent ? <button type="button" className="p-2 underline" onClick={e => onSelect(parent, e.currentTarget)}>Open parent</button>
            : <span className="max-w-[30%] text-fg-muted">{parent === null ? "Ambiguous parent" : s.parentSessionId ? "Parent unavailable" : "No parent link"}</span>}
        </div>;
      })}
      {children.length > limit && <button type="button" className="py-2 underline" onClick={() => setLimit(n => n + 12)}>More subagents</button>}
    </details>
  </div>;
}
