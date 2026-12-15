import { createHash } from "node:crypto";
import { release } from "node:os";
import { cacheToken } from "./capture";
import { nativeRank, scoreBlock } from "./rank";
import { persistCheckpoint, restoreCheckpoint } from "../live/checkpoint-store";

type Fragment = Float64Array;
type Store = { token: string; parts: Map<string, Fragment>; at: number };
export const fragmentStats = { rescored: 0, reused: 0 };
const maxBytes = 1950 * 1024;

// The byte digest covers turn coordinates and vector contents. Reapply the
// current track IDs, role, time and automation filters *after* reading scores.
export function fragmentScores(file: string, q: Buffer, enabled = true) {
  let token = "";
  let previous: Map<string, Fragment> | undefined;
  if (enabled && file && file !== ":memory:")
    try {
      token = cacheToken(
        JSON.stringify([
          "fragments-v2",
          release(),
          nativeRank,
          file,
          createHash("sha256").update(q).digest("hex"),
        ]),
      );
      const found = restoreCheckpoint(token, "scores") as Store | undefined;
      if (
        found?.token === token &&
        found.parts instanceof Map &&
        found.at <= Date.now() &&
        Date.now() - found.at < 86400000
      )
        previous = found.parts;
    } catch {
      /* An optional cache miss leaves scoring available. */
    }
  const next = new Map<string, Fragment>();
  let size = 0,
    changed = false;
  function score(
    block: Buffer,
    accept: (offset: number, score: number) => void,
  ) {
    const n = Math.floor(block.length / 308);
    const hash = token
      ? createHash("sha256").update(block).digest("base64")
      : "";
    // Preserve native double precision. Flat scores are cheaper than
    // allocating position/score pairs for frequent, broad matches.
    const saved = previous?.get(hash);
    const raw = saved?.length === n ? saved : scoreBlock(block, q);
    if (raw === saved) fragmentStats.reused += n;
    else fragmentStats.rescored += n;
    for (let j = 0; j < raw.length; j++) if (raw[j] >= 0.42) accept(j, raw[j]);
    if (
      token &&
      !next.has(hash) &&
      size + raw.byteLength + 64 <= maxBytes &&
      next.size < 16000
    ) {
      size += raw.byteLength + 64;
      if (raw !== saved) changed = true;
      next.set(hash, raw);
    }
    return raw.length;
  }
  return {
    score,
    save() {
      if (changed && token && next.size && size <= maxBytes)
        persistCheckpoint(
          token,
          { token, parts: next, at: Date.now() },
          "scores",
        );
    },
  };
}
