import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { ROOT } from "../config";
import { PARSER_VERSION } from "../live-cache";
import { allCollectionSources, defToSpec, type CollectionSourceDef } from "../collection/sources";
import { sparseRevision } from "../collection/sparse-transcript";
import {openCodeRecords} from "../live/opencode";
import {createHash} from "node:crypto";
import {TRANSCRIPT_PARSER_VERSION} from "../live-cache";
import { collectSourceFiles } from "../live/scan";

type Track = {
  id:number;
  source:string; session:string; revision:string; scanned:number;
  results:number; failures:number; recorded:number; repeats:number; calls:number;
  promptBytes:number; timed:number; ms:number; prompts:number; compactions:number; turn:number;
};
type Label = { model:string; provenance:string };
type Cache = { file:string; mtime_ms:number; size:number; session:string; model:string; provenance:string; usage:string|null };
type Ledger = {session:string; model:string; models:number; usage:string; modified:number};
const validModel = (v:unknown): v is string => typeof v==="string" && /^[\w.:/+() @-]{1,150}$/.test(v) && !/^(unknown|missing|none|null|synthetic|<synthetic>)$/i.test(v.trim()) && !!v.trim();

function cacheLabels(tracks:Track[], defs:CollectionSourceDef[], file:string, warnings:string[]) {
  const labels = new Map<Track,Label>();
  const bySession = new Map<string,Track[]>();
  for (const track of tracks) {
    if (/^(hermes|opencode):/.test(track.revision)) continue;
    const matches = bySession.get(track.session) ?? [];
    matches.push(track);
    bySession.set(track.session,matches);
  }
  if (!bySession.size) return labels;
  try {
    const cache = new Database(file,{readonly:true,fileMustExist:true});
    try {
      const rows = cache.prepare(`SELECT file,mtime_ms,size,session_json->>'sessionId' session,
        session_json->>'model' model,json_extract(session_json,'$.metricSources.model') provenance,
        session_json->'modelUsage' usage FROM session_cache
        WHERE parser_version=? AND json_valid(session_json) AND session_json->>'sessionId' IN (SELECT value FROM json_each(?))`);
      for (const row of rows.iterate(PARSER_VERSION,JSON.stringify([...bySession.keys()])) as Iterable<Cache>) {
        if (!validModel(row.model) || !["measured","inferred"].includes(row.provenance)) continue;
        const usage = JSON.parse(row.usage || "[]") ?? [];
        if (!Array.isArray(usage) || usage.some(m=>m?.model!==row.model)) continue;
        for (const t of bySession.get(row.session) ?? []) {
          const source = defs.find(d=>d.id===t.source);
          if (!source) continue;
          try {
            const stat = fs.statSync(row.file);
            if (stat.size!==row.size || stat.mtimeMs!==row.mtime_ms) continue;
            const revision = sparseRevision({sourceId:t.source,sessionId:t.session,file:row.file,
              source,spec:defToSpec(source),project:"",size:stat.size,mtimeMs:stat.mtimeMs,session:null,revision:""});
            if (revision===t.revision) labels.set(t,{model:row.model,provenance:row.provenance});
          } catch { /* Unavailable revision. */ }
        }
      }
    } finally { cache.close(); }
  } catch { warnings.push("Live cache unavailable or incomplete."); }
  return labels;
}

function ledgerLabels(def:CollectionSourceDef, tracks:Track[], labels:Map<Track,Label>, warnings:string[]) {
  const bySession = new Map<string,Ledger|null>();
  try {
    const {files,scanWarnings} = collectSourceFiles(defToSpec(def));
    if (scanWarnings.length) throw Error("Incomplete discovery");
    for (const {file} of files) {
      const db = new Database(file,{readonly:true,fileMustExist:true});
      try {
        const rows = db.prepare(`SELECT s.id session,s.model,count(DISTINCT u.model) models,min(u.model) usage
          FROM sessions s LEFT JOIN session_model_usage u ON u.session_id=s.id WHERE s.hidden=0 GROUP BY s.id`).all() as Ledger[];
        const modified = Math.max(fs.statSync(file).mtimeMs,fs.statSync(file+"-wal",{throwIfNoEntry:false})?.mtimeMs ?? 0);
        for (const row of rows) bySession.set(row.session,bySession.has(row.session) ? null : {...row,modified});
      } finally { db.close(); }
    }
  } catch { warnings.push("Hermes metadata unavailable or incomplete."); return; }
  for (const t of tracks) {
    const row = bySession.get(t.session);
    if (!row || row.modified>t.scanned || row.models!==1 || row.usage!==row.model || !validModel(row.model)) continue;
    labels.set(t,{model:row.model,provenance:"ledger"});
  }
}

function utc(value?:string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const time = Date.parse(value+"T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10)===value ? time : undefined;
}

export function fingerprints(db:Database.Database,sources:string[],params:Record<string,string|undefined>,
  cacheFile=path.join(ROOT,"data","live-cache.db")) {
  const from = utc(params.from), to = utc(params.to);
  const source = params.source || "";
  const warnings:string[] = [];
  const invalid = (params.from && from===undefined) || (params.to && to===undefined) ||
    (from!==undefined && to!==undefined && from>to) || (source && !sources.includes(source));
  if (invalid) warnings.push("Check the source and inclusive UTC date range.");
  const args: (string|number)[] = [JSON.stringify(invalid ? [] : source ? [source] : sources)];
  let filter = "t.source IN (SELECT value FROM json_each(?))";
  if (from!==undefined) { filter+=" AND s.at>=?"; args.push(from); }
  if (to!==undefined) { filter+=" AND s.at<?"; args.push(to+86400000); }
  const tracks = db.prepare(`SELECT t.id,t.source,t.session,t.revision,t.scanned,
    sum(s.kind='result') results,sum(s.kind='result' AND s.family IS NOT NULL) failures,
    sum(s.kind='result' AND s.family IS NOT NULL AND s.origin IS 'recorded') recorded,
    sum(s.kind='call') calls,sum(s.kind='call' AND s.repeatOf IS NOT NULL) repeats,
    count(s.duration) timed,coalesce(sum(s.duration),0) ms,
    total(s.bytes) FILTER(WHERE s.kind='user' AND s.prompt IS s.turn) promptBytes,
    sum(s.kind='user' AND s.prompt IS s.turn) prompts,sum(s.kind='compaction') compactions,
    coalesce(min(s.turn) FILTER(WHERE s.family IS NOT NULL),min(s.turn) FILTER(WHERE s.kind='result'),min(s.turn)) turn
    FROM tracks t JOIN signals s ON s.track=t.id WHERE ${filter} GROUP BY t.id ORDER BY failures DESC,results DESC,t.id`).all(...args) as Track[];
  const defs = allCollectionSources().filter(d=>d.parseable);
  const labels = cacheLabels(tracks,defs,cacheFile,warnings);
  for (const def of defs.filter(d=>d.format==="hermes-sqlite")) {
    const subset = tracks.filter(t=>t.source===def.id && t.revision.startsWith("hermes:"));
    if (subset.length) ledgerLabels(def,subset,labels,warnings);
  }
  for(const def of defs.filter(d=>d.format==="opencode-sqlite")){
    const files=collectSourceFiles(defToSpec(def)).files;
    if(files.length!==1)continue;
    for(const t of tracks.filter(t=>t.source===def.id && t.revision.startsWith("opencode:"))){
      try{
        const records=openCodeRecords(files[0].file,t.session);
        const digest=createHash("sha256").update(JSON.stringify([TRANSCRIPT_PARSER_VERSION,t.session]));
        const ids=new Set<string>();
        for(const record of records){
          digest.update("\n").update(record);
          const r=JSON.parse(record);
          if(r.type==="assistant")ids.add(r.message?.model);
        }
        const [model]=ids;
        if(ids.size===1 && validModel(model) && "opencode:"+digest.digest("hex")===t.revision)
          labels.set(t,{model,provenance:"OpenCode revision"});
      }catch{warnings.push("An OpenCode projection is unavailable.");break;}
    }
  }
  const metrics = ["promptBytes","results","failures","recorded","calls","repeats","timed","ms","prompts","compactions"] as const;
  type Month={prompts:number;bytes:number;short:number;followups:number;sample:Track;turn:number};
  const prompts=db.prepare(`SELECT s.track,s.turn,s.at,s.bytes,s.prompt FROM tracks t JOIN signals s ON s.track=t.id
    WHERE ${filter} AND s.kind='user' AND s.prompt IS s.turn ORDER BY s.track,s.turn`);
  const labelled=new Map([...labels.keys()].map(t=>[t.id,t]));
  const months=new Map<string,Record<string,Month>>();
  let prior=-1;
  for(const row of prompts.iterate(...args) as Iterable<{track:number;turn:number;at:number|null;bytes:number}>){
    const track=labelled.get(row.track);
    if(!track)continue;
    const label=labels.get(track)!;
    const id=JSON.stringify([track.source,label.model,label.provenance]);
    const month=row.at && row.at>0 && row.at<253402300800000?new Date(row.at).toISOString().slice(0,7):"Undated";
    const history=months.get(id)??{};
    const m=history[month]??={prompts:0,bytes:0,short:0,followups:0,sample:track,turn:row.turn};
    m.prompts++;m.bytes+=row.bytes;
    if(row.bytes>0 && row.bytes<=80)m.short++;
    if(prior===track.id)m.followups++;
    prior=track.id;
    months.set(id,history);
  }
  const groups = new Map<string,Label & {months:Record<string,Month>;source:string;sessions:number;evidence:Track} & Record<typeof metrics[number],number>>();
  for (const [track,label] of labels) {
    const key = JSON.stringify([track.source,label.model,label.provenance]);
    const group = groups.get(key) ?? {...label,months:months.get(key)??{},source:track.source,evidence:track,sessions:0,
      promptBytes:0,results:0,failures:0,recorded:0,calls:0,repeats:0,timed:0,ms:0,prompts:0,compactions:0};
    group.sessions++;
    if (track.failures>group.evidence.failures) group.evidence=track;
    for (const key of metrics) group[key]+=track[key];
    groups.set(key,group);
  }
  return {source,sources,from:params.from||"",to:params.to||"",warnings,total:tracks.length,matched:labels.size,
    groups:[...groups.values()].sort((a,b)=>a.source.localeCompare(b.source)||b.sessions-a.sessions||a.model.localeCompare(b.model))};
}
