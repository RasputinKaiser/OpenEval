import Database from "better-sqlite3";
import { chmodSync } from "node:fs";
import { release } from "node:os";
import { miningFile } from "../mining/store";
import { storageCapacity } from "../storage-capacity";
import { encrypt, decrypt, cacheToken } from "./capture";

// Store only derived vectors for ranked passages. Queries never enter this DB.
export async function scoreBatch(
  texts: string[],
  batch: (texts: string[]) => Promise<Buffer[]>,
) {
  if (texts.length < 2 || storageCapacity()?.low) return batch(texts);
  let db: Database.Database | undefined;
  const result: Buffer[] = [];
  const keys: string[] = [];
  const todo = [0];
  try {
    try {
      const file = miningFile + ".sentences";
      db = new Database(file, { timeout: 100 });
      chmodSync(file, 0o600);
      db.exec(
        "CREATE TABLE IF NOT EXISTS scores (id TEXT UNIQUE,body BLOB NOT NULL)",
      );
      const get = db.prepare("SELECT body FROM scores WHERE id=?").pluck();
      const version = "atlas-sentence-v1/" + release() + "/";
      for (let i = 1; i < texts.length; i++) {
        const key = (keys[i] = cacheToken(version + texts[i].slice(0, 700)));
        const body = get.get(key) as Buffer | undefined;
        if (body)
          try {
            const v = Buffer.from(decrypt(body, key), "base64");
            if (v.length === 512) {
              result[i] = v;
              continue;
            }
          } catch {
            /* Regenerate an unreadable entry. */
          }
        todo.push(i);
      }
    } catch {
      return batch(texts);
    }
    const generated = await batch(todo.map((i) => texts[i]));
    if (generated.length !== todo.length) throw Error("Incomplete score batch");
    todo.forEach((index, j) => (result[index] = generated[j]));
    if (todo.length > 1)
      try {
        const put = db.prepare(
          "INSERT OR REPLACE INTO scores(id,body) VALUES(?,?)",
        );
        db.transaction(() => {
          for (const i of todo)
            if (i && result[i].length === 512)
              put.run(keys[i], encrypt(result[i].toString("base64"), keys[i]));
          db!.exec(
            "DELETE FROM scores WHERE rowid IN (SELECT rowid FROM scores ORDER BY rowid DESC LIMIT -1 OFFSET 4096)",
          );
        })();
      } catch {
        /* Optional acceleration must not affect ranking. */
      }
    return result;
  } finally {
    db?.close();
  }
}
