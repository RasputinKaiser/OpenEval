import { archiveBatch } from "./retained-index";
import { ROOT } from "../config";
import path from "node:path";
import { catchUp } from "./tails";
import { refreshDepth } from "./incremental";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { indexHermes } from "../mining/hermes";
import { openMining } from "../mining/store";
import { allCollectionSources, defToSpec } from "../collection/sources";
import { collectSourceFiles } from "../live/scan";
import { storageCapacity } from "../storage-capacity";
import { updateVectors } from "./vector";

const catalog = path.join(
  ROOT,
  "data",
  "transcript-archive",
  "v1",
  "catalog.jsonl",
);
function catalogStamp() {
  const s = fs.statSync(catalog, { bigint: true, throwIfNoEntry: false });
  return s ? [s.ino, s.size, s.ctimeNs].join("/") : "";
}
export function ledgerStamp() {
  const entries = allCollectionSources()
    .filter((s) => s.parseable && s.id !== "ncode")
    .map((s) => {
      const { files, scanWarnings } = collectSourceFiles(defToSpec(s));
      if (!s.format.endsWith("-sqlite"))
        return [
          s.id,
          scanWarnings.length,
          files
            .filter((f) => f.file.endsWith(".jsonl"))
            .map((f) => [f.file, f.size, f.mtime]),
        ];
      return [
        s.id,
        scanWarnings.length,
        ...files
          .map((f) => f.file)
          .sort()
          .map((file) => [
            file,
            ...[file, file + "-wal"].map((p) => {
              const stat = fs.statSync(p, {
                bigint: true,
                throwIfNoEntry: false,
              });
              return stat
                ? [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("/")
                : "";
            }),
          ]),
      ];
    });
  return createHash("sha256")
    .update(JSON.stringify([entries, catalogStamp()]))
    .digest("hex");
}
export async function syncLedger(previous?: string) {
  if (storageCapacity()?.low) return { status: "low space", stamp: undefined };
  const stamp = ledgerStamp();
  if (stamp === previous) return { status: "current", stamp };
  const db = openMining(undefined, true);
  try {
    const result = indexHermes(db, true);
    db.prepare("INSERT OR REPLACE INTO last_scan VALUES(2,?)").run(
      JSON.stringify({ ...result, at: Date.now() }),
    );
    const depth =
      process.env.OPENEVAL_DEPTH_SYNC === "0" ? undefined : refreshDepth(true);
    const tails = depth ? catchUp(24 * 1024 ** 2) : undefined;
    const marker = catalogStamp();
    let archivePending = false;
    if (depth && marker) {
      db.exec(
        "CREATE TABLE IF NOT EXISTS archive_progress(id INTEGER PRIMARY KEY,stamp TEXT)",
      );
      if (
        db
          .prepare("SELECT stamp FROM archive_progress WHERE id=1")
          .pluck()
          .get() !== marker
      ) {
        const batch = await archiveBatch(128 * 1024 ** 2, 100);
        archivePending =
          !!batch.failed ||
          batch.processed === 100 ||
          (!!batch.processed &&
            batch.processed + batch.reused < batch.eligible);
        if (!archivePending && marker === catalogStamp())
          db.prepare("INSERT OR REPLACE INTO archive_progress VALUES(1,?)").run(
            marker,
          );
      }
    }
    const vectors = await updateVectors(db, 128);
    const changed = stamp !== ledgerStamp();
    return {
      depth,
      tails,
      status:
        result.failed || depth?.failed || tails?.failed
          ? "partial"
          : changed
            ? "changed during scan"
            : "current",
      result,
      vectors,
      stamp:
        archivePending ||
        result.failed ||
        tails?.failed ||
        tails?.pending ||
        depth?.failed ||
        depth?.deferred ||
        depth?.coordinates === 160 ||
        depth?.turnMaps === 40 ||
        depth?.filters === 256 ||
        depth?.embeddings === 40 ||
        changed ||
        vectors >= 128
          ? undefined
          : stamp,
    };
  } finally {
    db.close();
  }
}
