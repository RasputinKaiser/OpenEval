import { blockProof, verifiedPrefix } from "./prefix-proof";
import fs from "node:fs";
import { serialize, deserialize } from "node:v8";
import { readFileLineRecords } from "./util";
import type { LiveSession } from "./types";

import {
  checkpointStats,
  persistCheckpoint,
  restoreCheckpoint,
} from "./checkpoint-store";
let persistent = false;
export function enablePersistentCheckpoints() {
  persistent = true;
}
export interface ParseCheckpoint {
  state?: unknown;
  capture: (state: unknown) => void;
}
type Parser = (
  file: string,
  lines: Iterable<string>,
  bytes: number,
  project: string,
  mtime: number,
  checkpoint?: ParseCheckpoint,
) => LiveSession | null;
interface Entry {
  size: number;
  digest: string;
  state: Buffer;
  mtime: number;
  identity: string;
}
const entries = new Map<string, Entry>();
const MAX_BYTES = 32 * 1024 * 1024;
let retained = 0;

function drop(key: string) {
  retained -= entries.get(key)?.state.length ?? 0;
  entries.delete(key);
}

export function parseGrowingFile(
  parser: Parser,
  file: string,
  project: string,
  size: number,
  mtime: number,
  context: string,
  force: boolean,
) {
  const key = JSON.stringify([file, project, context]);
  const memory = entries.get(key);
  const old: Entry | undefined =
    memory ?? (persistent && !force ? restoreCheckpoint(key) : undefined);
  drop(key);
  const stat = fs.statSync(file);
  const identity = [stat.dev, stat.ino].join("/");
  const candidate =
    !force &&
    old &&
    old.identity === identity &&
    old.size < size &&
    old.mtime <= mtime
      ? old
      : null;
  // Check every prefix byte, including the middle. A head/tail probe cannot
  // distinguish a genuine append from a rewrite followed by an append.
  const hash =
    candidate && verifiedPrefix(file, candidate.size, candidate.digest);
  const resume = hash ? candidate : null;
  if (resume && !memory) checkpointStats.restored++;
  let state: Buffer | undefined;
  const checkpoint: ParseCheckpoint = {
    state: resume ? deserialize(resume.state) : undefined,
    capture(value) {
      const buffer = serialize(value);
      if (buffer.length <= MAX_BYTES / 4) state = buffer;
    },
  };
  // Digest exactly the bytes the parser consumed. File-provider metadata
  // changes can touch ctime during an otherwise unchanged read.
  const digest = hash ?? blockProof();
  let consumed = resume?.size ?? 0;
  let terminated = false;
  function* lines() {
    for (const record of readFileLineRecords(file, consumed, false, (chunk) => {
      digest.update(chunk);
      consumed += chunk.length;
      terminated = chunk[chunk.length - 1] === 10;
    }))
      yield record.line;
  }
  const result = parser(file, lines(), size, project, mtime, checkpoint);
  if (result && state) {
    const end = fs.statSync(file);
    if (
      terminated &&
      consumed === size &&
      stat.mtimeMs === end.mtimeMs &&
      stat.size === size &&
      end.size === size &&
      stat.ino === end.ino &&
      stat.dev === end.dev
    ) {
      while (retained + state.length > MAX_BYTES || entries.size >= 128)
        drop(entries.keys().next().value!);
      entries.set(key, {
        size,
        state,
        digest: digest.value(),
        identity,
        mtime,
      });
      retained += state.length;
      if (persistent) persistCheckpoint(key, entries.get(key));
    }
  }
  return result;
}
