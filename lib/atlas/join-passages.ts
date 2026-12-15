import { withDirectoryIndex } from "../live/directory-index";
import fs from "node:fs";
import { retainedSources } from "../mining/store";
import { logRef, logSession } from "./log-identity";
import { collectSourceFiles } from "../live/scan";
import { allCollectionSources, defToSpec } from "../collection/sources";
import { corpus } from "./corpus";
import type { Track } from "./dig";
import type { Trace } from "./genealogy";
import type { AtlasParams } from "./query";
import { transcriptHref } from "../transcript-location";

export function hasGrowingIndex() {
  return !!fs
    .statSync(retainedSources.tail.file, { throwIfNoEntry: false })
    ?.isFile();
}
export function growingTracks(live: Map<number, Track>, p: AtlasParams) {
  const { tracks, reader } = corpus("tail", p.source);
  const bySession = new Map(
    [...live.values()].map((t) => [JSON.stringify([t.source, t.session]), t]),
  );
  const refs = new Map<string, Track>();
  const needed = new Set([...tracks.values()].map((t) => t.source));
  const sources = allCollectionSources().filter(
    (s) =>
      needed.has(s.id) &&
      ["codex-sessions", "claude-projects"].includes(s.format),
  );
  // Preserve exact file identity while reusing unchanged directory listings.
  if (sources.length)
    withDirectoryIndex(JSON.stringify(["atlas-join", sources]), () => {
      for (const source of sources) {
        for (const { file } of collectSourceFiles(defToSpec(source)).files) {
          const session = logSession(file, source.format);
          if (!session) continue;
          const found = bySession.get(JSON.stringify([source.id, session]));
          if (found) refs.set(logRef(file, source.id, session), found);
        }
      }
    });
  const paired = new Map<number, Track>();
  for (const [id, t] of tracks) {
    const match = t.ref && refs.get(t.ref);
    if (match) {
      paired.set(id, match);
      t.project = match.project;
      t.model = match.model;
    } else if (p.project || p.model) tracks.delete(id);
  }
  return { tracks, reader, paired };
}
export function mergePassages(
  live: Trace[],
  tails: Trace[],
  tracks: Map<number, Track>,
  paired: Map<number, Track>,
) {
  const key = (t: Trace) =>
    JSON.stringify([t.track, t.turn, t.at, t.role, t.proof]);
  const seen = new Map(live.map((t, i) => [key(t), i]));
  let duplicates = 0;
  for (const hit of tails) {
    const t = tracks.get(hit.track)!;
    const pair = paired.get(hit.track);
    const row = {
      ...hit,
      track: pair?.id ?? -hit.track,
      href: transcriptHref({
        kind: "retained",
        rev: t.revision,
        turn: hit.turn,
        offset: hit.offset ?? 0,
      }),
    };
    const prior = pair && hit.proof ? seen.get(key(row)) : undefined;
    if (prior === undefined) live.push(row);
    else {
      duplicates++;
      if (live[prior].similarity != null && row.similarity == null)
        live[prior] = row;
    }
  }
  return duplicates;
}
