import type Database from "better-sqlite3";
import { decryptExcerpt } from "./capture";
import { redactDisplay } from "../redaction";

type Row = {
  track: number;
  turn: number;
  at: number;
  role: string;
  body: Buffer;
};
// Only a matching historical revision can supply context. Indexed prompts can
// be thousands of tool calls apart, so pagination uses actual neighboring IDs.
export function indexedWindow(
  db: Database.Database,
  source: string,
  session: string,
  revision: string,
  turn: number,
) {
  return db.transaction(() => {
    const track = db
      .prepare(
        "SELECT id FROM tracks WHERE source=? AND session=? AND revision=?",
      )
      .pluck()
      .get(source, session, revision) as number | undefined;
    if (track == null) return;
    const select =
      "SELECT a.track,a.turn,a.role,a.body,s.at FROM atlas_turns a JOIN signals s ON s.track=a.track AND s.turn=a.turn WHERE a.track=? AND a.turn";
    const before = db
      .prepare(select + " < ? ORDER BY a.turn DESC LIMIT 21")
      .all(track, turn) as Row[];
    const after = db
      .prepare(select + " >= ? ORDER BY a.turn LIMIT 22")
      .all(track, turn) as Row[];
    const tool =
      after[0]?.turn === turn
        ? undefined
        : (db
            .prepare(
              "SELECT at,tool,callTurn,origin,family FROM signals WHERE track=? AND turn=? AND kind='result' AND callTurn IS NOT NULL",
            )
            .get(track, turn) as
            | {
                at: number;
                tool: string;
                callTurn: number;
                origin: string | null;
                family: string | null;
              }
            | undefined);
    if (after[0]?.turn !== turn && !tool) return;
    const previous = before[20]?.turn ?? null,
      next = after[21]?.turn ?? null;
    const turns = [...before.slice(0, 20).reverse(), ...after.slice(0, 21)].map(
      (r) => ({
        num: r.turn,
        role: r.role,
        at: r.at,
        text: redactDisplay(decryptExcerpt(r), { secrets: true }),
      }),
    );
    if (tool) {
      const lines = [
        "Indexed tool metadata only. Original output is not included.",
        "Tool · " + (tool.tool || "unknown"),
        "Call · " + tool.callTurn,
        "Status source · " + (tool.origin || "unknown"),
        "Error flag · " + (tool.family || "none recorded"),
      ];
      turns.splice(Math.min(before.length, 20), 0, {
        num: turn,
        role: "tool",
        at: tool.at,
        text: redactDisplay(lines.join("\n"), { secrets: true }),
      });
    }
    return { snapshot: true, turns, previous, next, complete: false };
  })();
}
