"use client";

import Link from "next/link";
import { fmtTime, fmtStableDateTime } from "@/lib/format";
import { useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, FileText, Link2, Wrench } from "lucide-react";
import clsx from "clsx";
import { AgentReasoningBlock } from "../live/AgentReasoningBlock";
import type { ReplayDetail, ReplayEvent } from "@/lib/replay/types";

const stamp = (at?: number | null) => at == null ? "Time unavailable" : fmtTime(at) + " UTC";
const duration = (ms: number | undefined) => ms == null ? "Duration unknown" : `${(ms / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 })}s · recorded timestamps`;

export function ReplayEvidence({ selected, detail, detailError, total, show, visible, onPair, onTranscript }: {
  selected: ReplayEvent | null; detail: ReplayDetail | null; detailError: string | null; total: number;
  show: (value: unknown) => string; visible: boolean; onPair: (id: string) => void; onTranscript: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  useEffect(() => { setCopied(false); setCopyError(false); }, [selected?.id]);
  const paired = detail?.pairedEvent;
  const selectedContent = detail?.eventContent;
  const body = show(selectedContent?.text ?? selected?.preview ?? "");
  const pairId = detail?.event.pairId || selected?.pairId;
  const status = selected?.tool?.statusSource === "recorded" ? "Recorded status" : "Inferred from output";
  async function copyEvidence() {
    try { await navigator.clipboard.writeText(body); setCopied(true); setCopyError(false); }
    catch { setCopyError(true); }
  }
  return <aside className={clsx("replay-card replay-evidence", visible && "replay-mobile-visible")} aria-label="Selected event evidence">
    <h2><FileText size={16} />Evidence inspector</h2>
    {selected ? <div key={selected.id}>
      <div className="replay-evidence-position"><span>Event {selected.sequence + 1} of {total}</span><time>{stamp(selected.at)}</time></div>
      <h3 className={clsx(selected.kind === "errors" && "replay-error-title")}>{selected.kind === "errors" && <AlertTriangle size={17} />}{show(selected.label)}</h3>
      <div className="replay-evidence-tags"><span>#{selected.sequence + 1} · {selected.kind}{selected.tool ? ` · ${selected.tool.phase}` : ""}</span>{selected.inherited && <span>Inherited context</span>}{selected.kind === "errors" && <span className="replay-error-tag">{selected.tool ? status : "Recorded failure event"}</span>}</div>
      {detailError && <p className="replay-inline-notice" role="alert">{show(detailError)} The indexed preview remains available.</p>}
      {selected.reasoning ? <AgentReasoningBlock preview={show(selected.preview)} at={selected.at} /> : <section className="replay-recorded-content" aria-label="Recorded event content">
        <div className="replay-content-heading"><h4>{selectedContent?.label ?? (detail?.rawAvailable ? "Indexed preview" : "Indexed projection")}</h4><button className="replay-icon" aria-label="Copy displayed evidence" onClick={() => void copyEvidence()}>{copied ? <Check size={15} /> : <Copy size={15} />}</button></div>
        <pre className="replay-preview">{body || "No text content was recorded for this event."}</pre>
        {selectedContent?.truncated && <p className="replay-footnote">Recorded content capped at 64 KiB. Open transcript evidence for the source view.</p>}
        {(copied || copyError) && <p className="replay-copy-status" role="status">{copyError ? "Copy unavailable in this browser. Select the displayed text to copy it." : "Copied displayed evidence, using the current redaction setting."}</p>}
      </section>}
      {pairId && <section className="replay-pair" aria-label="Paired tool evidence"><div className="replay-content-heading"><h4><Link2 size={14} />Paired {selected.tool?.phase === "call" ? "result" : "call"}</h4><span>{duration(selected.tool?.durationMs ?? paired?.tool?.durationMs)}</span></div>
        {paired && <><div className="replay-pair-heading"><Wrench size={14} /><strong>{show(paired.label)}</strong><time>{stamp(paired.at)}</time></div><pre>{show(paired.preview)}</pre><p className="replay-pair-caption">Event {paired.sequence + 1} · matched by recorded tool identity · indexed preview</p></>}
        <button className="replay-button" onClick={() => onPair(pairId)}>Inspect paired {selected.tool?.phase === "call" ? "result" : "call"}</button>
      </section>}
      {selected.tool && !pairId && <p className="replay-footnote">No paired {selected.tool.phase === "call" ? "result" : "call"} in indexed evidence. {detail ? "" : "Checking recorded identity…"}</p>}
      <details className="replay-provenance"><summary>Provenance &amp; source</summary><dl className="replay-evidence-facts">
        <div><dt>Timestamp</dt><dd>{selected.at == null ? "Not recorded" : fmtStableDateTime(selected.at)}</dd></div>
        <div><dt>Source record</dt><dd>{selected.record?.rowId != null ? `Row ${selected.record.rowId}` : selected.record?.index ?? "Unknown"} · part {(selected.record?.expansion ?? 0) + 1}</dd></div>
        {selected.tool && <><div><dt>Tool identity</dt><dd>{show(selected.tool.callId || "Not recorded")}</dd></div><div><dt>Duration</dt><dd>{duration(selected.tool.durationMs ?? paired?.tool?.durationMs)}</dd></div><div><dt>Status evidence</dt><dd>{selected.tool.phase === "call" ? "Recorded call" : `${status}${selected.tool.status ? ` · ${selected.tool.status}` : ""}`}</dd></div></>}
        <div><dt>Projection</dt><dd>Derived from source · {selected.provenance?.parserVersion != null ? `parser ${selected.provenance.parserVersion}` : "parser provenance unavailable"}</dd></div>
      </dl><details className="replay-raw"><summary>{detail?.contentLabel || "Loading source evidence…"}</summary>{detail?.content ? <><pre>{show(detail.content)}</pre>{detail.truncated && <p>Source envelope preview capped at 64 KiB.</p>}</> : <p>Raw contents are unavailable for this indexed event.</p>}</details></details>
      {detail?.rawAvailable ? <Link className="replay-button replay-source-link" href={detail.transcriptHref} onClick={onTranscript}><FileText size={14} />Open transcript evidence</Link> : <p className="replay-footnote">{detail ? "Exact transcript evidence is unavailable for this indexed event." : "Locating transcript evidence…"}</p>}
      <p className="replay-footnote">Captured inputs, results, and diffs are recorded evidence. File references do not preserve historical contents.</p>
    </div> : <p className="replay-empty">Select an event to inspect its source, timing, and tool evidence.</p>}
  </aside>;
}
