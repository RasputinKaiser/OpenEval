"use client";

import { useState } from "react";
import type { LiveTranscriptTurn as Turn } from "@/lib/live";
import { isAgentReasoningTurn } from "./live/live-shared";
import { eventTime, pairing, readerContext } from "./turn-forensics";

type Props = {
  turns: Turn[];
  index: number;
  sourceId: string;
  group?: readonly number[];
  issue?: string;
  prompts: readonly number[];
  show: (value: unknown) => string;
  navigate: (index: number) => void;
};

export default function TurnForensics(props: Props) {
  const [open, setOpen] = useState(false);
  return <details className="mt-1 text-xs text-fg-muted [overflow-wrap:anywhere]" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer py-1 hover:text-fg">Inspect event{props.group && props.group.length > 1 ? ` · Same call ID · ${props.group.length} loaded events` : ""}</summary>
    {open && <EventDetails {...props} />}
  </details>;
}

function EventDetails({ turns, index, sourceId, group = [], issue, prompts, show, navigate }: Props) {
  const [page, setPage] = useState(0);
  const event = turns[index];
  const { record, tool } = event;
  const time = eventTime(event);
  const match = tool && pairing(turns, index, group);
  const context = readerContext(turns, index, prompts);
  const limit = 12;
  const offset = Math.min(page * limit, Math.max(0, Math.floor((group.length - 1) / limit) * limit));
  return <div className="my-1 space-y-2 rounded border border-bd bg-bg p-3 leading-5">
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
      <dt>Source</dt><dd>{show(sourceId)} · {show(event.type)}{event.subtype && " / " + show(event.subtype)}{event.inherited && " · Inherited context"}</dd>
      <dt>Location</dt><dd className="mono">{record ? <>
        Record {record.index} · Expansion {record.expansion}
        {record.rowId != null && <> · Row {record.rowId}</>}
        {record.byteOffset != null && <> · Byte {record.byteOffset}</>}
      </> : "Source coordinates unavailable"}</dd>
      <dt>Time</dt><dd>{time == null ? "Timestamp unavailable" : new Date(time).toISOString() + (event.timing === "recorded" ? " · Recorded" : " · Origin unspecified")}</dd>
      <dt>Signal</dt><dd>{event.severity} · Normalized</dd>
      {tool && <>
        <dt>Tool</dt><dd>{show(tool.name)} · {tool.phase} · ID {tool.callId?.trim() ? show(tool.callId) : "unavailable"}</dd>
        <dt>Status</dt><dd>{tool.status ? show(tool.status) : "No status value"} · {tool.statusSource ? "Signal " + tool.statusSource : "Origin unspecified"}</dd>
      </>}
      {match && <>
        <dt>Loaded match</dt>
        <dd className={!issue && match.certain ? "" : "text-warn"}>{issue ?? match.message}{!issue && match.elapsed && " · " + match.elapsed}</dd>
      </>}
    </dl>
    {group.length > 1 && tool?.callId?.trim() && <div className="flex flex-wrap gap-2">
      {group.slice(offset, offset + limit).map(i => <button key={i} disabled={index === i} onClick={() => navigate(i)}
        className="rounded border border-bd px-2 py-1 text-accent-soft disabled:text-fg-dim">
        {turns[i].tool?.phase} · #{i + 1}{index === i && " (here)"}
      </button>)}
      {offset > 0 && <button onClick={() => setPage(page - 1)}>Previous events</button>}
      {offset + limit < group.length && <button onClick={() => setPage(page + 1)}>More events</button>}
    </div>}
    {context.length > 0 && <div className="space-y-1 border-t border-bd pt-2">
      <p className="text-fg-dim">Loaded context · source order · jumps clear filters and search</p>
      {context.map(([label, i]) => <button key={i} onClick={() => navigate(i)}
        className="flex w-full gap-2 py-1 text-left hover:text-fg">
        <span className="shrink-0 text-accent-soft">{label} · #{i + 1}</span>
        <span className="truncate">{show(turns[i].label)}{!turns[i].reasoning && !isAgentReasoningTurn(turns[i]) && turns[i].preview && " · " + show(turns[i].preview).slice(0, 150)}</span>
      </button>)}
    </div>}
  </div>;
}
