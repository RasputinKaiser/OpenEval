// Pure helpers for the New Run wizard.
import { parseRunCount } from "../lib/run-defaults";

export const RUN_INT_MIN = 1;
export const RUN_INT_MAX = 8;

export interface ParsedBoundedInt {
  value: number | null;
  error: string | null;
}

export function parseBoundedInt(raw: string, min = RUN_INT_MIN, max = RUN_INT_MAX): ParsedBoundedInt {
  if (!raw.trim()) return { value: null, error: `Required. Enter a whole number between ${min} and ${max}.` };
  const value = parseRunCount(raw, min, max);
  return { value, error: value === null ? `Must be a whole number between ${min} and ${max}.` : null };
}

export type RunField = "caseIds" | "harness" | "model" | "parallel" | "samples" | "runner" | "name" | "judgeSource" | "judgeModel" | "judgeReasoningEffort";

const RUN_FIELDS: RunField[] = ["caseIds", "harness", "model", "parallel", "samples", "runner", "name", "judgeSource", "judgeModel", "judgeReasoningEffort"];

export function isRunField(value: unknown): value is RunField {
  return typeof value === "string" && (RUN_FIELDS as string[]).includes(value);
}

/**
 * Map an API error message to the wizard field it concerns, so a 400 renders
 * next to the offending control instead of as a bare generic error.
 */
export function inferErrorField(message: string): RunField | null {
  const m = message.toLowerCase();
  if (m.includes("caseid") || m.includes("case id") || m.includes("no cases match")) return "caseIds";
  if (m.includes("harness")) return "harness";
  if (m.includes("judge.reasoningeffort") || m.includes("judge reasoning") || m.includes("reasoning effort")) return "judgeReasoningEffort";
  if (m.includes("judge.source") || m.includes("judge source")) return "judgeSource";
  if (m.includes("judge.model") || m.includes("judge model")) return "judgeModel";
  if (m.includes("model")) return "model";
  if (m.includes("parallel")) return "parallel";
  if (m.includes("sample")) return "samples";
  if (m.includes("runner")) return "runner";
  return null;
}

export interface RunSummaryParts {
  caseCount: number;
  samples: number | null;
  parallel: number | null;
  harnessLabel: string;
  modelLabel: string;
}

/** "12 cases × 2 samples on claude-code / opus, parallelism 4" */
export function buildRunSentence(p: RunSummaryParts): string {
  const cases = `${p.caseCount} case${p.caseCount === 1 ? "" : "s"}`;
  const samples = p.samples == null ? "? samples" : `${p.samples} sample${p.samples === 1 ? "" : "s"}`;
  const parallel = p.parallel == null ? "?" : String(p.parallel);
  return `${cases} × ${samples} on ${p.harnessLabel} / ${p.modelLabel}, parallelism ${parallel}`;
}
