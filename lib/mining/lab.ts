import type Database from "better-sqlite3";

export const anchors = {
  failure: "Flagged tool result",
  recorded: "Recorded tool error",
  call: "Tool call",
  clear: "Unflagged result",
  user: "User prompt",
  assistant: "Assistant message",
  compaction: "Compaction marker",
};
export const steps = {
  ...anchors,
  switch: "Different tool call",
  again: "Same tool flagged again",
  retry: "Matching retry call",
  paired: "Paired result",
  none: "Stop here",
};
type Step = keyof typeof steps;
type Event = {
  turn: number;
  at: number | null;
  kind: string;
  tool: string | null;
  origin: string | null;
  family: string | null;
  callTurn: number | null;
  repeatOf: number | null;
};
type Indexed = Event & { track: number; prompt: number };
type Match = {
  source: string;
  session: string;
  revision: string;
  prompt: number;
  events: Event[];
  calls: number;
  errors: number;
  compactions: number;
};
function matches(event: Event, step: Step, previous?: Event) {
  const named =
    !!event.tool && event.tool !== "Tool" && event.tool !== "Other tool";
  const failure = event.kind === "result" && event.family !== null;
  if (step === "switch")
    return (
      event.kind === "call" &&
      named &&
      !!previous?.tool &&
      !["Tool", "Other tool", event.tool!].includes(previous.tool)
    );
  if (step === "paired")
    return (
      previous?.kind === "call" &&
      event.kind === "result" &&
      event.callTurn === previous.turn
    );
  if (step === "retry")
    return event.kind === "call" && named && event.repeatOf === previous?.turn;
  // Later results must belong to a call that began at or after the preceding step.
  if (
    previous &&
    event.kind === "result" &&
    (event.callTurn === null || event.callTurn < previous.turn)
  )
    return false;
  if (step === "again")
    return (
      failure &&
      named &&
      previous?.family != null &&
      event.tool === previous.tool
    );
  if (step === "failure") return failure;
  if (step === "recorded") return failure && event.origin === "recorded";
  if (step === "clear") return event.kind === "result" && event.family === null;
  return event.kind === step;
}
const integer = (
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
) =>
  value && /^\d+$/.test(value)
    ? Math.min(max, Math.max(min, Number(value)))
    : fallback;
function choice<T extends object>(
  opts: T,
  value: string | undefined,
  fallback: keyof T,
): keyof T {
  return value && Object.hasOwn(opts, value) ? (value as keyof T) : fallback;
}

export function lab(
  db: Database.Database,
  sources: string[],
  params: Record<string, string | undefined>,
) {
  return db.transaction(() => {
    const available = db
      .prepare(
        "SELECT DISTINCT source FROM tracks WHERE source IN (SELECT value FROM json_each(?)) ORDER BY source",
      )
      .pluck()
      .all(JSON.stringify(sources)) as string[];
    const source = params.source ?? "";
    const ids = JSON.stringify(
      source ? available.filter((s) => s === source) : available,
    );
    const first = choice(anchors, params.first, "failure"),
      second = choice(steps, params.second, "switch");
    const third =
      second === "none" ? "none" : choice(steps, params.third, "none");
    const span = integer(params.span, 50, 1, 200),
      minCalls = integer(params.minCalls, 0, 0, 10000),
      minErrors = integer(params.minErrors, 0, 0, 10000),
      minCompactions = integer(params.minCompactions, 0, 0, 10000);
    const tool = params.tool ?? "";
    const page = integer(params.page, 1, 1, 10000000),
      size = 20;
    const rows: Match[] = [];
    let prompts = 0,
      eligible = 0,
      total = 0,
      matchedPrompts = 0;
    const sessions = new Set<number>(),
      tools = new Set<string>();
    const breakdown = new Map<
      string,
      { source: string; eligible: number; matched: number; sequences: number }
    >();
    // Group by attributed prompt (late results may belong to an earlier prompt).
    // Retain just the current group plus one results page. Always bind the source list.
    const tracks = db
      .prepare(
        "SELECT id,source,session,revision FROM tracks WHERE source IN (SELECT value FROM json_each(?)) ORDER BY source,session",
      )
      .all(ids) as {
      id: number;
      source: string;
      session: string;
      revision: string;
    }[];
    const query =
      db.prepare(`SELECT track,turn,at,kind,tool,origin,family,callTurn,repeatOf,prompt FROM signals WHERE track=?
    AND prompt IS NOT NULL AND kind IN ('user','assistant','compaction','call','result')
    ORDER BY prompt,turn`);
    for (const track of tracks) {
      let group: Indexed[] = [];
      function flush() {
        const ref = group[0];
        if (!ref || ref.kind !== "user" || ref.turn !== ref.prompt) return;
        prompts++;
        const split = breakdown.get(track.source) ?? {
          source: track.source,
          eligible: 0,
          matched: 0,
          sequences: 0,
        };
        breakdown.set(track.source, split);
        let calls = 0,
          errors = 0,
          compactions = 0;
        for (const e of group) {
          if (e.kind === "call") calls++;
          if (e.family !== null) errors++;
          if (e.kind === "compaction") compactions++;
          if (e.tool) tools.add(e.tool);
        }
        if (
          calls < minCalls ||
          errors < minErrors ||
          compactions < minCompactions
        )
          return;
        eligible++;
        split.eligible++;
        let hit = false;
        for (let i = 0; i < group.length; i++) {
          const start = group[i];
          if ((tool && start.tool !== tool) || !matches(start, first)) continue;
          const events = [start];
          let j = i;
          for (const step of [second, third]) {
            if (step === "none") break;
            while (
              ++j < group.length &&
              group[j].turn - start.turn <= span &&
              !matches(group[j], step, events[events.length - 1])
            ) {}
            if (j >= group.length || group[j].turn - start.turn > span) break;
            events.push(group[j]);
          }
          if (
            events.length !== (second === "none" ? 1 : third === "none" ? 2 : 3)
          )
            continue;
          if (!hit) {
            hit = true;
            matchedPrompts++;
            split.matched++;
            sessions.add(ref.track);
          }
          total++;
          split.sequences++;
          if (total > (page - 1) * size && rows.length < size) {
            const { source, session, revision } = track;
            const { prompt } = ref;
            rows.push({
              source,
              session,
              revision,
              prompt,
              calls,
              errors,
              compactions,
              events: events.map(
                ({
                  turn,
                  at,
                  kind,
                  tool,
                  origin,
                  family,
                  callTurn,
                  repeatOf,
                }) => ({
                  turn,
                  at,
                  kind,
                  tool,
                  origin,
                  family,
                  callTurn,
                  repeatOf,
                }),
              ),
            });
          }
        }
      }
      for (const item of query.iterate(track.id)) {
        const e = item as Indexed;
        if (
          group.length &&
          (group[0].track !== e.track || group[0].prompt !== e.prompt)
        ) {
          flush();
          group = [];
        }
        group.push(e);
      }
      flush();
    }
    return {
      sources: available,
      tools: [...tools].sort(),
      filters: {
        source,
        tool,
        first,
        second,
        third,
        span,
        minCalls,
        minErrors,
        minCompactions,
      },
      page,
      size,
      rows,
      total,
      prompts,
      eligible,
      matchedPrompts,
      sessions: sessions.size,
      breakdown: [...breakdown.values()],
    };
  })();
}
