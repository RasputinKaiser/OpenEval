import {capture} from "../atlas/capture";
import {openCodeRecords} from "../live/opencode";
import {collectSourceSessions} from "../live/scan";
import {ledgerDocument,removeLedger} from "../collection/ledger-index";
import fs from "node:fs";
import {ftsIndexedFiles} from "../live-cache";
import {ledgerKey} from "../collection/ledger-index";
import {Repetition} from "./repetition";
import {ReversePairs,needsReconciliation} from "./reconcile";
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { allCollectionSources, defToSpec } from "../collection/sources";
import { collectSourceFiles } from "../live/scan";
import { TRANSCRIPT_PARSER_VERSION } from "../live-cache";
import { hermesDbMessagesToRecords } from "../live/parse-hermes-db";
import { parseTranscriptRecords } from "../live/transcript";
import { TranscriptMiner } from "./signals";

// Bind to the exact bounded Collection projection. Replay uses a different
// row order and includes bookkeeping, so its sequence numbers cannot be used.
// Resolve by storage format. A personal harness may share another
// adapter's schema without sharing its source id.
export function ledgerSessions(db:Database.Database,format:string){
  const sql=format==="opencode-sqlite"?"SELECT id FROM session":
    format==="hermes-sqlite"?"SELECT id FROM sessions WHERE hidden=0":undefined;
  if(!sql)throw Error("Unsupported ledger format");
  return db.prepare(sql).iterate() as Iterable<{id:string}>;
}
export function projection(file: string, session: string,openCode=false) {
  const records = openCode?openCodeRecords(file,session):hermesDbMessagesToRecords(file, session);
  if (!records.length) return null;
  const digest = createHash("sha256").update(JSON.stringify([TRANSCRIPT_PARSER_VERSION, session]));
  let size = 0;
  for (const record of records) {
    digest.update("\n").update(record);
    size += Buffer.byteLength(record);
  }
  return { records, size, revision: (openCode?"opencode:":"hermes:") + digest.digest("hex") };
}

function visibleSession(file: string, session: string) {
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      return Boolean(db.prepare("SELECT 1 FROM sessions WHERE id=? AND hidden=0").get(session));
    } finally { db.close(); }
  } catch { return false; }
}

function capped(records: string[], parsed: ReturnType<typeof parseTranscriptRecords>) {
  // Only the adapter's synthetic terminal record has no SQLite row id.
  const last = JSON.parse(records[records.length - 1]);
  return parsed.turns.length >= 20_000 || Boolean(parsed.truncated) ||
    (last.type === "system" && last.__replayRowId == null);
}

export function matchesHermesRevision(file: string, session: string, revision: string) {
  return typeof revision === "string" && visibleSession(file, session) && projection(file, session)?.revision === revision;
}

export {sessionEvidenceHref as hermesEvidenceHref} from "../transcript-location";

export function seekHermes(file: string, session: string, revision: string, turn: number,openCode=false) {
  if (!Number.isSafeInteger(turn) || turn < 1 || (!openCode && !visibleSession(file, session))) return null;
  const snapshot = projection(file, session,openCode);
  if (!snapshot || snapshot.revision !== revision) return null;
  const parsed = parseTranscriptRecords(snapshot.records);
  const count = parsed.turns.length;
  if (turn > count) return null;
  const target = turn - 1;
  const start = Math.floor(target / 120) * 120;
  return { turns: parsed.turns.slice(start, start + 120), start, target, count,
    complete: !capped(snapshot.records, parsed),
    generation: revision };
}

function signature(file:string){
  const parts=[file,file+"-wal"].map(p=>{
    const s=fs.statSync(p,{throwIfNoEntry:false,bigint:true});
    return s?[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join("/"):null;
  });
  return JSON.stringify([TRANSCRIPT_PARSER_VERSION,file,parts]);
}
export function indexHermes(db: Database.Database, includeSearch=false) {
  db.exec("CREATE TABLE IF NOT EXISTS ledger_stamp(track INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE, stamp TEXT NOT NULL)");
  const saved=db.prepare("SELECT t.id,t.revision,l.stamp FROM tracks t JOIN ledger_stamp l ON t.id=l.track WHERE source=? AND session=?");
  const captured=db.prepare("SELECT 1 FROM atlas_tracks WHERE track=? AND version=1");
  const mark=db.prepare("INSERT OR REPLACE INTO ledger_stamp VALUES(?,?)");
  const searchIndex=includeSearch?ftsIndexedFiles():null;
  const counts = { skippedReads:0,searched:0, ledgers: 0, indexed: 0, reused: 0, unavailable: 0, ambiguous: 0, failed: 0, capped: 0, removed: 0 };
  const insert = db.prepare("INSERT INTO signals VALUES (@track,@turn,@at,@kind,@tool,@callTurn,@duration,@family,@origin,@repeatOf,@prompt,@bytes)");
  const old = db.prepare("SELECT revision FROM tracks JOIN repeat_coverage ON track=id WHERE source=? AND session=?").pluck();
  const drop = db.prepare("DELETE FROM tracks WHERE source=? AND session=? AND (revision LIKE 'hermes:%' OR revision LIKE 'opencode:%')");
  const save = db.prepare("INSERT INTO tracks(source,session,revision,size,scanned,inherited) VALUES(?,?,?,?,?,?)");
  for (const source of allCollectionSources()) {
    const openCode=source.format==="opencode-sqlite";
    if (!source.parseable || (source.format!=="hermes-sqlite" && !openCode)) continue;
    let summaries:Map<string,ReturnType<typeof collectSourceSessions>[number]>|undefined;
    const remove=(session:string)=>{
      if(includeSearch)removeLedger(source.id,session);
      counts.removed+=drop.run(source.id,session).changes;
    };
    const {files, scanWarnings} = collectSourceFiles(defToSpec(source));
    const stamps=new Map<string,string>();
    const inventory = new Map<string, string | null>();
    let complete = !scanWarnings.length;
    for (const {file} of files) {
      try {
        const priorStamp=signature(file);
        const ledger = new Database(file, { readonly: true, fileMustExist: true });
        try {
          for (const {id} of ledgerSessions(ledger,source.format)) {
            inventory.set(id, inventory.has(id) ? null : file);
          }
          if(priorStamp===signature(file))stamps.set(file,priorStamp);else complete=false;
          counts.ledgers++;
        } finally { ledger.close(); }
      } catch { counts.failed++; complete = false; }
    }
    if (complete && files.length) {
      if(searchIndex)for(const [key,meta] of searchIndex){
        if(meta.sourceId!==source.id || !key.startsWith("ledger:"))continue;
        const [,id]=JSON.parse(key.slice(7));
        if(!inventory.get(id))removeLedger(source.id,id);
      }
      const prior = db.prepare("SELECT session FROM tracks WHERE source=? AND (revision LIKE 'hermes:%' OR revision LIKE 'opencode:%')").all(source.id) as {session:string}[];
      for (const {session} of prior) {
        if (!inventory.get(session)) remove(session);
      }
    }
    for (const [session, file] of inventory) {
      if (!file) { counts.ambiguous++; continue; }
      try {
      const stamp=stamps.get(file);
      const previous=saved.get(source.id,session) as {id:number;revision:string;stamp:string}|undefined;
      if(previous && stamp===previous.stamp && (!includeSearch || (captured.get(previous.id) && searchIndex?.get(ledgerKey(source.id,session))?.contentFingerprint===previous.revision))){
        counts.reused++;counts.skippedReads++;continue;
      }
      const snapshot = projection(file, session,openCode);
      if (!snapshot) {
        counts.unavailable++;
        remove(session);
        continue;
      }
      const {revision, records, size} = snapshot;
      const reused=old.get(source.id, session) === revision && !needsReconciliation(db,source.id,session);
      if(reused && !includeSearch){counts.reused++;continue;}
      const parsed = parseTranscriptRecords(records);
      if (capped(records, parsed)) counts.capped++;
      if(includeSearch){
        summaries??=new Map(collectSourceSessions(defToSpec(source)).map(s=>[s.sessionId,s] as const));
        const summary=summaries.get(session);
        if(summary){ledgerDocument(source.id,summary,parsed.turns,revision);counts.searched++;}
        else removeLedger(source.id,session);
      }
      if(reused && previous && captured.get(previous.id)){
        const found=db.prepare("SELECT id FROM tracks WHERE source=? AND session=?").pluck().get(source.id,session);
        if(stamp)mark.run(found,stamp);
        counts.reused++;continue;
      }
      db.transaction(() => {
        const miner = new TranscriptMiner();
        const repeats=new Repetition();
    const reverse=new ReversePairs();
        drop.run(source.id, session);
        const track = save.run(source.id, session, revision, size, Date.now(), 0).lastInsertRowid;
        const meta=summaries?.get(session);
        const record=includeSearch?capture(db,track,meta?.project??"",meta?.model):null;
        for (const turn of parsed.turns) {
          const signal = miner.observe(turn);
          if (signal) {record?.(turn,signal);repeats.observe(turn,signal);reverse.observe(turn,signal);insert.run({ track, ...signal });}
        }
        if(stamp)mark.run(track,stamp);
        repeats.save(db,track);reverse.save(db,track);
        if (miner.inherited) db.prepare("UPDATE tracks SET inherited=? WHERE id=?").run(miner.inherited, track);
      })();
      counts.indexed++;
      }catch(error){if(error instanceof Error && error.message.includes("disk reserve"))throw error;counts.failed++;}
    }
  }
  return counts;
}
