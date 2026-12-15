import type { CollectionSourceSpec, LiveSession } from "../live/types";
import { restoreCheckpoint, persistCheckpoint } from "../live/checkpoint-store";
import { createHash } from "node:crypto";
type Item = { identity: string; project: string; session: LiveSession };
type Stats = { fileHits: number; fileReads: number; fileWrites: number };
// A parsed file is independent of the report, retention limit and filters.
export function journalKey(
  spec: CollectionSourceSpec,
  roots: string[],
  epoch: string,
) {
  return JSON.stringify(["source-files-v2", spec, roots, epoch]);
}
export function fileJournal(
  key: string,
  identities: Map<string, string>,
  stats: Stats,
) {
  const groups = new Map<number, Map<string, Item>>();
  const changed = new Set<number>();
  function shard(file: string) {
    const n = createHash("sha256").update(file).digest()[0] % 8;
    let bucket = groups.get(n);
    if (!bucket) {
      bucket =
        (restoreCheckpoint(key + "/" + n, "view") as
          Map<string, Item> | undefined) ?? new Map<string, Item>();
      groups.set(n, bucket);
    }
    return { n, bucket };
  }
  return {
    resolve(
      file: string,
      project: string,
      force: boolean,
      parse: (reparse: boolean) => LiveSession | null,
    ) {
      const { n, bucket } = shard(file),
        old = bucket.get(file),
        identity = identities.get(file);
      if (
        !force &&
        identity &&
        old?.identity === identity &&
        old.project === project
      ) {
        stats.fileHits++;
        return {
          ...old.session,
          staleMs: Math.max(0, Date.now() - old.session.lastEventAt),
        };
      }
      const sameTuple =
        old &&
        identity &&
        identity.split(":").slice(0, 2).join(":") ===
          old.identity.split(":").slice(0, 2).join(":");
      stats.fileReads++;
      const session = parse(force || !!sameTuple);
      if (session && identity) {
        bucket.set(file, { identity, project, session });
        changed.add(n);
      } else if (bucket.delete(file)) changed.add(n);
      return session;
    },
    flush() {
      for (const [n, bucket] of groups) {
        for (const file of bucket.keys())
          if (!identities.has(file)) {
            bucket.delete(file);
            changed.add(n);
          }
        if (changed.has(n) && persistCheckpoint(key + "/" + n, bucket, "view"))
          stats.fileWrites++;
      }
    },
  };
}
