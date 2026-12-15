import { depthReader, type Track } from "./dig";
import type { AtlasParams } from "./query";
import { retainedSources, type RetainedKind } from "../mining/store";
import type { Origin } from "./retained-read";

export function retainedKind(p: AtlasParams) {
  return p.view === "passages" &&
    (p.corpus === "tail" || p.corpus === "archive")
    ? p.corpus
    : undefined;
}
const readers = {
  archive: depthReader(retainedSources.archive.file),
  tail: depthReader(retainedSources.tail.file),
};
export function retainedIndex(kind:RetainedKind){return readers[kind].index;}
export function retainedReader(kind: RetainedKind) {
  return readers[kind]();
}
export function corpus(kind: RetainedKind, source?: string) {
  const reader = readers[kind];
  const { db } = reader();
  const tracks = new Map<number, Track>();
  const sources = new Map<string, number>();
  for (const r of db
    .prepare(
      "SELECT o.id,o.source,o.rev,o.version,o.ref FROM " +
        retainedSources[kind].from,
    )
    .iterate() as Iterable<
    Pick<Origin, "id" | "source" | "rev" | "version" | "ref">
  >) {
    sources.set(r.source, (sources.get(r.source) ?? 0) + 1);
    if (source && source !== r.source) continue;
    tracks.set(r.id, {
      id: r.id,
      ref: r.ref,
      source: r.source,
      session: r.rev,
      revision: r.rev,
      project:
        (kind === "tail" ? "Growing log" : "Archive r" + r.version) +
        " · " +
        r.rev.split(":")[1].slice(0, 10),
      model: "",
    });
  }
  return { tracks, reader, sources };
}
