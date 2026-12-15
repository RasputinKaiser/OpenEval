import fs from "node:fs";
import {createHash} from "node:crypto";
import {setTimeout as pause} from "node:timers/promises";
import {readTranscriptWindow,type TranscriptCursorState} from "../live";
import {TRANSCRIPT_PARSER_VERSION} from "../live-cache";
import {persistCheckpoint,restoreCheckpoint} from "../live/checkpoint-store";
import {loadReplay} from "../replay/store";
import {resourceBudget} from "../resource-budget";
import {transcriptDescriptorHash} from "./transcript-cursor";
import type {ResolvedCollectionSession} from "./resolver";

type Anchor={offset:number;state:TranscriptCursorState};
type Index={revision:string;anchors:Anchor[];count:number;complete:boolean};
export function sparseRevision(source:ResolvedCollectionSession) {
  const s=fs.statSync(source.file,{bigint:true});
  return createHash("sha256").update(JSON.stringify([source.sourceId,source.sessionId,source.file,
    TRANSCRIPT_PARSER_VERSION,transcriptDescriptorHash(source.sourceId,source.spec),
    [s.dev,s.ino,s.size,s.ctimeNs,s.mtimeNs].join("/")])).digest("hex");
}

// Store parser continuations only. No event body is retained. The key is
// stable across edits, but each continuation belongs to one exact revision.
export async function sparseSeek(source:ResolvedCollectionSession,turn:number,expected?:string) {
  if (!Number.isSafeInteger(turn) || turn<1 || turn>10000000 || !source.file.endsWith(".jsonl")) return null;
  const revision=sparseRevision(source);
  if (expected!==undefined && expected!==revision) return null;
  const key=JSON.stringify(["sparse-1",source.sourceId,source.sessionId]);
  const saved=restoreCheckpoint(key,"view") as Index|undefined;
  const index:Index=saved?.revision===revision ? saved : {revision,anchors:[],count:0,complete:false};
  const target=turn-1;
  if (index.complete && target>=index.count) return null;
  let anchor:Anchor|undefined;
  for (const point of index.anchors) if (point.state.semanticTurns<=target && (!anchor || point.state.semanticTurns>anchor.state.semanticTurns)) anchor=point;

  // A validated Replay frontier can seed a jump past the indexed events.
  const row=loadReplay(source.sourceId,source.sessionId);
  if (row?.state && !row.changed && row.file===source.file && row.count<=target &&
      row.count>(anchor?.state.semanticTurns ?? 0) && row.count===row.state.semanticTurns &&
      row.parserVersion===TRANSCRIPT_PARSER_VERSION && row.descriptor===transcriptDescriptorHash(source.sourceId,source.spec)) {
    const stat=fs.statSync(source.file);
    if (row.identity===[stat.dev,stat.ino].join(":") && row.signature===[stat.size,stat.mtimeMs,stat.ctimeMs,""].join(":")) {
      anchor={state:row.state,offset:row.offset};
      index.anchors.push(anchor);
    }
  }
  const budget=resourceBudget();
  const initial=anchor?.state.semanticTurns ?? 0;
  const started=performance.now();
  let dirty=false;
  function commit(required=false) {
    if (sparseRevision(source)!==revision) return false;
    if (dirty && !budget.lowDisk) {
      index.anchors=index.anchors.slice(-2048);
      const stored=persistCheckpoint(key,index,"view");
      if (required && !stored) return false;
    }
    return true;
  }
  for (let windows=1; ;windows++) {
    const window=readTranscriptWindow(source.file,source.spec.format,{sessionId:source.sessionId,fields:source.spec.fields,
      state:anchor?.state,byteOffset:anchor?.offset,completeOnly:true});
    if (window.error || !window.nextState) return null;
    const count=window.nextState.semanticTurns;
    if (count>index.count || (window.done && !index.complete)) {
      dirty=true;
      index.count=count;
      index.complete=window.done;
      if (!window.done) index.anchors.push({offset:window.nextByteOffset,state:window.nextState});
    }
    if (target<count) {
      if (!commit()) return null;
      return {turns:window.turns,start:window.offset,target,count:index.count,complete:index.complete,
        generation:revision,resolved:source,initial,windows};
    }
    if (window.done || count<=window.offset) {commit();return null;}
    anchor={offset:window.nextByteOffset,state:window.nextState};
    if (windows%budget.seekBatch===0) {
      if (windows>=96 || performance.now()-started>2500) {
        if (budget.lowDisk || !commit(true)) return null;
        return {pending:true as const,count,revision};
      }
      await pause(budget.yieldMs);
    }
  }
}

// Ordinary forward reads build the same seek table as explicit jumps.
// Skip EOF because the last record may still be in progress.
export function rememberTranscriptWindow(source:ResolvedCollectionSession,window:ReturnType<typeof readTranscriptWindow>,before:string) {
  if (window.done || window.error || !window.nextState || !source.file.endsWith(".jsonl")) return;
  try {
    if (sparseRevision(source)!==before) return;
    const key=JSON.stringify(["sparse-1",source.sourceId,source.sessionId]);
    const saved=restoreCheckpoint(key,"view") as Index|undefined;
    const index:Index=saved?.revision===before ? saved : {revision:before,anchors:[],count:0,complete:false};
    const state=window.nextState;
    if (index.anchors.some(a=>a.state.semanticTurns===state.semanticTurns)) return;
    index.count=Math.max(index.count,state.semanticTurns);
    index.anchors.push({offset:window.nextByteOffset,state});
    index.anchors=index.anchors.slice(-2048);
    persistCheckpoint(key,index,"view");
  } catch { /* Optional acceleration must never interrupt reading. */ }
}
