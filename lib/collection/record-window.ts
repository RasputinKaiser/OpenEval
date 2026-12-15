import { createHash, type Hash } from "node:crypto";
import fs from "node:fs";
import { persistCheckpoint, restoreCheckpoint } from "../live/checkpoint-store";
import type { TranscriptWindowResult } from "../live/transcript";
import type { TranscriptCursorPayload } from "./transcript-cursor";

export type Prefix = {
  identity: string;
  revision: string;
  end: number;
  digest: string;
  closed: boolean;
};
type Point = {
  byteOffset: number;
  recordIndex: number;
  expandedOffset: number;
};
type Points = { start: number; points: (Point | null)[] };
// Only a hash state is retained. Continuing the same immutable revision costs
// one window of I/O. Growth requires verification from the first byte.
const rolling = new Map<string, { end: number; hash: Hash }>();
export function prefixProof(
  file: string,
  revision: string,
  end: number,
): Prefix {
  const stat = fs.statSync(file, { bigint: true });
  if (!Number.isSafeInteger(end) || end < 0 || BigInt(end) > stat.size)
    throw Error("Invalid source boundary");
  const prior = rolling.get(revision);
  const reuse = prior && prior.end <= end ? prior : undefined;
  const hash = reuse?.hash.copy() ?? createHash("sha256");
  const fd = fs.openSync(file, "r");
  const bytes = Buffer.allocUnsafe(Math.max(1, Math.min(256 * 1024, end)));
  try {
    let at = reuse?.end ?? 0;
    while (at < end) {
      const size = fs.readSync(
        fd,
        bytes,
        0,
        Math.min(end - at, bytes.length),
        at,
      );
      if (!size) throw Error("Source changed");
      hash.update(bytes.subarray(0, size));
      at += size;
    }
    const closed =
      !end || (fs.readSync(fd, bytes, 0, 1, end - 1) === 1 && bytes[0] === 10);
    rolling.delete(revision);
    if (rolling.size >= 8) rolling.delete(rolling.keys().next().value!);
    rolling.set(revision, { end, hash });
    return {
      identity: [stat.dev, stat.ino, stat.birthtimeNs].join("/"),
      revision,
      end,
      closed,
      digest: hash.copy().digest("hex"),
    };
  } finally {
    fs.closeSync(fd);
  }
}
export function canContinue(
  file: string,
  revision: string,
  prior: Prefix,
  oldSize: number,
  size: number,
) {
  if (prior.revision === revision) return size === oldSize;
  if (size <= oldSize || !prior.closed) return false;
  const fresh = prefixProof(file, revision, prior.end);
  return fresh.identity === prior.identity && fresh.digest === prior.digest;
}
function key(proof: Prefix, start: number) {
  return JSON.stringify([
    "reader-blocks-v1",
    proof.revision,
    proof.digest,
    start,
  ]);
}
export function indexWindow(window: TranscriptWindowResult, proof: Prefix) {
  const points = window.turns.map((t) =>
    t.record?.byteOffset == null
      ? null
      : {
          byteOffset: t.record.byteOffset,
          recordIndex: t.record.index - 1,
          expandedOffset: t.record.expansion,
        },
  );
  const start = window.offset;
  if (points.length)
    persistCheckpoint(key(proof, start), { start, points }, "blocks");
}
export function detailPoint(cursor: TranscriptCursorPayload, index: number) {
  const { proof, state } = cursor;
  if (!proof || index < state.semanticTurns) return;
  const block = restoreCheckpoint(key(proof, state.semanticTurns), "blocks") as
    Points | undefined;
  if (block?.start !== state.semanticTurns) return;
  const point = block.points[index - block.start];
  if (
    !point ||
    point.byteOffset < cursor.byteOffset ||
    point.byteOffset >= proof.end
  )
    return;
  return {
    byteOffset: point.byteOffset,
    state: {
      calls: [],
      recordIndex: point.recordIndex,
      expandedOffset: point.expandedOffset,
      semanticTurns: index,
    },
    singleRecord: true,
  };
}
