import type Database from "better-sqlite3";

type Ref = {
  source: string;
  session: string;
  revision: string;
  turn: number;
  at: number | null;
};
type Hotspot = Ref & {
  calls: number;
  failures: number;
  recorded: number;
  burst: number;
  assistant: number | null;
  beforeAssistant: number | null;
  repeats: number;
};
type Motif = Ref & {
  fromTool: string;
  toTool: string;
  nextTurn: number;
  n: number;
  sessions: number;
  recorded: number;
};
type Pressure = Ref & {
  calls: number;
  failures: number;
  bytes: number;
  prompt: number | null;
  prior: number | null;
};

const allowed = "t.source IN (SELECT value FROM json_each(?))";
// Prompt ownership follows the miner, including results arriving after a new user turn.
// Restrict the expensive range lookup to failures. Ten turn positions include the anchor.
const promptsSQL = `
WITH groups AS (
  SELECT s.track, s.prompt AS turn, max(CASE WHEN s.kind='user' THEN s.at END) AS at,
    sum(s.kind='call') AS calls, count(s.family) AS failures,
    sum(CASE WHEN s.family IS NOT NULL AND s.origin='recorded' THEN 1 ELSE 0 END) AS recorded,
    sum(s.kind='call' AND s.repeatOf IS NOT NULL) AS repeats,
    min(CASE WHEN s.kind='assistant' THEN s.turn END) AS assistant,
    max(CASE WHEN s.family IS NOT NULL THEN
      (SELECT count(*) FROM signals x WHERE x.track=s.track AND x.turn BETWEEN s.turn AND s.turn+9
        AND x.prompt=s.prompt AND x.family IS NOT NULL) ELSE 0 END) AS burst
  FROM tracks t JOIN signals s ON s.track=t.id
  WHERE ${allowed} AND s.prompt IS NOT NULL AND s.kind IN ('user','call','result','assistant')
  GROUP BY s.track,s.prompt HAVING max(s.kind='user' AND s.turn=s.prompt)
)
SELECT t.source,t.session,t.revision,g.turn,g.at,g.calls,g.failures,g.recorded,g.repeats,g.assistant,
  g.assistant-g.turn-1 AS beforeAssistant,g.burst,count(*) OVER () AS total
FROM groups g JOIN tracks t ON t.id=g.track
ORDER BY g.burst DESC,g.failures DESC,g.repeats DESC,g.calls DESC,beforeAssistant DESC,g.track,g.turn LIMIT 12`;

// Look at the very next call, even when its name is unavailable. Skipping unnamed or
// same-tool calls here would create false switches. The example is one actual pair.
const motifsSQL = `
WITH pairs AS MATERIALIZED (
  SELECT s.track,s.turn,s.at,s.origin,s.tool AS fromTool,
    (SELECT x.turn FROM signals x WHERE x.track=s.track AND x.turn>s.turn AND x.turn<=s.turn+50
       AND x.kind='call' AND x.prompt=s.prompt ORDER BY x.turn LIMIT 1) AS nextTurn
  FROM signals s JOIN tracks t ON t.id=s.track
  WHERE ${allowed} AND s.kind='result' AND s.family IS NOT NULL AND s.prompt IS NOT NULL
    AND s.tool NOT IN ('Tool','Other tool','')
), examples AS (
  SELECT p.*,c.tool AS toTool,row_number() OVER
    (PARTITION BY p.fromTool,c.tool ORDER BY p.at DESC,p.track,p.turn) AS rn
  FROM pairs p JOIN signals c ON c.track=p.track AND c.turn=p.nextTurn
  WHERE c.tool<>p.fromTool AND c.tool NOT IN ('Tool','Other tool','')
), totals AS (
  SELECT fromTool,toTool,count(*) AS n,count(DISTINCT track) AS sessions,
    sum(CASE WHEN origin='recorded' THEN 1 ELSE 0 END) AS recorded
  FROM examples GROUP BY fromTool,toTool ORDER BY n DESC,sessions DESC,fromTool,toTool LIMIT 12
)
SELECT t.source,t.session,t.revision,e.turn,e.at,e.nextTurn,a.*
FROM totals a JOIN examples e USING(fromTool,toTool) JOIN tracks t ON t.id=e.track
WHERE e.rn=1 ORDER BY a.n DESC,a.sessions DESC,a.fromTool,a.toTool`;

// A marker bounds the following window. Bytes describe stored previews, never tokens
// or model context occupancy. Include adjacent markers even when their window is empty.
const pressureSQL = `
WITH markers AS (
  SELECT s.track,s.turn,s.at,s.prompt,lag(s.turn) OVER (PARTITION BY s.track ORDER BY s.turn) AS prior
  FROM signals s JOIN tracks t ON t.id=s.track WHERE ${allowed} AND s.kind='compaction'
), windows AS (
  SELECT m.*,count(x.family) AS failures,coalesce(sum(x.kind='call'),0) AS calls,coalesce(sum(x.bytes),0) AS bytes
  FROM markers m LEFT JOIN signals x ON x.track=m.track
    AND x.turn BETWEEN max(m.turn-50,coalesce(m.prior,0)+1) AND m.turn-1
  GROUP BY m.track,m.turn
)
SELECT t.source,t.session,t.revision,w.turn,w.at,w.prompt,w.prior,w.failures,w.calls,w.bytes,count(*) OVER () AS total
FROM windows w JOIN tracks t ON t.id=w.track
ORDER BY w.bytes DESC,w.failures DESC,w.calls DESC,w.track,w.turn LIMIT 12`;

export function forensics(db: Database.Database, sources: string[]) {
  const ids = JSON.stringify(sources);
  return db.transaction(() => {
    const prompts = db.prepare(promptsSQL).all(ids) as (Hotspot & {
      total: number;
    })[];
    const motifs = db.prepare(motifsSQL).all(ids) as Motif[];
    const markers = db.prepare(pressureSQL).all(ids) as (Pressure & {
      total: number;
    })[];
    return {
      prompts: prompts[0]?.total ?? 0,
      hotspots: prompts.map(({ total: _total, ...row }) => row),
      motifs,
      compactions: markers[0]?.total ?? 0,
      pressure: markers.map(({ total: _total, ...row }) => row),
    };
  })();
}
