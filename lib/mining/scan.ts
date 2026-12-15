import {capture} from "../atlas/capture";
import {Repetition} from "./repetition";
import {ReversePairs,needsReconciliation} from "./reconcile";
import {operationHint} from "./hints";
import {readFileLineRecords} from "../live/util";
import type Database from "better-sqlite3";
import {readTranscriptWindow} from "../live";
import type {ResolvedCollectionSession} from "../collection/resolver";
import {sparseRevision} from "../collection/sparse-transcript";
import {TranscriptMiner} from "./signals";
import {storageCapacity} from "../storage-capacity";

export function indexTrack(db:Database.Database,source:ResolvedCollectionSession,atlas=false) {
  const {sourceId,sessionId,file,spec}=source;
  const revision=sparseRevision(source);
  const old=db.prepare("SELECT revision FROM tracks JOIN repeat_coverage ON track=id WHERE source=? AND session=?").pluck().get(sourceId,sessionId);
  const inspect=sourceId==="ncode" || sourceId==="claude-code";
  if (old===revision && (!atlas || db.prepare("SELECT 1 FROM atlas_tracks a JOIN tracks t ON a.track=t.id WHERE t.source=? AND t.session=? AND a.version=1").get(sourceId,sessionId)) && !needsReconciliation(db,sourceId,sessionId) && (!inspect || !db.prepare(`SELECT 1 FROM signals s JOIN tracks t ON t.id=s.track
    LEFT JOIN operation_hints h ON h.track=s.track AND h.turn=s.turn
    WHERE t.source=? AND t.session=? AND s.kind='result' AND s.callTurn IS NULL AND h.turn IS NULL LIMIT 1`).get(sourceId,sessionId))) return "reused";
  const hint=db.prepare("INSERT INTO operation_hints VALUES(?,?,?)");
  const insert=db.prepare(`INSERT INTO signals VALUES (@track,@turn,@at,@kind,@tool,@callTurn,@duration,@family,@origin,@repeatOf,@prompt,@bytes)`);
  return db.transaction(()=>{
    const miner=new TranscriptMiner();
    const repeats=new Repetition();
    const reverse=new ReversePairs();
    db.prepare("DELETE FROM tracks WHERE source=? AND session=?").run(sourceId,sessionId);
    const track=db.prepare("INSERT INTO tracks(source,session,revision,size,scanned,inherited) VALUES(?,?,?,?,?,0)").run(sourceId,sessionId,revision,source.size,Date.now()).lastInsertRowid;
    const record=atlas?capture(db,track,source.session?.project??source.project,source.session?.model):null;
    let state,byteOffset=0;
    for(let i=0;;i++) {
      if (i%32===0 && storageCapacity()?.low) throw Error("reserve");
      let window=readTranscriptWindow(file,spec.format,{fields:spec.fields,sessionId,byteOffset,state,completeOnly:true});
      // A stable JSONL file may end with a complete object and no LF.
      // Parse that record only after independently validating its syntax.
      if (window.done && window.nextByteOffset<source.size) {
        const tail=readFileLineRecords(file,window.nextByteOffset);
        try {JSON.parse(tail.next().value?.line ?? "");} catch {throw Error("unfinished");}
        finally {tail.return(undefined);}
        window=readTranscriptWindow(file,spec.format,{fields:spec.fields,sessionId,byteOffset,state});
      }
      if (window.error) throw Error("parse");
      for(const turn of window.turns) {
        const signal=miner.observe(turn);
        if(signal) {record?.(turn,signal);repeats.observe(turn,signal);reverse.observe(turn,signal);insert.run({track,...signal});}
        if (inspect && signal?.kind==="result" && !signal.callTurn && turn.record?.byteOffset!=null) {
          const reader=readFileLineRecords(file,turn.record.byteOffset);
          let shape=null;
          try {
            const raw=JSON.parse(reader.next().value?.line ?? "");
            shape=operationHint(raw,turn.tool?.callId);
          } catch { /* Unknown shapes remain unclassified. */ }
          finally {reader.return(undefined);}
          hint.run(track,signal.turn,shape);
        }
      }
      if(window.done) {
        if (window.nextByteOffset<source.size) throw Error("unfinished");
        break;
      }
      if (!window.nextState || !window.turns.length) throw Error("progress");
      byteOffset=window.nextByteOffset;
      state=window.nextState;
    }
    if (revision!==sparseRevision(source)) throw Error("changed");
    repeats.save(db,track);reverse.save(db,track);
    db.prepare("UPDATE tracks SET inherited=? WHERE id=?").run(miner.inherited,track);
    return "indexed" as const;
  })();
}
