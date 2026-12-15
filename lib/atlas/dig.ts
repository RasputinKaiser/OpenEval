import {rankStamp} from "./rank-checkpoint";
import {openProjectJournal} from "./project-journal";
import {createHash} from "node:crypto";
import {turnReader} from "./turn-index";
import {nativeRank,rankIndex} from "./rank";
import { redactDisplay } from "../redaction";
import { cosine } from "./vector";
import { nearest, sentenceScores } from "./semantic";
import Database from "better-sqlite3";
import { miningFile } from "../mining/store";
import { evidenceHref } from "../mining/report";
import { recoverFilter, excluded, candidates as candidateRows } from "./prefilter";
import { excerptAt } from "./depth";
import type { Trace } from "./genealogy";
export type Track = {
  ref?:string;
  id: number;
  source: string;
  session: string;
  revision: string;
  project: string;
  model: string;
};
// A reader keeps only chunk locations and filter identities between requests.
// SQLite data_version retires the catalogue on any commit from another handle.
export function depthReader(file=miningFile+".depth") {
  const index=rankIndex();
  let coverage:Map<string,{n:number;short:number}>|undefined;
  let direct:ReturnType<typeof turnReader>;
  const locations = new Map<string, { seq: number; key: string }[]>();
  let db: Database.Database | undefined, version: unknown;
  function current() {
    if (!db) {
      db = new Database(file, {readonly: true, fileMustExist: true});
      // The native reader can request cold pages from the OS without keeping
      // an additional mapping for each of the live, archive and tail indexes.
      if (!index.canPrefetch) db.pragma("mmap_size = 67108864");
      db.pragma("cache_size = -4096");
    }
    const stamp = db.pragma("data_version", { simple: true });
    if (version !== stamp) {
      coverage=undefined;locations.clear();index.clear();
      direct=turnReader(db);
      version = stamp;
    }
    return { db, stamp, locations,index,direct, coverage(){
      if(coverage)return coverage;
      const rows=new Map<string,{n:number;short:number}>();
      for(const row of db!.prepare("SELECT rev,n,short FROM coverage LIMIT 20001").iterate() as Iterable<{rev:string;n:number;short:number}>)
        rows.set(row.rev,{n:row.n,short:row.short});
      if(rows.size<=20000)coverage=rows;
      return coverage;
    } };
  }
  return Object.assign(current,{index});
}
// A long prompt can mention a file beyond the display excerpt. Only keep
// path tokens for local joins. The client receives repository matches alone.
export function sourceMentions(text:string){
  const paths=new Set<string>();
  for(const m of text.matchAll(/(?<![a-zA-Z0-9_./-])[a-zA-Z0-9_./-]+\.(?:tsx?|jsx?|mjs|cjs|py|rs|swift|gd|gdshader|cpp|cc|c|h|hpp|css|scss|go|rb|kt|java|cs|vue|svelte|lua|md)\b/gi)){
    if(m[0].length<=560)paths.add(m[0]);
    if(paths.size>=64)break;
  }
  return [...paths].join(" ");
}
export function excavate(
  tracks: Map<number, Track>,
  scope: (id: number) => boolean,
  terms: string[],
  automation = false,
  semantic = false,
  defer?: (texts: string[], finish: (vectors: Buffer[]) => void) => void,
  fast = false,
  conversation = false,
  reader?: ReturnType<typeof depthReader>,
  paths=false,
  passageScope?:import("./passage-index").Scope & {corpus?:string},
  overview=false,
  cancelled?:()=>boolean,
) {
  const hits: Trace[] = [];
  const stats = {
    projectChunks:undefined as {reused:number;rebuilt:number;retained:number}|undefined,
    indexedChunks:0,decodedTurns:0,spans: 0,nativeRank:semantic&&nativeRank,
    fast: semantic && fast,
    sentenceUnavailable: false,
    sessions: 0,
    covered: 0,
    rows: 0,
    short: 0,
    failed: 0,
    beyond: 0,
    capped: false,
  };
  let db: Database.Database | undefined;
  try {
    const state = reader?.();
    db =
      state?.db ??
      new Database(miningFile + ".depth", {
        readonly: true,
        fileMustExist: true,
      });
    const before=semantic&&passageScope?rankStamp(db.name):undefined;
    db.exec("BEGIN");
    if (state) reader!();
    const table=tracks.size>256?state?.coverage():undefined;
    let neighbors = new Map<string, { score: number; offset: number }>();
    if (semantic)
      try {
        const keys = new Map<string, number>();
        for (const t of tracks.values())
          if (scope(t.id)) keys.set(t.revision, t.id);
        const ranked = nearest(db, terms.join(" "), keys,state?.index,passageScope,before,table);
        stats.spans = ranked.spans;
        neighbors = fast
          ? new Map(
              [...ranked.matches]
                .filter(([, m]) => m.score >= 0.48)
                .slice(0, 40),
            )
          : ranked.matches;
      } catch {
        /* Keyword search remains available without the native model. */
      }
    const related = new Map<number, number[]>();
    for (const key of neighbors.keys()) {
      const [id, turn] = key.split("/").map(Number);
      const list = related.get(id) ?? [];
      list.push(turn);
      related.set(id, list);
    }
    const lookup=terms.length?(state?.direct??turnReader(db)):undefined;
    const meta = db.prepare("SELECT n,short FROM coverage WHERE rev=?");
    const indexed =
      terms.length &&
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='gram_filters'",
        )
        .get();
    // A restored filter is already keyed by the exact chunk digest. Only
    // fetch its encrypted payload on a miss, even after another revision changed.
    const chunks = db.prepare("SELECT seq,body FROM chunks WHERE rev=? ORDER BY seq");
    const one = db
      .prepare("SELECT body FROM chunks WHERE rev=? AND seq=?")
      .pluck();
    const payload=indexed?db.prepare("SELECT payload FROM gram_filters WHERE rev=? AND seq=?").pluck():undefined;
    type Chunk = { seq: number; body: Buffer };
    function* select(rev: string, near: number[]): Generator<Chunk> {
      const known = terms.length ? state?.locations.get(rev) : undefined;
      if (known) {
        for (const x of known){
          if(payload)recoverFilter(x.key,()=>payload.get(rev,x.seq) as Buffer|undefined);
          if (!excluded(x.key, terms, near)) {
            const body = one.get(rev, x.seq) as Buffer;
            if (!body) throw Error("Chunk changed");
            yield { seq: x.seq, body };
          }
        }
      } else yield* chunks.iterate(rev) as Iterable<Chunk>;
    }
    const journal=overview&&!terms.length&&!automation&&!conversation&&!paths&&!passageScope&&db.name===miningFile+".depth"
      ?openProjectJournal():undefined;
    for (const track of tracks.values()) {
      if(cancelled?.())throw Error("Preparation superseded");
      if (!scope(track.id)) continue;
      stats.sessions++;
      const info = (table?table.get(track.revision):meta.get(track.revision)) as
        { n: number; short: number } | undefined;
      if (!info) continue;
      try {
        const nearTurns = related.get(track.id) ?? [];
        const remember =
          state &&
          terms.length &&
          !state.locations.has(track.revision) &&
          state.locations.size < 10000
            ? ([] as { seq: number; key: string }[])
            : undefined;
        for (const chunk of select(track.revision, nearTurns)) {
          if(cancelled?.())throw Error("Preparation superseded");
          if(journal){
            const item=journal.read(track.revision+"/"+chunk.seq,chunk.body);
            stats.decodedTurns+=item.decoded;
            for(const [turn,at,text] of item.prompts){
              if(hits.length>=12000){stats.capped=true;break;}
              hits.push({track:track.id,turn,at,text,role:"user",source:track.source,
                model:track.model,project:track.project,href:evidenceHref(track,turn),tags:"",deep:true,offset:0});
            }
            continue;
          }
          for (const t of candidateRows(
            chunk.body,
            track.revision + "/" + chunk.seq,
            terms,
            nearTurns,
            payload && !state?.locations.has(track.revision)
              ? () => payload.get(track.revision, chunk.seq) as Buffer | undefined
              : undefined,
            remember
              ? (key) => remember.push({ seq: chunk.seq, key })
              : undefined,
            lookup?()=>{
              const items=lookup(track.revision,chunk.seq,chunk.body,terms,nearTurns);
              if(items)stats.indexedChunks++;
              return items;
            }:undefined,
          )) {
            stats.decodedTurns++;
            if (
              (passageScope?.role && t.role!==passageScope.role) ||
              (passageScope?.since && t.at<Date.parse(passageScope.since)) ||
              (passageScope?.until && t.at>=Date.parse(passageScope.until)+86400000) ||
              (!terms.length && !conversation && t.role !== "user") ||
              !t.at ||
              (!automation && t.automatic)
            )
              continue;
            const text = terms.length||paths?t.text.toLowerCase():"";
            const near = neighbors.size?neighbors.get(track.id + "/" + t.turn):undefined;
            const literal = terms.every((w) => text.includes(w));
            if (!literal && !near) continue;
            const pos = !terms.length
              ? 0
              : literal
                ? Math.max(...terms.map((w) => text.indexOf(w)))
                : near!.offset;
            if (pos >= 420) stats.beyond++;
            if (hits.length >= 12000) {
              stats.capped = true;
              continue;
            }
            hits.push({
              ...(passageScope?.corpus==="combined"?{proof:createHash("sha256").update(t.text).digest("hex")}:{}),
              ...(paths&&text.length>360?{sourceMentions:sourceMentions(text)}:{}),
              track: track.id,
              turn: t.turn,
              role: t.role,
              at: t.at,
              source: track.source,
              model: track.model,
              project: track.project,
              href: evidenceHref(track, t.turn),
              text:
                conversation && t.role === "assistant"
                  ? redactDisplay(t.text.slice(0, 3000), { secrets: true })
                  : excerptAt(t.text, pos),
              tags: "",
              deep: true,
              offset: pos,
              similarity: literal ? undefined : near!.score,
            });
          }
        }
        if (remember) state!.locations.set(track.revision, remember);
        stats.covered++;
        stats.rows += info.n;
        stats.short += info.short;
      } catch {
        stats.failed++;
      }
    }
    if(journal){
      stats.projectChunks=journal.summary();
      if(!stats.failed)journal.save();
    }
  } catch {
    stats.failed++;
  } finally {
    if (db?.inTransaction) db.exec("ROLLBACK");
    if (!reader) db?.close();
  }
  if (semantic && stats.spans) {
    const candidates = hits
      .filter((t) => t.similarity != null)
      .sort((a, b) => b.similarity! - a.similarity!)
      .slice(0, 40);
    if (candidates.length) {
      if (fast) {
        const seen = new Set<string>();
        const preview = candidates
          .filter((t) => {
            if (seen.has(t.text) || t.similarity! < 0.48) return false;
            seen.add(t.text);
            return true;
          })
          .slice(0, 12);
        return {
          hits: [...hits.filter((t) => t.similarity == null), ...preview],
          stats,
        };
      }
      const texts = [terms.join(" "), ...candidates.map((c) => c.text)];
      // Publish only exact matches until sentence scores have been validated.
      hits.splice(0, hits.length, ...hits.filter((t) => t.similarity == null));
      const finish = ([q, ...vectors]: Buffer[]) => {
        if (q?.length === 512 && vectors.length === candidates.length) {
          const seen = new Set<string>();
          const related = candidates.filter((t, i) => {
            const score = cosine(q, vectors[i]);
            t.similarity = score;
            if (score < 0.32 || seen.has(t.text)) return false;
            seen.add(t.text);
            return true;
          });
          hits.push(...related);
        } else stats.sentenceUnavailable = true;
      };
      if (defer) defer(texts, finish);
      else {
        finish(sentenceScores(texts));
      }
    }
  }
  return { hits, stats };
}
