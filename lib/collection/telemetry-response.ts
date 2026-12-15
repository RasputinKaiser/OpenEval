import { homeProject } from "../home-project";
import {directoryStats} from "../live/directory-index";
import {journalSnapshot,journalStats} from "./telemetry-journal";
import {persistCheckpoint,restoreCheckpoint} from "../live/checkpoint-store";
import {resourceBudget} from "../resource-budget";
import {configureTelemetryPartitions,partitionStats} from "./session-telemetry";
import { SourceMonitor,monitorRoots } from "./source-monitor";
import { enablePersistentCheckpoints } from "../live/append-checkpoint";
import { checkpointStats } from "../live/checkpoint-store";
let monitor: SourceMonitor | undefined;
let publish = () => {};
let scans=0, reads=0, scanMs=0, generated=0;
export function startMonitoring(post:(value:unknown)=>void) {
  enablePersistentCheckpoints();
  configureTelemetryPartitions({read:key=>restoreCheckpoint(key,"view"),
    write:(key,parts)=>{if (!resourceBudget().memory) persistCheckpoint(key,parts,"view");}});
  monitor = new SourceMonitor(()=>publish());
  publish = ()=>post({scans,reads,scanMs,generated,heap:process.memoryUsage().heapUsed,
    sampled:monitor?.sampled,metadataChanges:monitor?.metadataChanges,roots:monitor?.roots,failures:monitor?.failures,batches:monitor?.batches,dirty:monitor?.dirty,...checkpointStats,...journalStats,...directoryStats,...partitionStats,budget:resourceBudget()});
}
import { saveReport } from "./saved-telemetry";
import { SnapshotService, type CollectionSnapshotValue } from "./snapshot-service";
import { scanAllSourcesSnapshot } from "./aggregate";

// Telemetry projects rows itself. Avoid building a second dashboard rollup
// and retaining the Collection page's entire display list in this worker.
const telemetrySnapshots = new SnapshotService<CollectionSnapshotValue>({
  maxAgeMs: 180_000,
  load() {
    const start = performance.now();
    if (monitor) { monitor.reconcile(monitorRoots()); monitor.dirty=false; }
    scans++;
    let journal;
    if (monitor) {
      try { journal=journalSnapshot(); } catch { /* File rotation or unavailable journal. Reconcile from source. */ }
    }
    journalStats.fallback=!journal;
    const value = journal ?? scanAllSourcesSnapshot(0, { fresh: true });
    monitor?.trackRecent(value.sessions);
    scanMs = Math.round(performance.now()-start);
    if (!value.aggregate.partial) generated=Math.max(generated+1,Date.now());
    return { value, generatedAtMs: generated, cacheable: !value.aggregate.partial };
  },
});
import { exportTelemetry, sessionTelemetry, telemetryQuery, type TelemetryQuery } from "./session-telemetry";

import {TelemetryPages} from "./telemetry-pages";
const pages=new TelemetryPages();
let lastSaved = 0;
export async function telemetryResponse({ query, refresh, download, generation }: {
  generation?:number;
  query: TelemetryQuery; refresh: boolean; download: boolean;
}) {
  reads++;
  const reconcile = (!monitor?.roots || monitor.failures) && Date.now()-generated>=30000;
  const pinned=!refresh && generation!==undefined?pages.find(generation):undefined;
  if(!refresh && generation!==undefined && !pinned)return {expired:true as const};
  const snapshot = pinned ?? await telemetrySnapshots.get({ forceRefresh: refresh || reconcile || monitor?.dirty, waitForRefresh: true });
  publish();
  if (snapshot.value.aggregate.partial) return { incomplete: true as const };
  if(!pinned)pages.remember(snapshot);
  const { report, matches } = sessionTelemetry(snapshot, query, snapshot.generatedAtMs);
  if (!download) {
    if(pinned)return {report};
    if(!query.history && !query.focusSession)saveReport(query, report);
    // Prime both landing views even when the first visit used a filter.
    if (!report.stale && !report.partial && lastSaved !== snapshot.generatedAtMs) {
      for (const days of ["30","all"]) {
        const defaults = telemetryQuery.parse({days});
        if (JSON.stringify(defaults) !== JSON.stringify(query))
          saveReport(defaults, sessionTelemetry(snapshot, defaults).report);
      }
      lastSaved = snapshot.generatedAtMs;
    }
    publish();
    return { report };
  }
  const encoder = new TextEncoder();
  let position = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (position >= matches.length) return controller.close();
      const batch = matches.slice(position, position + 100);
      controller.enqueue(encoder.encode(batch.map(session => JSON.stringify(exportTelemetry(session)) + "\n").join("")));
      position += batch.length;
    },
  });
  return { report, stream };
}

import type {ChartSelection} from "../chart-analysis";
import {buildRollup} from "./rollup";
import {currentSessions} from "./session-telemetry";
import {readAnalysisReport} from "./analysis-cache";
import {filterAnalysisSessions} from "./analysis";
import {filterEvidenceSessionMetadata,buildEvidenceSessionListPage} from "./evidence-session-list";

export type AnalysisRequest={
  kind:"analysis"|"evidence"|"landscape"; legacy:boolean; selection:ChartSelection;
  generation?:number; refresh:boolean; offset:number; limit:number; query:string;
};

// Analysis and evidence pagination use the same compact, generation-pinned rows
// as Telemetry. No transcript bodies or full session lists cross the port.
import {snapshotInventory} from "./snapshot-inventory";
import {redactDisplay} from "../redaction";

// Keep projections only while the underlying generation is retained.
const landscapes=new WeakMap<CollectionSnapshotValue,Map<boolean,ReturnType<typeof landscapePage>>>();
function landscapePage(value:CollectionSnapshotValue,rows:CollectionSnapshotValue["sessions"],generation:number,legacy:boolean){
    const {weekly,byProject,...annual}=buildRollup(rows,{now:generation});
    const inventory=snapshotInventory(rows,value.aggregate.sources,legacy);
    const projects=byProject.map(r=>({...r,project:redactDisplay(homeProject(r.project),{secrets:true})}));
    return {page:{weekly,annual:{...annual,byProject:projects},inventory,generation,population:rows.length,
      partial:Boolean(value.aggregate.inventoryPartial||value.aggregate.coveragePartial)}};
}

export async function analysisResponse(input:AnalysisRequest){
  const {generation,selection,query,offset,limit}=input;
  const pinned=generation===undefined?undefined:pages.find(generation);
  if(generation!==undefined&&!pinned)return {expired:true as const};
  const snapshot=pinned??await telemetrySnapshots.get({
    forceRefresh:input.refresh||monitor?.dirty,waitForRefresh:true
  });
  if(snapshot.value.aggregate.partial)return {incomplete:true as const};
  if(!pinned)pages.remember(snapshot);
  publish();
  const all=snapshot.value.sessions;
  const rows=input.legacy?all:currentSessions(all);
  if(input.kind==="landscape"){
    if(!pages.pin(snapshot))return {incomplete:true as const};
    let byScope=landscapes.get(snapshot.value);
    if(!byScope){
      byScope=new Map();
      landscapes.set(snapshot.value,byScope);
    }
    let result=byScope.get(input.legacy);
    if(!result||result.page.generation!==snapshot.generatedAtMs){
      result=landscapePage(snapshot.value,rows,snapshot.generatedAtMs,input.legacy);
      byScope.set(input.legacy,result);
    }
    return result;
  }
  if(input.kind==="evidence"){
    const matched=filterEvidenceSessionMetadata(filterAnalysisSessions(rows,selection),query);
    return {page:buildEvidenceSessionListPage(matched,{generation:snapshot.generatedAtMs,query},{offset,limit})};
  }
  return {page:readAnalysisReport(rows,selection,{
    generatedAtMs:snapshot.generatedAtMs,stale:snapshot.stale,refreshing:snapshot.refreshing,
    partial:Boolean(snapshot.partial||snapshot.value.aggregate.inventoryPartial||snapshot.value.aggregate.coveragePartial),
    refreshError:snapshot.refreshError
  },{offset,limit})};
}
