import {retainedTurn} from "@/lib/atlas/retained-turn";
import TranscriptReturn from "@/components/TranscriptReturn";
import {seekHermes} from "@/lib/mining/hermes";
import TranscriptCaseDraft from "@/components/TranscriptCaseDraft";
import {redactDisplay} from "@/lib/redaction";
import { sparseSeek, sparseRevision } from "@/lib/collection/sparse-transcript";
import { seekTranscript } from "@/lib/replay/service";
import path from "node:path";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Database, Archive, Play, GitBranch, AlertTriangle } from "lucide-react";
import { readTranscriptWindow } from "@/lib/live";
import { resolveCollectionSession, resolveLegacyCollectionFile } from "@/lib/collection/resolver";
import { encodeTranscriptCursor, transcriptDescriptorHash } from "@/lib/collection/transcript-cursor";
import SavedExcerpts from "./SavedExcerpts";
import { TRANSCRIPT_PARSER_VERSION } from "@/lib/live-cache";
import { openIndexedResult } from "@/lib/collection/search";
import { fmtBytes, fmtNumFull, fmtNum, fmtRel } from "@/lib/format";
import PageHeader from "@/components/PageHeader";
import TranscriptInvestigation from "@/components/TranscriptInvestigation";
import { TranscriptTools } from "@/components/TranscriptSearch";
import { SessionBrief } from "@/components/SessionBrief";
import TranscriptClient from "@/components/TranscriptClient";

export const dynamic = "force-dynamic";

const RENDER_CAP = 240;

export default async function SessionViewerPage({ searchParams }: { searchParams?: Promise<{ sourceId?: string; sessionId?: string; hermesRevision?:string; seek?:string; revision?:string; turn?: string; generation?: string; record?:string; expansion?:string; row?:string; pathHint?: string; file?: string; find?: string; excerpt?: string }> }) {
  const params = await searchParams;
  const sourceId = typeof params?.sourceId === "string" ? params.sourceId : "";
  const requestedId = typeof params?.sessionId === "string" ? params.sessionId : "";
  const find = typeof params?.find === "string" ? params.find.trim().slice(0, 512) : "";
  const hit = params?.excerpt ? openIndexedResult(sourceId, params.excerpt, find, requestedId) : undefined;
  const sessionId = hit?.resolved?.sessionId ?? requestedId;
  const back = <TranscriptReturn resolvedSessionId={hit?.resolved?.sessionId}/>;
  if (params?.excerpt && !hit?.resolved) {
    return <div className="session-workspace retained-turn p-4 md:p-6 max-w-3xl mx-auto">
      {back}
      {hit?.entry ? <SavedExcerpts entry={hit.entry} find={find}/> :
        <p role="status">This result has changed or is no longer available. Search Collection again for current matches.</p>}
    </div>;
  }

  const legacyFile = params?.file ?? params?.pathHint;
  if ((!sourceId || !sessionId) && legacyFile) {
    const resolvedLegacy = resolveLegacyCollectionFile(legacyFile, sourceId);
    if (resolvedLegacy && "file" in resolvedLegacy) {
      const target = new URLSearchParams({ sourceId: resolvedLegacy.sourceId, sessionId: resolvedLegacy.sessionId });
      if (find) {
        target.set("inspect", "all");
        target.set("find", find);
      }
      redirect("/collection/session?" + target);
    }
  }

  const replay = !params?.hermesRevision && sourceId && sessionId && params && (params.turn || params.record) ? seekTranscript(sourceId,sessionId,params) : null;
  const base = "/collection/session?" + new URLSearchParams({sourceId,sessionId});
  if (!params?.hermesRevision && !replay && (params?.generation !== undefined || params?.turn !== undefined)) return <main className="p-6">{back}
    <p role="alert">This indexed turn is unavailable or the transcript changed. Reopen Replay to check its current index.</p>
    <Link className="text-accent-soft" href={base}>Read from the start</Link></main>;
  const resolved = replay?.resolved ?? hit?.resolved ?? (sourceId && sessionId ? resolveCollectionSession({ sourceId, sessionId, textOnly: true }) : null);

  if (!resolved) {
    return (
      <div className="session-workspace p-4 md:p-6 max-w-5xl mx-auto">
        {back}
        <div className="card p-4 text-sm text-err flex items-center gap-2">
          <AlertTriangle className="size-4 shrink-0" />
          {legacyFile ? "That transcript reference is not present in the current source inventory." : "A source-qualified session reference is required."}
        </div>
      </div>
    );
  }

  if (!("file" in resolved)) {
    return (
      <div className="session-workspace p-4 md:p-6 max-w-5xl mx-auto">
        {back}
        <PageHeader icon={Archive} title={resolved.sessionId} subtitle={`${resolved.source.label} · archived summary`} />
        <div className="card p-4 text-sm text-fg-muted flex items-center gap-2">
          <Archive className="size-4 shrink-0 text-fg-dim" />
          This session&apos;s raw file has been pruned. Its parsed summary remains in Collection, but raw transcript evidence is unavailable.
        </div>
      </div>
    );
  }

  const sparse = !replay && params?.seek !== undefined ? await sparseSeek(resolved,Number(params.seek),params.revision) : null;
  if (sparse && "pending" in sparse) return <main className="p-6">{back}
    <p>Indexed through turn {fmtNumFull(sparse.count)}. The next step continues from this position.</p>
    <Link prefetch={false} className="text-accent-soft" href={base+"&seek="+Number(params?.seek)+"&revision="+sparse.revision+"&after="+sparse.count}>Continue to turn {fmtNumFull(Number(params?.seek))}</Link></main>;
  if (!replay && params?.seek!==undefined && !sparse){
    const saved=retainedTurn(sourceId,sessionId,params.revision,Number(params.seek))
    const changed=!!params.revision&&params.revision!==sparseRevision(resolved)
    return <div className="session-workspace retained-turn p-4 md:p-6 max-w-3xl mx-auto">{back}
      <h1>{saved?"Saved transcript excerpt":"Turn unavailable"}</h1>
      <p role="status">{changed?"The source has changed since this link was indexed.":"The requested window could not be opened."} {saved?"This excerpt belongs to the linked revision. The current file may have different content at this position.":"Check the revision and turn number or reopen the session."}</p>
      {saved&&<article><strong>{resolved.source.label} · {saved.role} · Turn {fmtNumFull(saved.turn)}</strong><p>{saved.text}</p><small>Retained preview · up to 700 characters</small></article>}
      <Link href={base} className="reader-start">Read current session from start</Link>
      <Link href={base+"&inspect=all"} className="text-accent-soft">Search current session</Link>
    </div>
  }
  const hermes=params?.hermesRevision && resolved.spec.format.endsWith("-sqlite") ?
    seekHermes(resolved.file,sessionId,params.hermesRevision,Number(params.turn),resolved.spec.format==="opencode-sqlite") : null;
  if (params?.hermesRevision && !hermes) return <main className="p-6">{back}
    <p role="alert">The ledger changed or the selected evidence is unavailable. Update the mining index and retry.</p>
    <Link className="text-accent-soft" href={base}>Read from the start</Link></main>;
  const indexed = hermes ?? replay ?? sparse;
  const jsonl=resolved.file.endsWith(".jsonl");
  const navigation = hermes ? base+"&hermesRevision="+encodeURIComponent(hermes.generation)+"&turn=" : sparse ? base+"&revision="+sparse.generation+"&seek=" : base+"&generation="+replay?.generation+"&turn=";
  const goToTurn = <form className="reader-jump" key={indexed?.target ?? "initial"}>
    <input type="hidden" name="sourceId" value={sourceId}/><input type="hidden" name="sessionId" value={sessionId}/>
    <input type="hidden" name={hermes ? "hermesRevision" : jsonl ? "revision" : "generation"} value={hermes?.generation ?? (jsonl ? sparseRevision(resolved) : replay?.generation)}/>
    <label>Turn <input className="bg-bg border border-bd rounded p-2 w-28" name={jsonl ? "seek" : "turn"} type="number" required min={1}
      max={jsonl && !indexed?.complete ? 10000000 : indexed?.count} defaultValue={(indexed?.target ?? 0)+1}/></label>
    <button className="min-h-11 px-3 text-accent-soft">Jump</button>
    {jsonl && !indexed?.complete && <span className="text-fg-muted">The first jump saves turn positions for faster navigation.</span>}
  </form>;
  const window = indexed ? { turns:indexed.turns, done:true, nextState:undefined, normalization:undefined } : readTranscriptWindow(resolved.file, resolved.spec.format, { sessionId: resolved.sessionId, fields: resolved.spec.fields });
  if (!indexed && !window.turns.length && hit?.entry) {
    return <div className="session-workspace retained-turn p-4 md:p-6 max-w-3xl mx-auto">
      {back}<SavedExcerpts entry={hit.entry} find={find}/>
    </div>;
  }
  const shown = window.turns.slice(0, RENDER_CAP);
  const totalCounts = {
    all: shown.length,
    chat: shown.filter((turn) => turn.role === "user" || turn.role === "assistant").length,
    tools: shown.filter((turn) => turn.role === "tool" || turn.severity === "error").length,
    errors: shown.filter((turn) => turn.severity === "error").length,
  };
  const errorCount = shown.filter((turn) => turn.severity === "error").length;
  const warnCount = shown.filter((turn) => turn.severity === "warning").length;
  const initialCursor = window.done || !window.nextState ? null : encodeTranscriptCursor({
    v: 1,
    sourceId: resolved.sourceId,
    sessionId: resolved.sessionId,
    file: resolved.file,
    project: resolved.project,
    format: resolved.spec.format,
    parserVersion: TRANSCRIPT_PARSER_VERSION,
    descriptorHash: transcriptDescriptorHash(resolved.sourceId, resolved.spec),
    revision: window.revision,
    byteOffset: window.nextByteOffset,
    state: window.nextState,
  });

  return (
    <div className="session-workspace p-4 md:p-6 max-w-5xl mx-auto">
      {back}
      <PageHeader
        icon={Database}
        title={<span className="[overflow-wrap:anywhere]">{resolved.source.label} transcript</span>}
        subtitle={<span className="text-sm [overflow-wrap:anywhere]">{path.basename(resolved.file)}{path.parse(resolved.file).name !== resolved.sessionId && <> · session <span title={resolved.sessionId}>{resolved.sessionId}</span></>} · {fmtBytes(resolved.size)} {resolved.spec.format.endsWith("sqlite")?"shared database":"source file"} · modified {fmtRel(resolved.mtimeMs)}{!window.done && (errorCount > 0 || warnCount > 0) && " · initial window"}{errorCount > 0 && <span className="text-err"> · {errorCount} {errorCount === 1 ? "error" : "errors"}</span>}{warnCount > 0 && <span className="text-warn"> · {warnCount} {warnCount === 1 ? "warning" : "warnings"}</span>}</span>}
      />

      <a href="#conversation" className="sr-only focus:not-sr-only">Go to conversation</a>
      <TranscriptTools key={base}>
      <TranscriptInvestigation sourceId={resolved.sourceId} sessionId={resolved.sessionId}
        brief={<SessionBrief sourceId={resolved.sourceId} sessionId={resolved.sessionId} />}
        jump={(jsonl || indexed) ? goToTurn : undefined}>
        <Link prefetch={false} href={`/collection/replay?sourceId=${encodeURIComponent(sourceId)}&sessionId=${encodeURIComponent(sessionId)}`}>
          <Play size={15} aria-hidden/> Replay
        </Link>
        <Link prefetch={false} href={"/collection?view=library&history=project&"+new URLSearchParams({focusSource:resolved.sourceId,focusSession:resolved.sessionId,...(resolved.sourceId==="ncode"?{legacy:"1"}:{})})}>
          <GitBranch size={15} aria-hidden/> Conversation tree
        </Link>
        {(hermes || sparse) && indexed && <Link prefetch={false} href={"/studio#compare?"+new URLSearchParams({a:navigation+(indexed.target+1)})}>Compare in studio</Link>}
      </TranscriptInvestigation>
      {indexed ? <nav aria-label="Indexed transcript" className="card p-4 mb-4 text-sm flex flex-wrap items-center gap-4">
        <span className="tabular-nums">Indexed turns {fmtNumFull(indexed.start+1)}–{fmtNumFull(indexed.start+shown.length)} of {fmtNumFull(indexed.count)} · {indexed.complete ? "complete index" : "partial index"}</span>
        <span className="text-fg-muted">Search and counts cover this window.</span>
        <Link className="text-accent-soft" href={base}>Read from start</Link>
        {indexed.start>0 && <Link className="text-accent-soft" prefetch={false} href={navigation+indexed.start}>Previous window</Link>}
        {(indexed.start+shown.length<indexed.count || (sparse && !sparse.complete)) && <Link className="text-accent-soft" prefetch={false} href={navigation+(indexed.start+shown.length+1)}>Next window</Link>}
      </nav> : null}
      <div id="conversation" tabIndex={-1}/>
      <TranscriptClient key={indexed?.target ?? "start"} indexedTarget={indexed ? indexed.target-indexed.start : undefined}
        deepOffset={indexed?.start??0} deepRevision={hermes?.generation??(jsonl?sparseRevision(resolved):undefined)}
        turns={shown}
        sourceId={resolved.sourceId}
        sessionId={resolved.sessionId}
        initialCursor={initialCursor}
        hasMore={initialCursor != null}
        totalTurns={shown.length}
        totalCounts={totalCounts}
        normalization={window.normalization}
      />
      </TranscriptTools>
      <TranscriptCaseDraft key={base+String(indexed?.start)} prompts={shown.filter(t=>t.role==="user" && t.preview).map(t=>redactDisplay(t.preview,{secrets:true}))}/>
      <p className="text-[11px] text-fg-dim mt-3">Transcript windows are capped at {fmtNum(RENDER_CAP)} semantic turns and are bound to the discovered source revision.</p>
    </div>
  );
}
