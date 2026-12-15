import type { RunCaseRecord, RunRecord } from "./types";

export const TERMINAL_CASE_STATUSES = ["passed", "failed", "error", "skipped"] as const;

export function isTerminalCaseStatus(status: string | undefined | null): status is RunCaseRecord["status"] {
  return !!status && (TERMINAL_CASE_STATUSES as readonly string[]).includes(status);
}

const TERMINAL_RUN_STATUSES = ["completed", "failed", "aborted"] as const satisfies readonly RunRecord["status"][];

export function isTerminalRunStatus(status: string): boolean {
  return (TERMINAL_RUN_STATUSES as readonly string[]).includes(status);
}
