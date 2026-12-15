import type { LiveTranscriptTurn } from "../live/types";

export type ReplayKind = "chat" | "tools" | "errors" | "reasoning" | "meta";
export interface ReplayEvent extends LiveTranscriptTurn {
  id: string;
  sourceId: string;
  sessionId: string;
  provenance: { parserVersion: number; content: "derived-projection"; timing: "recorded" | "unavailable" };
  generation: string;
  sequence: number;
  kind: ReplayKind;
  pairId?: string;
}
export interface ReplayTrack {
  sourceId: string;
  sessionId: string;
  label: string;
  parentSessionId: string | null;
  available: boolean;
  relation: "selected" | "parent" | "child";
  ambiguous?: boolean;
  depth?: number;
}
export interface ReplayManifest {
  sourceId: string;
  sessionId: string;
  generation: string;
  title: string;
  count: number;
  indexedBytes: number;
  sourceBytes: number;
  status: "indexing" | "ready" | "source_changed" | "unavailable";
  message?: string;
  timing: "recorded" | "event-paced";
  firstAt: number | null;
  lastAt: number | null;
  timeline: Array<{ sequence: number; count: number; errors: number; at: number | null }>;
  tracks?: ReplayTrack[];
  lineageNotice?: string;
  coverage: "complete" | "partial";
  continuation: boolean;
  capabilities: { rawDetail: boolean; timing: "recorded" | "event-paced"; lineage: "recorded-relationships"; artifactHistory: false };
  rawAvailable: boolean;
  lastIndexedAt: number;
}
export interface ReplayPage {
  events: ReplayEvent[];
  total: number;
  offset: number;
  nextCursor: string | null;
  coverage: "partial" | "complete";
  generation: string;
}
export interface ReplayDetail {
  event: ReplayEvent;
  pairedEvent?: ReplayEvent;
  eventContent?: { text: string; label: string; truncated: boolean };
  rawAvailable: boolean;
  content?: string;
  truncated?: boolean;
  contentLabel: string;
  transcriptHref: string;
}
export function replayKind(t: LiveTranscriptTurn): ReplayKind {
  if (t.severity === "error" || (t.severity === "warning" && /error|fail|abort/i.test(`${t.type} ${t.subtype} ${t.label}`))) return "errors";
  if (t.reasoning) return "reasoning";
  if (t.tool || t.role === "tool") return "tools";
  return t.role === "user" || t.role === "assistant" ? "chat" : "meta";
}
export function playbackDelay(previous: ReplayEvent, next: ReplayEvent, timing: ReplayManifest["timing"], speed: number, skipIdle: boolean): number {
  const elapsed = timing === "recorded" && previous.at != null && next.at != null ? Math.max(0, next.at - previous.at) : 1000;
  return Math.max(30, (skipIdle ? Math.min(2000, elapsed) : elapsed) / speed);
}
