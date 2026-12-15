import Database from "better-sqlite3";
import { chmodSync } from "node:fs";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { miningFile } from "../mining/store";
import { storageCapacity } from "../storage-capacity";
import { cacheToken, encrypt, decrypt } from "./capture";
import type { Frame } from "./history-index";

// Reuse only a contiguous first-parent suffix verified against the live graph.
// A merge can reach the old tip through a second parent, so ancestry alone
// is insufficient. Rebase, truncation and shallow-clone changes rebuild.
export function historyStore(
  root: string,
  chain: string[],
  load: (count: number) => Frame[],
  file = miningFile + ".git-history",
) {
  let db: Database.Database | undefined;
  let key = "",
    suffix: Frame[] = [];
  try {
    if (!storageCapacity()?.low) {
      key = cacheToken("git-history-1/" + root);
      db = new Database(file, { timeout: 120 });
      chmodSync(file, 0o600);
      db.exec(
        "CREATE TABLE IF NOT EXISTS histories (id TEXT UNIQUE,body BLOB NOT NULL)",
      );
      const body = db
        .prepare("SELECT body FROM histories WHERE id=?")
        .pluck()
        .get(key) as Buffer | undefined;
      if (body) {
        const stored: Frame[] = JSON.parse(
          inflateRawSync(Buffer.from(decrypt(body, key), "base64"), {
            maxOutputLength: 40000000,
          }).toString(),
        );
        const offset = chain.indexOf(stored[0].sha);
        if (
          offset >= 0 &&
          chain.slice(offset).every((sha, i) => stored[i]?.sha === sha)
        )
          suffix = stored.slice(0, chain.length - offset);
      }
    }
  } catch {
    /* Missing key, corrupt cache or locked SQLite. Read from Git. */
  }
  try {
    const n = chain.length - suffix.length;
    if (!n) return suffix;
    const all = load(n).concat(suffix);
    if (all.length !== chain.length || all.some((f, i) => f.sha !== chain[i]))
      throw Error("History changed while reading");
    if (db && key)
      try {
        const json = JSON.stringify(all);
        if (Buffer.byteLength(json) < 40000000) {
          const value = encrypt(
            deflateRawSync(json, { level: 3 }).toString("base64"),
            key,
          );
          db.transaction(() => {
            db!
              .prepare("INSERT OR REPLACE INTO histories VALUES(?,?)")
              .run(key, value);
            db!.exec(
              "DELETE FROM histories WHERE rowid IN (SELECT rowid FROM histories ORDER BY rowid DESC LIMIT -1 OFFSET 12)",
            );
          })();
        }
      } catch {
        /* Live results remain available. */
      }
    return all;
  } finally {
    db?.close();
  }
}
