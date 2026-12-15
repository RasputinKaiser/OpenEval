import {fileJournal,journalKey} from "./file-journal";
import {withDirectoryIndex} from "../live/directory-index";
import {archiveRevision,revision,type Stamp} from "./source-revision";
import os from "node:os";
import path from "node:path";
import {telemetryRevisions} from "../live-cache";
import {persistCheckpoint,restoreCheckpoint} from "../live/checkpoint-store";
import {collectSourceSessions,scanSourceSessions,type LiveSession} from "../live";
import {specToSource} from "../live/sources";
import {openRouterSnapshotFetchedAt} from "../pricing-catalog";
import {pricingProvenanceDate} from "../pricing";
import {resourceBudget} from "../resource-budget";
import {allCollectionSources,defToSpec} from "./sources";
import {discoverKnownSources} from "./discover";
import type {CollectedSession,AllSourcesResult} from "./aggregate";

type Journal={ledgers?:Map<string,CollectedSession[]>; files:Map<string,Stamp>; archive:string; rows:CollectedSession[]; partial:boolean; patchable:boolean};
const cache=new Map<string,Journal>();
export const journalStats={fileReads:0,fileWrites:0,fileHits:0,reused:0,changed:0,rebuilt:0,restoredSources:0,restamped:0,fallback:false};
// This projection is private to sessionTelemetry. Avoid retaining the trace
// graph, file activity and other Collection-only evidence in the worker.
function compact(s:LiveSession,sourceId:string,sourceLabel:string):CollectedSession {
  const {sessionId,project,path,startedAt,lastEventAt,displayTitle,lastPromptPreview,archived,isSubagent,parentSessionId,forkedFrom,archiveOf,identityAmbiguous,
    model,modelUsage,metricSources,inputTokens,outputTokens,cacheReadTokens,cacheCreateTokens,costUsd,
    durationMs,toolSummaries,toolDurations,toolCalls,toolErrors}=s;
  return {sessionId,project,path,startedAt,lastEventAt,displayTitle,lastPromptPreview,archived,isSubagent,parentSessionId,forkedFrom,archiveOf,identityAmbiguous,
    model,modelUsage,metricSources,inputTokens,outputTokens,cacheReadTokens,cacheCreateTokens,costUsd,
    durationMs,toolSummaries,toolDurations,toolCalls,toolErrors,sourceId,sourceLabel} as CollectedSession;
}

export function journalSnapshot() {
  journalStats.fileReads=journalStats.fileWrites=journalStats.fileHits=journalStats.restamped=0;
  journalStats.fallback=false;
  const revisions=telemetryRevisions();
  if (!revisions) return null;
  const defs=allCollectionSources();
  const inventory=withDirectoryIndex(JSON.stringify(defs),()=>discoverKnownSources(defs));
  const sessions:CollectedSession[]=[];
  const budget=resourceBudget();
  journalStats.changed=journalStats.reused=journalStats.rebuilt=journalStats.restoredSources=0;
  let coveragePartial=false;
  const active=new Set<string>();
  for (const def of defs.filter(d=>d.parseable)) {
    const collected=inventory.find(d=>d.id===def.id)?.collected;
    if (!collected) return null;
    const spec=defToSpec(def);
    const ledger=spec.format.endsWith("-sqlite");
    const roots=specToSource(spec).roots.map(root=>path.resolve(root)+path.sep);
    // v3 uses the shared identity layout. Comparing v2 stamps directly
    // would misclassify every equal-size file as an in-place rewrite.
    const key=JSON.stringify(["journal-v3",os.homedir(),spec,roots,pricingProvenanceDate(),openRouterSnapshotFetchedAt(),revisions.epoch]);
    active.add(key);
    let prior=cache.get(key);
    if (!prior) {
      prior=restoreCheckpoint(key,"view") as Journal|undefined;
      if (prior) journalStats.restoredSources++;
    }
    const files=new Map<string,Stamp>();
    const force=new Set<string>();
    const changed=collected.files.filter(f=>{
      const current=revision(f.file,ledger);
      // Never bind data parsed under a stale discovery tuple to a newer
      // revision if a writer grew the file between the two stat calls.
      if (!ledger && (f.size!==current.size || Math.abs(f.mtime-current.mtime)>0.001)) {
        // Discovery owns this array. Carry the newer tuple through both
        // the parser and journal instead of dropping the entire fast path.
        f.size=current.size;
        f.mtime=current.mtime;
        journalStats.restamped++;
      }
      files.set(f.file,current);
      const old=prior?.files.get(f.file);
      if (old?.identity===current.identity && old.size===current.size) return false;
      if (old && old.size===current.size && old.mtime===current.mtime) force.add(f.file);
      return true;
    });
    const digest=ledger ? "" : archiveRevision(revisions,roots,files);
    const clean=prior && prior.archive===digest && !collected.scanWarnings.length &&
      [...prior.files.keys()].every(file=>files.has(file));
    let next=clean && !changed.length ? prior : undefined;
    journalStats.changed+=changed.length;
    if (!next && ledger && !collected.scanWarnings.length) {
      // Profile databases can repeat session IDs after a migration. Keep
      // each ledger's rows so a deleted winner can reveal another copy.
      const ledgers=new Map<string,CollectedSession[]>();
      const winners=new Map<string,CollectedSession>();
      const dirty=new Set(changed.map(f=>f.file));
      let partial=false;
      for (const entry of [...collected.files].sort((a,b)=>b.mtime-a.mtime || a.file.localeCompare(b.file))) {
        let rows=!dirty.has(entry.file) ? prior?.ledgers?.get(entry.file) : undefined;
        if (!rows) {
          if(spec.format==="opencode-sqlite"){
            rows=[];
            const result=scanSourceSessions(spec,100001,{preCollected:{files:[entry],scanWarnings:[]},
              onSessions:sessions=>{rows=sessions.map(s=>compact(s,def.id,def.label));}});
            if(result.scanCoverage?.partial || result.scanCoverage?.truncated)partial=true;
          }else rows=collectSourceSessions(spec,100001,{preCollected:{files:[entry],scanWarnings:[]}}).map(s=>compact(s,def.id,def.label));
          if (rows.length>100000 || revision(entry.file,true).identity!==files.get(entry.file)?.identity) partial=true;
        }
        ledgers.set(entry.file,rows);
        for (const row of rows) {
          const old=winners.get(row.sessionId);
          if (!old || old.lastEventAt<row.lastEventAt) winners.set(row.sessionId,row);
        }
      }
      const rows=[...winners.values()].sort((a,b)=>b.startedAt-a.startedAt || a.sessionId.localeCompare(b.sessionId));
      next={archive:digest,files,rows:rows.slice(0,100000),partial:partial || rows.length>100000,patchable:false,ledgers};
    }
    if (!next && prior && clean && prior.patchable && !ledger && changed.length) {
      const replacements=collectSourceSessions(spec,100000,{preCollected:{files:changed,scanWarnings:[]},reparseFiles:force});
      const byPath=new Map(replacements.map(s=>[s.path,s]));
      if (changed.every(f=>byPath.has(f.file)) && replacements.length===changed.length) {
        const rows=prior.rows.map(s=>{
          const replacement=s.path && byPath.get(s.path);
          if (!replacement || replacement.sessionId!==s.sessionId) return s;
          byPath.delete(s.path);
          return compact(replacement,def.id,def.label);
        });
        // A genuinely new ID can join without rehydrating archived rows.
        // Identity changes or duplicate IDs require the canonical merge.
        const ids=new Set(rows.map(row=>row.sessionId));
        for (const [file,replacement] of byPath) {
          if (!file || prior.files.has(file) || ids.has(replacement.sessionId)) break;
          rows.push(compact(replacement,def.id,def.label));
          ids.add(replacement.sessionId);
          byPath.delete(file);
        }
        if (!byPath.size && rows.length<=100000) next={...prior,files,rows};
      }
    }
    if (!next) {
      journalStats.rebuilt++;
      let rows:CollectedSession[]=[];
      let ambiguous=false;
      const journal=!ledger && files.size && !collected.scanWarnings.length
        ? fileJournal(journalKey(spec,roots,revisions.epoch),new Map([...files].map(([file,s])=>[file,s.identity])),journalStats)
        : undefined;
      const result=scanSourceSessions(spec,100000,{preCollected:collected,includeArchived:true,sessionRetention:0,reparseFiles:force,fileLookup:journal?.resolve,
        onSessions:all=>{
          ambiguous=all.some(s=>s.identityAmbiguous);
          rows=all.map(s=>compact(s,def.id,def.label));
        }});
      journal?.flush();
      const partial=!!(result.scanCoverage?.partial || result.scanCoverage?.truncated);
      next={archive:digest,files,rows,partial,patchable:!partial && !ambiguous && (result.scanCoverage?.droppedFiles ?? 0) === (result.scanCoverage?.judgeFiles ?? 0)};
    } else journalStats.reused+=files.size-changed.length;
    if (next!==prior && !next.partial && (!budget.memory || !prior || files.size!==prior.files.size) && !budget.lowDisk) persistCheckpoint(key,next,"view");
    if (!next.partial) cache.set(key,next); else cache.delete(key);
    coveragePartial ||= next.partial;
    for (const row of next.rows) sessions.push(row);
  }
  for (const key of cache.keys()) if (!active.has(key)) cache.delete(key);
  const sources=inventory.map(d=>({id:d.id,status:d.status,filesFound:d.sessionCount}));
  return {sessions,aggregate:{sources,coveragePartial,inventoryPartial:inventory.some(d=>d.scanTruncated)} as AllSourcesResult};
}
