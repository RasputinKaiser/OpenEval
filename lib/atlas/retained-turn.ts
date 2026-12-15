import { openMining } from "../mining/store";
import { decryptExcerpt } from "./capture";
import { redactDisplay } from "../redaction";

// Called only after the session resolver has authorized this local source.
// A link to an older revision must never land on a different turn by number.
export function retainedTurn(
  source: string,
  session: string,
  revision: string | undefined,
  turn: number,
  dbFile?: string,
) {
  if (
    !revision ||
    revision.length > 512 ||
    !Number.isSafeInteger(turn) ||
    turn < 1
  )
    return;
  let db: ReturnType<typeof openMining> | undefined;
  try {
    db = openMining(dbFile);
    const row = db
      .prepare(
        `SELECT a.track,a.turn,a.role,a.body,t.scanned
 FROM tracks t JOIN atlas_turns a ON t.id=a.track
 WHERE t.source=? AND t.session=? AND t.revision=? AND a.turn=?
 AND a.role IN ('user','assistant') AND length(a.body)<=4096`,
      )
      .get(source, session, revision, turn) as
      | {
          track: number;
          turn: number;
          role: string;
          body: Buffer;
          scanned: number;
        }
      | undefined;
    if (!row) return;
    return {
      turn,
      role: row.role,
      text: redactDisplay(decryptExcerpt(row), { secrets: true }).slice(0, 700),
    };
  } catch {
    return;
  } finally {
    db?.close();
  }
}
