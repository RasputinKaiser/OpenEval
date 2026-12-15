import type Database from "better-sqlite3";
import { operationName } from "../mining/operations";
import { evidenceHref } from "../mining/report";
import type { Trace } from "./genealogy";
type Session = { source: string; session: string; revision: string };
export type Action = {
  at?:number;
  turn: number;
  href: string;
  event: string;
  origin: string;
  issue: string | null;
};
export type Inspect = ((prompt: Trace,from?:number,through?:number) => Action[]) & {
  linked?: (prompt: Trace, reply: Trace) => boolean;
};

// Only pair tools explicitly linked to this prompt and their originating call.
// A successful shell invocation cannot establish that any particular test ran.
export function inspectActions(
  db: Database.Database,
  tracks: Map<number, Session>,
): Inspect {
  const query =
    db.prepare(`SELECT turn,tool,family,origin,at FROM signals WHERE track=? AND turn>? AND turn<=?
 AND prompt=? AND callTurn IS NOT NULL AND kind='result' ORDER BY turn LIMIT 128`);
  const inspect: Inspect = (prompt,from,through) => {
    const track = tracks.get(prompt.track);
    if (!track) return [];
    const results = query.all(
      prompt.track,
      prompt.turn,
      prompt.turn + 600,
      prompt.turn,
    ) as {
      at:number;turn: number;
      tool: string;
      family: string | null;
      origin: string | null;
    }[];
    const actions: Action[] = [];
    const seen = new Set<string>();
    for (const r of results) {
      if(from!==undefined&&(!r.at||r.at<from||r.at>through!))continue;
      const event = operationName(track.source, r.tool);
      if (!r.family && !["Edit file", "Write file", "Shell"].includes(event))
        continue;
      const key = r.family ?? event;
      if (seen.has(key)) continue;
      seen.add(key);
      actions.push({
        turn: r.turn,at:r.at,
        href: evidenceHref(track, r.turn),
        event,
        origin: r.origin || "unknown",
        issue: r.family,
      });
    }
    return actions.slice(0, 5);
  };
  const parent = db
    .prepare(
      "SELECT prompt FROM signals WHERE track=? AND turn=? AND kind='assistant'",
    )
    .pluck();
  inspect.linked = (prompt, reply) =>
    parent.get(reply.track, reply.turn) === prompt.turn;
  return inspect;
}

const reports = [
  [
    "Failure reported",
    /\b(?:regression|tests? failed|failed tests?|still failing|not (?:yet )?(?:verified|fixed|implemented|tested)|did not (?:verify|test)|unverified|couldn.t verify|did not pass|unable to verify|failed to)\b/i,
  ],
  [
    "Verification reported",
    /\b(?:tests? (?:passed|pass)|verified (?:that|the|with|on|using)|confirmed (?:that|the)|build passed|[0-9,]+ passed|all checks passed)\b/i,
  ],
  [
    "Change reported",
    /\b(?:implemented|fixed|patched|replaced|added|refactored|updated|rewrote|migrated)\b/i,
  ],
] as const;
export function reportStage(text: string) {
  return reports.find(([, re]) => re.test(text))?.[0];
}
export function trailBuilder(turns: Trace[], inspect?: Inspect) {
  const byTrack = new Map<number, Trace[]>();
  for (const t of turns) {
    if (!t.at) continue;
    const list = byTrack.get(t.track) ?? [];
    list.push(t);
    byTrack.set(t.track, list);
  }
  const replies = new Map<Trace, Trace[]>();
  for (const list of byTrack.values()) {
    let user: Trace | undefined;
    for (const t of list.sort((a, b) => a.turn - b.turn)) {
      if (t.role === "user") {
        user = t;
        continue;
      }
      if (
        !user ||
        t.role !== "assistant" ||
        t.at < user.at ||
        !reportStage(t.text)
      )
        continue;
      const rows = replies.get(user) ?? [];
      rows.push(t);
      replies.set(user, rows);
    }
  }
  const cache = new Map<Trace, Action[]>();
  return (topic: string, list: Trace[]) => {
    const selected =
      list.length <= 18 ? list : [...list.slice(0, 9), ...list.slice(-9)];
    const events = selected.map((t) => {
      if (!cache.has(t)) cache.set(t, inspect?.(t) ?? []);
      const actions = cache.get(t)!;
      const seen = new Set<string>();
      const reports = (replies.get(t) ?? []).flatMap((r) => {
        const sentence = r.text
          .split(/(?<=[.!?])\s+|\n+/)
          .find((x) => reportStage(x) && x.toLowerCase().includes(topic));
        if (!sentence || (inspect?.linked && !inspect.linked(t, r))) return [];
        const stage = reportStage(sentence)!;
        if (
          stage !== "Failure reported" &&
          /\b(?:if|would|could|should|might|plan to|will|not|never)\b/i.test(
            sentence,
          )
        )
          return [];
        if (seen.has(stage)) return [];
        seen.add(stage);
        const start = Math.max(0, sentence.toLowerCase().indexOf(topic) - 110);
        return [
          {
            stage,
            at: r.at,
            turn: r.turn,
            href: r.href,
            quote:
              (start ? "…" : "") +
              sentence.slice(start, start + 245) +
              (sentence.length > start + 245 ? "…" : ""),
          },
        ];
      });
      return {
        at: t.at,
        source: t.source,
        href: t.href,
        turn: t.turn,
        text: t.text.slice(0, 240),
        actions,
        reports,
      };
    });
    const evidenced = events.filter(
      (e) => e.actions.length || e.reports.length,
    );
    const shown =
      evidenced.length > 8
        ? [...evidenced.slice(0, 4), ...evidenced.slice(-4)]
        : evidenced;
    return { events: shown, inspected: events.length, total: evidenced.length };
  };
}
