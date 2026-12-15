import fs from "node:fs";
import { createHash } from "node:crypto";

export interface JudgeTranscriptRevision { mtimeMs: number; sizeBytes: number; contentFingerprint: string }

/** Bounded rewrite guard: all bytes for small files, head/middle/tail for large files. */
export function judgeTranscriptRevision(file: string): JudgeTranscriptRevision {
  const stat = fs.statSync(file);
  const fd = fs.openSync(file, "r");
  const hash = createHash("sha256");
  const span = 4096;
  try {
    const positions = stat.size <= span * 3 ? [0] : [0, Math.floor((stat.size - span) / 2), stat.size - span];
    const buffer = Buffer.alloc(Math.min(stat.size, stat.size <= span * 3 ? span * 3 : span));
    for (const position of positions) hash.update(buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, position)));
    return { mtimeMs: stat.mtimeMs, sizeBytes: stat.size, contentFingerprint: hash.digest("hex") };
  } finally { fs.closeSync(fd); }
}

export function judgeRevisionMatches(file: string, receipt: { mtimeMs: number; sizeBytes?: number; contentFingerprint?: string }): boolean {
  if (receipt.mtimeMs <= 0 && receipt.sizeBytes === undefined && !receipt.contentFingerprint) return true;
  try {
    const stat = fs.statSync(file);
    if (stat.mtimeMs !== receipt.mtimeMs || (receipt.sizeBytes !== undefined && stat.size !== receipt.sizeBytes)) return false;
    return !receipt.contentFingerprint || judgeTranscriptRevision(file).contentFingerprint === receipt.contentFingerprint;
  } catch { return false; }
}
