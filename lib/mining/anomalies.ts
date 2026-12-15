import type Database from "better-sqlite3";

type Ref={source:string;session:string;revision:string;turn:number;tool:string|null;kind:string;at:number|null};
export function inspectGaps(db:Database.Database,sources:string[]) {
  const args=JSON.stringify(sources);
  const filter="t.source IN (SELECT value FROM json_each(?))";
  const reversed=db.prepare(`SELECT t.source,r.name,count(*) n,count(DISTINCT t.id) sessions,
    sum(r.later-r.turn<=2) nearby FROM reverse_pairs r JOIN tracks t ON t.id=r.track
    WHERE ${filter} GROUP BY t.source,r.name ORDER BY n DESC`).all(args) as {source:string;name:string;n:number;sessions:number;nearby:number}[];
  const hints=db.prepare(`SELECT t.source,h.hint,count(*) n,count(DISTINCT t.id) sessions
    FROM operation_hints h JOIN tracks t ON t.id=h.track WHERE ${filter}
    GROUP BY t.source,h.hint ORDER BY n DESC`).all(args) as {source:string;hint:string|null;n:number;sessions:number}[];
  const missing=db.prepare(`SELECT t.source,t.session,t.revision,s.turn,s.tool,s.kind,s.at,h.hint,r.later,r.name,
      count(*) OVER(PARTITION BY s.track) frequency
    FROM signals s JOIN tracks t ON t.id=s.track LEFT JOIN operation_hints h ON h.track=s.track AND h.turn=s.turn LEFT JOIN reverse_pairs r ON r.track=s.track AND r.turn=s.turn WHERE ${filter} AND s.kind='result' AND s.callTurn IS NULL
    ORDER BY frequency DESC, s.at DESC, s.track,s.turn LIMIT 20`).all(args) as (Ref & {frequency:number;hint:string|null;later:number|null;name:string|null})[];
  const backwards=db.prepare(`WITH steps AS (
      SELECT s.track,s.turn,s.tool,s.kind,s.at,p.at-s.at AS gap,p.kind AS priorKind,
        row_number() OVER(PARTITION BY s.track ORDER BY p.at-s.at DESC,s.turn) pos
      FROM signals s JOIN signals p ON s.track=p.track AND p.turn=s.turn-1
      JOIN tracks t ON t.id=s.track WHERE ${filter} AND p.at>s.at
    ) SELECT t.source,t.session,t.revision,steps.* FROM steps JOIN tracks t ON t.id=steps.track
    WHERE pos=1 ORDER BY gap DESC,track LIMIT 20`).all(args) as (Ref & {gap:number;priorKind:string})[];
  return {missing,backwards,hints,reversed};
}
