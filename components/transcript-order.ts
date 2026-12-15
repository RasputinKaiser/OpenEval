import type { LiveTranscriptTurn as Turn } from "@/lib/live";

function boundary(turn: Turn) {
  for (const kind of [turn.type, turn.subtype]) {
    if (!kind) continue;
    if (/^(?:branch|fork|thread[._]fork|session[._]fork)(?:[._]|$)/i.test(kind)) return "Branch marker";
    if (/^(?:session_meta|thread[._]started|session[._]started)$/i.test(kind)) return "Session marker";
    if (/^(?:turn|task)[._](?:started|completed?|failed|aborted)$/i.test(kind)) return "Turn boundary";
  }
}

// Source indexes remain the only identities. Move the result directly after
// its unique call, preserving the relative order of every other event. Rebuild
// from the full loaded projection before filtering so hidden duplicates count.
export function transcriptOrder(turns: Turn[], calls: ReadonlyMap<string, number[]>) {
  const breaks = new Map<number, string>();
  const issues = new Map<number, string>();
  const after = new Map<number, number>();
  const moved = new Map<number, number>();
  const segment = new Uint32Array(turns.length);
  let context = 0;
  turns.forEach((turn, i) => {
    const marker = boundary(turn);
    const changed = Boolean(turn.inherited) !== Boolean(turns[i - 1]?.inherited);
    if (marker || changed || turn.role === "user") context++;
    if (marker || changed) breaks.set(i, [
      changed && (turn.inherited ? "Inherited context" : "End of inherited context"), marker,
    ].filter(Boolean).join(" · "));
    segment[i] = context;
    if (marker) context++;
  });
  for (const [id, indexes] of calls) {
    if (!id.trim() || indexes.length < 2) continue;
    const [first, last] = indexes;
    const a = turns[first].tool!, b = turns[last].tool!;
    let issue: string | undefined;
    if (indexes.length > 2 || a.phase === b.phase) issue = "Repeated call ID · ambiguous";
    else if (segment[first] !== segment[last]) issue = "ID crosses a context boundary";
    else if (a.name && b.name && a.name !== b.name && ![a.name, b.name].includes("Tool")) issue = "Conflicting tool names";
    else if (a.phase === "result") {
      after.set(last, first);
      moved.set(first, last);
    }
    if (issue) for (const i of indexes) issues.set(i, issue);
  }
  const order: number[] = [];
  turns.forEach((_, i) => {
    if (!moved.has(i)) order.push(i);
    const result = after.get(i);
    if (result !== undefined) order.push(result);
  });
  return { order, moved, after, breaks, issues };
}
