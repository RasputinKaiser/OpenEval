export {sessionEvidenceHref as evidenceHref} from "../transcript-location";
import fs from "node:fs";
import type Database from "better-sqlite3";
import {miningFile,openMining} from "./store";
import {allCollectionSources} from "../collection/sources";

type Summary={results:number; failures:number; recorded:number; sessions:number; timed:number; ms:number|null};
type Evidence={later?:number;name?:string;source:string;session:string;revision:string;turn:number;tool:string;at:number|null;family:string|null;origin:string;
  duration:number|null;callTurn:number|null;prompt:number|null;following:number|null;again:string|null;repeatOf:number|null;bytes:number};
type Scan={at:number;files:number;indexed:number;reused:number;failed:number;deferred:number;unresolved:number;oversize:number;lowSpace:boolean};
export function miningReport(db:Database.Database,registered:string[],params:Record<string,string|undefined>) {
  return db.transaction(()=>{
    const sources=(db.prepare("SELECT source,count(*) n FROM tracks GROUP BY source ORDER BY n DESC").all() as {source:string;n:number}[])
      .filter(r=>registered.includes(r.source));
    const source=sources.find(s=>s.source===params.source)?.source ?? "";
    const args=[JSON.stringify(source ? [source] : sources.map(s=>s.source))];
    const where="t.source IN (SELECT value FROM json_each(?))";
    const tracks=db.prepare(`SELECT count(*) n,sum(size) bytes,sum(inherited) inherited,min(scanned) earliest,max(scanned) latest FROM tracks t WHERE ${where}`).get(...args) as {n:number;bytes:number;inherited:number;earliest:number;latest:number};
    const ledger=db.prepare("SELECT body FROM last_scan WHERE id=2").pluck().get() as string|undefined;
    const scan=db.prepare("SELECT body FROM last_scan WHERE id=1").pluck().get() as string|undefined;
    const from=`FROM signals s JOIN tracks t ON s.track=t.id WHERE ${where} AND s.kind='result'`;
    const measures="count(*) results,count(s.family) failures,count(CASE WHEN s.family IS NOT NULL AND s.origin='recorded' THEN 1 END) recorded,count(DISTINCT s.track) sessions,count(s.duration) timed,sum(s.duration) ms";
    const tools=db.prepare(`SELECT s.tool,${measures} ${from} GROUP BY s.tool ORDER BY failures DESC,results DESC,s.tool`).all(...args) as (Summary & {tool:string})[];
    const tool=tools.find(t=>t.tool===params.tool)?.tool ?? "";
    const scope=from+(tool?" AND s.tool=?":"");
    if (tool) args.push(tool);
    const summary=db.prepare(`SELECT ${measures} ${scope}`).get(...args) as Summary;
    const families=db.prepare(`SELECT s.family,${measures} ${scope} AND s.family IS NOT NULL GROUP BY s.family ORDER BY failures DESC`).all(...args) as (Summary & {family:string})[];
    const family=families.find(f=>f.family===params.family)?.family ?? "";
    const errors=scope+(family?" AND s.family=?":" AND s.family IS NOT NULL");
    if (family) args.push(family);
    // A follow-up must have STARTED after this result. A parallel call that
    // happened to finish later is not a response to this failure.
    const follow=`(SELECT r.turn FROM signals r WHERE r.track=s.track AND r.turn>s.turn AND r.turn<=s.turn+50
      AND r.kind='result' AND r.callTurn>s.turn AND r.prompt IS s.prompt AND r.tool=s.tool AND r.tool<>'Tool'
      AND r.tool<>'Other tool' ORDER BY r.turn LIMIT 1)`;
    const cte=`WITH failures AS MATERIALIZED (SELECT s.track,s.turn,${follow} following ${errors})
      SELECT s.*,t.source,t.session,t.revision,f.following,n.family again,n.repeatOf AS matched
      FROM failures f JOIN signals s ON s.track=f.track AND s.turn=f.turn
      JOIN tracks t ON t.id=s.track LEFT JOIN signals n ON n.track=f.track AND n.turn=f.following`;
    const counts=db.prepare(`SELECT count(*) n,count(following) followed,count(again) failedAgain,
      count(CASE WHEN matched=turn THEN 1 END) repeats FROM (${cte})`).get(...args) as {n:number;followed:number;failedAgain:number;repeats:number};
    const reverseName=params.reverseName || "";
    const reverseQuery=`SELECT s.*,t.source,t.session,t.revision,NULL following,NULL again,r.later,r.name
      FROM reverse_pairs r JOIN tracks t ON t.id=r.track JOIN signals s ON s.track=r.track AND s.turn=r.turn
      WHERE ${where} AND (?='' OR r.name=?)`;
    const reverseArgs=[args[0],reverseName,reverseName];
    const reverseCount=db.prepare(`SELECT count(*) FROM (${reverseQuery})`).pluck().get(...reverseArgs) as number;
    const modes={
      reverse:"1",
      failures:"1", repeat:"matched=turn", again:"again IS NOT NULL", clear:"following IS NOT NULL AND again IS NULL", missing:"following IS NULL",
      slow:"duration IS NOT NULL", large:"1"
    };
    const mode=params.mode && Object.hasOwn(modes,params.mode) ? params.mode as keyof typeof modes : "failures";
    const all=mode==="slow" || mode==="large";
    const query=mode==="reverse" ? reverseQuery : all ? `SELECT s.*,t.source,t.session,t.revision,NULL following,NULL again ${scope}` : cte;
    const order=mode==="slow" ? "duration DESC," : mode==="large" ? "bytes DESC," : "";
    const n=({reverse:reverseCount,failures:counts.n,repeat:counts.repeats,again:counts.failedAgain,clear:counts.followed-counts.failedAgain,missing:counts.n-counts.followed,slow:summary.timed,large:summary.results})[mode];
    const page=Math.max(1,Math.min(Math.ceil(n/30),Math.floor(Number(params.page))||1));
    const rows=db.prepare(`SELECT * FROM (${query}) WHERE ${modes[mode]} ORDER BY ${order} at DESC,track,turn LIMIT 30 OFFSET ?`)
      .all(...(mode==="reverse" ? reverseArgs : all && family ? args.slice(0,-1):args),(page-1)*30) as Evidence[];
    return {reverseName,sources,source,tracks,ledger:ledger ? JSON.parse(ledger) as {unavailable:number;ambiguous:number;failed:number;ledgers:number;at:number}:null,scan:scan ? JSON.parse(scan) as Scan : null,tools,tool,summary,families,family,counts,mode,n,page,rows};
  })();
}
export function loadMining(params:Record<string,string|undefined>) {
  if (!fs.existsSync(miningFile)) return null;
  const db=openMining();
  try {return miningReport(db,allCollectionSources().filter(s=>s.parseable).map(s=>s.id),params);}
  finally {db.close();}
}
