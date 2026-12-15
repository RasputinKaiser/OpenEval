import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { restoreCheckpoint, persistCheckpoint } from "../live/checkpoint-store";
import { miningFile } from "../mining/store";
import { cacheToken } from "./capture";
import type { chronicle } from "./biography";
import type { Track, depthReader } from "./dig";
import type { Trace } from "./genealogy";

type Book = ReturnType<typeof chronicle>;
type Entry = { key: string; book: Book };
export type BiographyStore = ReturnType<typeof biographyStore>;

// A book depends on its project's current members, their excerpts, deep
// coverage, linked action results and assistant attribution. Other projects
// can change independently. Never key on a path or a display name alone.
export function biographyStore(
  db: Database.Database,
  tracks: Map<number, Track>,
  reader: ReturnType<typeof depthReader>,
) {
  return (
    group: string,
    name: string,
    chosen: (id: number) => boolean,
    turns: Trace[],
    month?: string,
  ) => {
    if (!group || db.name !== miningFile) return;
    try {
      const state = reader();
      const current = () => reader().stamp === state.stamp;
      const hash = createHash("sha256");
      const add = (v: unknown) => hash.update(JSON.stringify(v) + "\n");
      add(["biography-v2", group, name, month]);
      const coverage = state.db
        .prepare("SELECT n,short FROM coverage WHERE rev=?")
        .raw();
      const chunks = state.db
        .prepare(
          "SELECT seq,hex(substr(body,1,28)),length(body) FROM chunks WHERE rev=? ORDER BY seq",
        )
        .raw();
      // Both mining writers replace signals in the transaction that creates
      // each track. The scan receipt distinguishes re-mining the same revision.
      const receipt = db
        .prepare("SELECT scanned,size,inherited FROM tracks WHERE id=?")
        .raw();
      const excerpts = db
        .prepare(
          "SELECT turn,hex(substr(body,1,28)) FROM atlas_turns WHERE track=? ORDER BY turn",
        )
        .raw();
      let count = 0;
      for (const track of tracks.values()) {
        if (!chosen(track.id)) continue;
        count++;
        add(track);
        add(coverage.get(track.revision) ?? null);
        for (const row of chunks.iterate(track.revision)) add(row);
        add(receipt.get(track.id) ?? null);
        for (const row of excerpts.iterate(track.id)) add(row);
      }
      if (!count) return;
      for (const t of turns)
        if (chosen(t.track)) add([t.turn, t.track, t.at, t.role, t.tags]);
      const key = cacheToken(hash.digest("hex"));
      // Bound footprint even when browsing thousands of repositories.
      const slot =
        "biography-v1/" +
        (parseInt(cacheToken(group + "/" + (month ?? "")).slice(0, 4), 16) %
          24);
      const old = restoreCheckpoint(slot, "view") as Entry | undefined;
      return {
        book: old?.key === key && current() ? old.book : undefined,
        save(book: Book) {
          try {
            if (
              current() &&
              Buffer.byteLength(JSON.stringify(book)) <= 2 * 1024 ** 2
            )
              persistCheckpoint(slot, { key, book }, "view");
          } catch {
            /* The freshly computed narrative remains usable. */
          }
        },
      };
    } catch {
      return;
    }
  };
}
