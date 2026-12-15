import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../config";
import type { TranscriptCursorState } from "../live/types";
import type { ReplayEvent } from "./types";

export interface ReplayRow {
  sourceId: string; sessionId: string; generation: string; file: string; format: string;
  descriptor: string; parserVersion: number; identity: string; signature: string;
  title: string; offset: number; state?: TranscriptCursorState; count: number;
  done: boolean; digest: string; pendingDigest?: string; snapshotCount: number; snapshotLastId?: number; rawAvailable: boolean;
  changed: boolean; sourceBytes: number; lastIndexedAt: number;
  firstAt: number | null; lastAt: number | null; timingReliable: boolean;
}
let database: Database.Database | undefined;
export function replayDb(): Database.Database {
  if (database) return database;
  const file = path.join(ROOT, "data", "replay.db");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.exec(`CREATE TABLE IF NOT EXISTS replay_sessions (source TEXT NOT NULL, session TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(source, session));
    CREATE TABLE IF NOT EXISTS replay_events (source TEXT NOT NULL, session TEXT NOT NULL, generation TEXT NOT NULL, sequence INTEGER NOT NULL,
    id TEXT NOT NULL, kind TEXT NOT NULL, at REAL, label TEXT NOT NULL, preview TEXT NOT NULL, call_id TEXT, phase TEXT, pair_id TEXT, body TEXT NOT NULL,
    PRIMARY KEY(source, session, generation, sequence));
    CREATE INDEX IF NOT EXISTS replay_event_id ON replay_events(source, session, generation, id);
    CREATE INDEX IF NOT EXISTS replay_event_kind ON replay_events(source, session, generation, kind, sequence);
    CREATE INDEX IF NOT EXISTS replay_pair ON replay_events(source, session, generation, call_id, phase, sequence);`);
  database = db;
  return db;
}
export function loadReplay(source: string, session: string): ReplayRow | undefined {
  const row = replayDb().prepare("SELECT body FROM replay_sessions WHERE source=? AND session=?").get(source, session) as { body: string } | undefined;
  return row ? JSON.parse(row.body) as ReplayRow : undefined;
}
export function saveReplay(row: ReplayRow): void {
  replayDb().prepare("INSERT OR REPLACE INTO replay_sessions VALUES(?,?,?)").run(row.sourceId, row.sessionId, JSON.stringify(row));
}
export function decodeEvent(row: { body: string; pair_id?: string | null }): ReplayEvent {
  return { ...JSON.parse(row.body), ...(row.pair_id ? { pairId: row.pair_id } : {}) };
}
export function closeReplayDb(): void { database?.close(); database = undefined; }
