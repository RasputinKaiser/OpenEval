import type Database from "better-sqlite3";

const roles = ["user","assistant","reasoning","call","result","compaction","meta"] as const;
const metrics = {
  events:"s.turn IS NOT NULL",
  ...Object.fromEntries(roles.map(k=>[k,`s.kind='${k}'`])) as Record<typeof roles[number],string>,
  other:`s.turn IS NOT NULL AND (s.kind IS NULL OR s.kind NOT IN (${roles.map(k=>"'"+k+"'").join(",")}))`,
  dated:"s.at IS NOT NULL",
  semantic:"s.kind IN ('user','assistant','reasoning','call','result','compaction')",
  semanticDated:"s.kind IN ('user','assistant','reasoning','call','result','compaction') AND s.at IS NOT NULL",
  paired:"s.kind='result' AND s.callTurn IS NOT NULL",
  timed:"s.kind='result' AND s.callTurn IS NOT NULL AND s.duration>=0",
  recorded:"s.kind='result' AND s.origin='recorded'",
  inferred:"s.kind='result' AND s.origin='inferred'",
  recordedFlags:"s.kind='result' AND s.origin='recorded' AND s.family IS NOT NULL",
  inferredFlags:"s.kind='result' AND s.origin='inferred' AND s.family IS NOT NULL",
  unknownFlags:"s.kind='result' AND coalesce(s.origin,'') NOT IN ('recorded','inferred') AND s.family IS NOT NULL",
  adjacent:"p.turn IS NOT NULL",
  comparable:"p.at IS NOT NULL AND s.at IS NOT NULL",
  backwards:"s.at<p.at",
  longGaps:"s.at-p.at>=3600000",
};
type Counts = Record<keyof typeof metrics,number>;
type Aggregate = Counts & {
  source:string; tracks:number; inherited:number; empty:number; first:number|null; last:number|null;
};
export type HarnessReport = ReturnType<typeof harnessReport>;

// Aggregate per track first. Never multiply inherited counts by track length
// or compare neighboring timestamps across session boundaries. The miner only
// sets callTurn for a consumed, unique same-tool match in the same track.
const keys = Object.keys(metrics) as (keyof Counts)[];
const sql = `WITH per_track AS (
  SELECT t.source,t.inherited,min(s.at) first,max(s.at) last,
    ${keys.map(k=>`count(CASE WHEN ${metrics[k]} THEN 1 END) AS "${k}"`).join(",")}
  FROM tracks t LEFT JOIN signals s ON s.track=t.id
  LEFT JOIN signals p ON p.track=s.track AND p.turn=s.turn-1
  WHERE t.source IN (SELECT value FROM json_each(?))
  GROUP BY t.id
)
SELECT source,count(*) tracks,sum(inherited) inherited,sum(events=0) empty,min(first) first,max(last) last,
  ${keys.map(k=>`sum("${k}") AS "${k}"`).join(",")}
FROM per_track GROUP BY source`;

export function harnessReport(db:Database.Database,sources:string[]) {
  const ids = [...new Set(sources)];
  if (!ids.length) return [];
  const rows = db.prepare(sql).all(JSON.stringify(ids)) as Aggregate[];
  const bySource = new Map(rows.map(row=>[row.source,row]));
  return ids.map(source=>{
    const r = bySource.get(source);
    if (!r) return {source,counts:null};
    return {source,counts:{...r,unknown:r.result-r.recorded-r.inferred,missingTime:r.events-r.dated,
      missingNeighborTime:r.adjacent-r.comparable,unmatchedCalls:r.call-r.paired,unmatchedResults:r.result-r.paired}};
  }).sort((a,b)=>(b.counts?.events ?? -1)-(a.counts?.events ?? -1) || a.source.localeCompare(b.source));
}
