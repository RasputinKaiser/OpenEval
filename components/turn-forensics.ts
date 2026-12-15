import type { LiveTranscriptTurn as Turn } from "@/lib/live";

export function eventTime(turn: Turn) {
  if (turn.timing === "missing" || turn.at == null || !Number.isFinite(new Date(turn.at).getTime())) return undefined;
  return turn.at;
}

export function pairing(turns: Turn[], index: number, group: readonly number[]) {
  const tool = turns[index]?.tool;
  if (!tool?.callId?.trim()) return { message: "No call ID · cannot match", certain: false };
  const calls = group.filter(i => turns[i]?.tool?.phase === "call");
  const results = group.filter(i => turns[i]?.tool?.phase === "result");
  if (calls.length > 1 || results.length > 1) return {
    message: `Ambiguous ID · ${calls.length} calls, ${results.length} results`, certain: false,
  };
  if (!calls.length || !results.length) return {
    message: calls.length ? "No result loaded for this ID" : "No call loaded for this ID", certain: false,
  };
  const call = turns[calls[0]], result = turns[results[0]];
  if (calls[0] >= results[0]) return { message: "Ambiguous · result precedes call in source order", certain: false };
  if (Boolean(call.inherited) !== Boolean(result.inherited))
    return { message: "Ambiguous · inherited context boundary", certain: false };
  if (call.tool?.name && result.tool?.name && ![call.tool.name, result.tool.name].includes("Tool") && call.tool.name !== result.tool.name)
    return { message: "Ambiguous · tool names differ", certain: false };
  const start = eventTime(call), end = eventTime(result);
  const durationMs = start != null && end != null && end >= start ? end - start : undefined;
  const elapsed = start == null || end == null ? "Timestamp gap unavailable"
    : end < start ? "Clock order reversed · duration unknown" : `${end - start} ms between timestamps`;
  return { message: "One call and one later result with this ID", certain: true, elapsed, durationMs };
}

// All offsets are local to the loaded projection. Do not infer a causal
// relationship from adjacent turns or use clock order to reorder records.
export function readerContext(turns: Turn[], index: number, prompts: readonly number[]) {
  let low = 0, high = prompts.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (prompts[mid] <= index) low = mid + 1;
    else high = mid;
  }
  const entries: Array<[string, number]> = [];
  if (low && prompts[low - 1] < index - 1) entries.push(["Prior prompt", prompts[low - 1]]);
  if (index > 0) entries.push([turns[index - 1].role === "user" ? "Prior prompt" : "Before", index - 1]);
  if (index + 1 < turns.length) entries.push([turns[index + 1].role === "user" ? "Next prompt" : "After", index + 1]);
  if (low < prompts.length && prompts[low] > index + 1) entries.push(["Next prompt", prompts[low]]);
  return entries;
}
