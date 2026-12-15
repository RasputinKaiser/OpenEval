import crypto from "node:crypto";
import path from "node:path";
import type { StoredJudgment } from "../live-cache";
import type { JudgeSelection } from "../grader/selection";
import type { SessionPoint } from "./timeline";

export interface ReceiptCohort {
  schema: "openeval.receipt-cohort.v1";
  digest: string;
  selection: JudgeSelection;
  cohort: Array<{ point: SessionPoint; original: StoredJudgment }>;
}

/** Validate exact membership before the runner spends tokens or changes scores. */
export function validateReceiptCohort(value: unknown): ReceiptCohort {
  const manifest = value as ReceiptCohort;
  if (manifest?.schema !== "openeval.receipt-cohort.v1" || !Array.isArray(manifest.cohort) || manifest.cohort.length < 1 || manifest.cohort.length > 10_000) throw new Error("Invalid receipt cohort");
  if (!manifest.selection?.source || !manifest.selection.model) throw new Error("Cohort requires a pinned judge source and model");
  const files = new Set<string>();
  for (const entry of manifest.cohort) {
    const file = entry?.point?.path;
    if (!file || !path.isAbsolute(file) || files.has(file) || entry.original?.file !== file || !Number.isFinite(entry.original.judgedAt) || !Number.isFinite(entry.original.score) || entry.original.score < 0 || entry.original.score > 1) throw new Error("Invalid or duplicate cohort member");
    files.add(file);
  }
  const digest = crypto.createHash("sha256").update(JSON.stringify(manifest.cohort.map(entry => [entry.point.path, entry.original.judgedAt, entry.original.promptVersion]))).digest("hex");
  if (manifest.digest !== digest) throw new Error("Receipt cohort digest mismatch");
  return manifest;
}
