import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";
import {ROOT} from "../config";

export const miningFile=path.join(ROOT,"data","mining","events.db");
// Search, ingestion and diagnostics must agree on both the file and
// which generations are current. Older tail links remain directly readable.
export const retainedSources = {
  archive: {file:miningFile+".retained", from:"origins o"},
  tail: {file:miningFile+".retained.tails", from:"origins o JOIN tails t ON t.rev=o.rev"},
} as const;
export type RetainedKind=keyof typeof retainedSources;
export function openMining(file=miningFile,write=false) {
  if (write) fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const db=new Database(file,{readonly:!write,timeout:2000});
  if (write) {
    db.pragma("journal_mode=WAL");
    db.pragma("foreign_keys=ON");
    db.exec(`
      CREATE TABLE IF NOT EXISTS tracks(
        id INTEGER PRIMARY KEY,source TEXT NOT NULL,session TEXT NOT NULL,revision TEXT NOT NULL,
        size INTEGER NOT NULL,scanned INTEGER NOT NULL,inherited INTEGER NOT NULL,
        UNIQUE(source,session));
      CREATE TABLE IF NOT EXISTS atlas_tracks(track INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,project TEXT,model TEXT,version INTEGER);
      CREATE TABLE IF NOT EXISTS atlas_turns(track INTEGER REFERENCES tracks(id) ON DELETE CASCADE,turn INTEGER,role TEXT,tags TEXT,body BLOB,vector BLOB,PRIMARY KEY(track,turn)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS signals(
        track INTEGER REFERENCES tracks(id) ON DELETE CASCADE,turn INTEGER,at INTEGER,kind TEXT,tool TEXT,
        callTurn INTEGER,duration INTEGER,family TEXT,origin TEXT,repeatOf INTEGER,prompt INTEGER,bytes INTEGER,
        PRIMARY KEY(track,turn)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS mining_results ON signals(kind,tool,family);
      CREATE TABLE IF NOT EXISTS repeat_coverage(track INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS repeated_calls(track INTEGER REFERENCES tracks(id) ON DELETE CASCADE,turn INTEGER,prior INTEGER,same INTEGER,PRIMARY KEY(track,turn)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS reconciliation(track INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS reverse_pairs(
        track INTEGER REFERENCES tracks(id) ON DELETE CASCADE,turn INTEGER,later INTEGER,name TEXT,
        PRIMARY KEY(track,turn)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS operation_hints(
        track INTEGER REFERENCES tracks(id) ON DELETE CASCADE,turn INTEGER,hint TEXT,
        PRIMARY KEY(track,turn)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS last_scan(id INTEGER PRIMARY KEY,body TEXT);
    `);
  }
  return db;
}
