import Database from "better-sqlite3";
import { chmodSync } from "node:fs";
import { release } from "node:os";
import { miningFile } from "../mining/store";
import { storageCapacity } from "../storage-capacity";
import { encrypt, decrypt, cacheToken } from "./capture";
import { sourceVectors } from "./semantic";

// The file inventory is fresh on every search. Content addressing shares
// unchanged sections across queries, renames and independent reader processes.
export function codeVectors(
  query: string,
  sections: string[],
  encode = sourceVectors,
  file = miningFile + ".code-vectors",
) {
  const fallback = () => ({
    vectors: encode([query, ...sections]),
    reused: 0,
    stored: 0,
  });
  if (storageCapacity()?.low) return fallback();
  let db: Database.Database | undefined;
  const vectors: Buffer[] = [];
  const missing = new Map<string, number[]>();
  const version = "code-sections-v1/" + release() + "/";
  let reused = 0,
    stored = 0;
  try {
    try {
      db = new Database(file, { timeout: 150 });
      chmodSync(file, 0o600);
      db.exec(
        "CREATE TABLE IF NOT EXISTS vectors (id TEXT UNIQUE, body BLOB NOT NULL)",
      );
      const get = db.prepare("SELECT body FROM vectors WHERE id=?").pluck();
      sections.forEach((text, i) => {
        const key = cacheToken(version + text);
        const body = get.get(key) as Buffer | undefined;
        if (body)
          try {
            const v = Buffer.from(decrypt(body, key), "base64");
            if (v.length === 300 || !v.length) {
              vectors[i + 1] = v;
              reused++;
              return;
            }
          } catch {
            /* Rebuild corrupt entries. */
          }
        const indices = missing.get(key) ?? [];
        indices.push(i + 1);
        missing.set(key, indices);
      });
    } catch {
      return fallback();
    }
    const generated = encode([
      query,
      ...[...missing.values()].map((ids) => sections[ids[0] - 1]),
    ]);
    if (generated.length !== missing.size + 1)
      throw Error("Incomplete code embedding batch");
    vectors[0] = generated[0];
    let cursor = 1;
    for (const ids of missing.values()) {
      const v = generated[cursor++];
      for (const i of ids) vectors[i] = v;
    }
    if (missing.size)
      try {
        const put = db.prepare("INSERT OR REPLACE INTO vectors VALUES(?,?)");
        db.transaction(() => {
          for (const [key, ids] of missing)
            put.run(key, encrypt(vectors[ids[0]].toString("base64"), key));
          db!.exec(
            "DELETE FROM vectors WHERE rowid IN (SELECT rowid FROM vectors ORDER BY rowid DESC LIMIT -1 OFFSET 24000)",
          );
        })();
        stored = missing.size;
      } catch {
        /* Search still uses this batch. */
      }
    return { vectors, reused, stored };
  } finally {
    db?.close();
  }
}
