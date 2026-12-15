import type Database from "better-sqlite3";

// Match known source/tool tuples only. A custom harness can attach arbitrary
// semantics to a familiar tool name. Unmapped tools stay discoverable.
const families:Record<string,Record<string,string>>={
  "claude-code":{Bash:"Shell",Read:"Read file",Write:"Write file",Edit:"Edit file",Grep:"Search files",Glob:"Search files",Agent:"Delegate",SendMessage:"Message"},
  ncode:{Bash:"Shell",Read:"Read file",Write:"Write file",Edit:"Edit file",Grep:"Search files",Glob:"Search files",Agent:"Delegate"},
  codex:{exec:"Shell",exec_command:"Shell",shell_command:"Shell",apply_patch:"Edit file",send_message:"Message",spawn_agent:"Delegate"},
  hermes:{terminal:"Shell",read_file:"Read file",write_file:"Write file",patch:"Edit file",search_files:"Search files",delegate_task:"Delegate"},
};
export function operationName(source:string,tool:string) {
  const map=Object.hasOwn(families,source) ? families[source] : undefined;
  return map && Object.hasOwn(map,tool) ? map[tool] : "Unmapped";
}
export function operations(db:Database.Database,sources:string[]) {
  type Stat={source:string;tool:string;results:number;tracks:number;errors:number;recorded:number;timed:number;p50:number|null;p95:number|null};
  const stats=db.prepare(`WITH results AS (
    SELECT t.source,s.track,s.tool,s.family,s.origin,s.duration,
      row_number() OVER (PARTITION BY t.source,s.tool ORDER BY s.duration NULLS LAST) position,
      count(s.duration) OVER (PARTITION BY t.source,s.tool) timed
    FROM signals s JOIN tracks t ON t.id=s.track
    WHERE s.kind='result' AND t.source IN (SELECT value FROM json_each(?))
  ) SELECT source,tool,count(*) results,count(DISTINCT track) tracks,count(family) errors,
      count(CASE WHEN family IS NOT NULL AND origin='recorded' THEN 1 END) recorded,
      max(timed) timed,
      max(CASE WHEN position=(timed+1)/2 THEN duration END) p50,
      max(CASE WHEN position=(95*timed+99)/100 THEN duration END) p95
    FROM results GROUP BY source,tool ORDER BY results DESC,source,tool`).all(JSON.stringify(sources)) as Stat[];
  const grouped=new Map<string,Stat[]>();
  for (const row of stats) {
    const key=operationName(row.source,row.tool);
    if (!grouped.has(key)) grouped.set(key,[]);
    grouped.get(key)!.push(row);
  }
  return [...grouped.entries()].sort(([a],[b])=>Number(a==="Unmapped")-Number(b==="Unmapped"));
}
