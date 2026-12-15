import type { LiveTranscriptTurn, TranscriptNormalization } from "@/lib/live";
export type Filter = "all" | "chat" | "tools" | "errors";

export type TurnCounts = Record<Filter, number>;

export const PAGE_SIZE = 240;
export const RENDER_WINDOW = 120;

export function countTurns(turns: LiveTranscriptTurn[]): TurnCounts {
  const result: TurnCounts = {
    all: turns.length,
    chat: 0,
    tools: 0,
    errors: 0,
  };
  for (const { role, severity } of turns) {
    if (role === "user" || role === "assistant") result.chat++;
    if (role === "tool" || severity === "error") result.tools++;
    if (severity === "error") result.errors++;
  }
  return result;
}

export function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function initialCounts(
  turns: LiveTranscriptTurn[],
  total: number,
  supplied?: Partial<TurnCounts>,
): TurnCounts {
  const loaded = countTurns(turns);
  return {
    all: isCount(supplied?.all)
      ? Math.max(supplied.all, turns.length)
      : Math.max(total, turns.length),
    chat: isCount(supplied?.chat) ? supplied.chat : loaded.chat,
    tools: isCount(supplied?.tools) ? supplied.tools : loaded.tools,
    errors: isCount(supplied?.errors) ? supplied.errors : loaded.errors,
  };
}

export type TranscriptPage = {
  turns?: LiveTranscriptTurn[];
  error?: string;
  offset?: number;
  total?: number;
  counts?: Partial<TurnCounts>;
  normalization?: TranscriptNormalization;
  revision?: string | { size: number; mtimeMs: number; fingerprint: string };
  nextCursor?: string | null;
  hasMore?: boolean;
};
