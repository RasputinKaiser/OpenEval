import type { LiveTranscriptTurn as Turn } from "@/lib/live";

export function position(t: Turn) {
  const r = t.record;
  return r ? [r.index, r.expansion, r.rowId ?? ""].join("/") : "";
}

export function positionUrl(sourceId: string, sessionId: string, key: string) {
  if (!/^[1-9]\d*\/\d+\/\d*(@[a-f0-9]{16})?$/.test(key)) return null;
  const [coords, signature] = key.split("@");
  const [record, expansion, row] = coords.split("/");
  const query = new URLSearchParams({ sourceId, sessionId, record, expansion });
  if (signature) query.set("readerCheck", key);
  if (row) query.set("row", row);
  return "/collection/session?" + query;
}

// Keep the strongest signal in each bin, including isolated errors in long runs.
export function readerMap(turns: Turn[], limit = 64) {
  const width = Math.max(1, Math.ceil(turns.length / limit));
  const bins: { start: number; target: number; priority: number }[] = [];
  const prompts: number[] = [];
  const calls = new Map<string, number[]>();
  const records = new Map<string, number>();
  turns.forEach((t, i) => {
    const key = position(t);
    if (key) records.set(key, i);
    if (t.role === "user") prompts.push(i);
    if (t.tool?.callId) {
      const group = calls.get(t.tool.callId) ?? [];
      group.push(i);
      calls.set(t.tool.callId, group);
    }
    const priority = t.severity === "error" ? 4 : t.severity === "warning" ? 3
      : t.role === "user" ? 2 : t.role === "assistant" ? 1 : 0;
    const bin = Math.floor(i / width);
    if (!bins[bin] || bins[bin].priority < priority) bins[bin] = { start: bin * width, target: i, priority };
  });
  return { bins, prompts, calls, records, width };
}

export function parseNotes(raw: string | null): Record<string, string> {
  const value = JSON.parse(raw ?? "{}");
  return Object.fromEntries(Object.entries(value ?? {}).filter(([key, note]) =>
    positionUrl("", "", key) && typeof note === "string" && note.length <= 2000)) as Record<string, string>;
}

// A change detector over the normalized evidence available to the browser.
// Never persist the actual prompt, output or tool arguments.
export function evidenceKey(t: Turn) {
  const id = position(t);
  if (!id) return "";
  const text = JSON.stringify([t.type, t.subtype, t.at, t.role, t.severity, t.label, t.preview,
    t.tool?.name, t.tool?.phase, t.tool?.callId, t.tool?.status, t.tool?.durationMs, t.media]);
  let a = 2166136261, b = 5381;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ text.charCodeAt(i);
  }
  return id + "@" + (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

export function toolView(preview: string, tool: Turn["tool"]) {
  if (/^(?:diff --git |@@ |\*\*\* Begin Patch|--- [^\n]+\n\+\+\+ )/m.test(preview))
    return { kind: "Diff", body: preview };
  if (/^\s*[[{]/.test(preview) && preview.length <= 32000) {
    try {
      const data = JSON.parse(preview);
      const cmd = data?.cmd ?? data?.command;
      if (tool?.phase === "call" && typeof cmd === "string") return { kind: "Command", body: cmd };
      return { kind: "JSON", body: JSON.stringify(data, null, 2) };
    } catch { /* truncated previews remain readable verbatim */ }
  }
  return { kind: tool?.phase === "call" ? /shell|exec|bash|terminal/i.test(tool.name) ? "Command" : "Arguments" : "Output", body: preview };
}
