import { NextResponse } from "next/server";
import { createAndStartRun } from "@/lib/run";
import { getDb } from "@/lib/db";
import { getDefaultHarness, hasAdapter, listAdapters } from "@/lib/adapters/registry";
import { probeHarness } from "@/lib/adapters/discover";
import { discoverModels, isValidModelId, modelReadinessProblem } from "@/lib/models";
import { parseRunCount } from "@/lib/run-defaults";
import type { RunnerKind } from "@/lib/types";
import { badRequest, internalError } from "@/lib/api-http";
import { makeJudgeSelection, requireReadyJudgeSelection, type JudgeSelectionInput } from "@/lib/grader/selection";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = getDb();
    const lite = db.prepare("SELECT id, name, status FROM runs ORDER BY created_at DESC, id LIMIT 10").all();
    const runningCount = db.prepare("SELECT count(*) FROM runs WHERE status='running'").pluck().get();
    return NextResponse.json(
      { runs: lite, runningCount },
      { headers: { "Cache-Control": "private, max-age=10, stale-while-revalidate=30" } }
    );
  } catch (error) {
    return internalError("Failed to list runs", error);
  }
}

export async function POST(req: Request) {
  try {
    const parsedBody: unknown = await req.json().catch(() => undefined);
    if (!isRecord(parsedBody)) {
      return badRequest("Request body must be a JSON object");
    }
    const body = parsedBody;
    const runner = body.runner === undefined ? "headless" : body.runner;
    if (runner !== "headless" && runner !== "tmux") {
      return badRequest("runner must be headless or tmux", { field: "runner" });
    }
    const parallel = parseBoundedInt(body.parallel, "parallel");
    if (parallel.value === null) return badRequest(parallel.error, { field: "parallel" });
    const samples = parseBoundedInt(body.samples, "samples");
    if (samples.value === null) return badRequest(samples.error, { field: "samples" });
    const parsedArrays = (Object.entries({
      caseIds: "case ids",
      categories: "categories",
      tags: "tags",
      difficulty: "difficulty values",
    }) as Array<["caseIds" | "categories" | "tags" | "difficulty", string]>).map(([field, label]) => [
      field,
      parseStringArray(body[field], label),
    ] as const);
    for (const [field, parsed] of parsedArrays) {
      if (parsed.error) return badRequest(parsed.error, { field });
    }
    const filter = Object.fromEntries(parsedArrays.map(([field, parsed]) => [field, parsed.value])) as {
      caseIds: string[];
      categories: string[];
      tags: string[];
      difficulty: string[];
    };
    // An explicit-but-empty selection must not fall through to "run everything".
    if (Array.isArray(body.caseIds) && filter.caseIds.length === 0) {
      return badRequest("caseIds must include at least one case id (omit the field entirely to run the filtered set)", { field: "caseIds" });
    }
    const harness = typeof body.harness === "string" && body.harness.trim() ? body.harness.trim() : undefined;
    if (body.model != null && body.model !== "" && !isValidModelId(body.model)) {
      return badRequest("Enter a valid model ID up to 200 characters, or leave it blank for the harness default.", { field: "model" });
    }
    const model = typeof body.model === "string" && body.model.trim() ? body.model.trim() : undefined;
    const judge = parseJudgeSelection(body);
    if (judge.error) return badRequest(judge.error.message, { field: judge.error.field });
    // An unknown harness would otherwise create a run whose every case errors
    // at spawn time — reject it up front with the registered ids.
    if (harness && !hasAdapter(harness)) {
      const registered = listAdapters().map((a) => a.id).join(", ");
      return badRequest(`Unknown harness "${harness}". Registered harnesses: ${registered}`, { field: "harness" });
    }
    const effectiveHarness = harness ?? getDefaultHarness();
    const selectedModel = model ? discoverModels(effectiveHarness).find((entry) => entry.id === model) : undefined;
    if (harness || selectedModel?.minCliVersion) {
      const discovered = await probeHarness(effectiveHarness);
      if (!discovered || discovered.status !== "available") {
        const detail = discovered?.detail ? ` ${discovered.detail}` : " Refresh harness discovery and fix the local CLI before launching.";
        return badRequest(`Harness "${effectiveHarness}" is unavailable.${detail}`, { field: "harness" });
      }
      const problem = modelReadinessProblem(selectedModel, null, discovered.version);
      if (problem) return badRequest(problem, { field: "model" });
    }
    if (judge.value) {
      try { await requireReadyJudgeSelection(makeJudgeSelection({ ...judge.value, resolution: "job" })); }
      catch (error) { return badRequest(error instanceof Error ? error.message : String(error), { field: "judgeSource" }); }
    }
    const normalizedFilter = Object.fromEntries(
      Object.entries(filter).filter(([, value]) => value.length > 0)
    );
    const result = await createAndStartRun({
      name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : undefined,
      runner: runner as RunnerKind,
      harness,
      parallel: parallel.value,
      samples: samples.value,
      model,
      judge: judge.value,
      filter: normalizedFilter,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return startRunErrorResponse(error);
  }
}

function parseJudgeSelection(body: Record<string, unknown>): { value?: JudgeSelectionInput; error?: { message: string; field: string } } {
  const raw = body.judge ?? (body.judgeSource !== undefined || body.judgeModel !== undefined
    ? { source: body.judgeSource, model: body.judgeModel, reasoningEffort: body.judgeReasoningEffort }
    : undefined);
  if (raw === undefined) return {};
  if (!isRecord(raw)) return { error: { message: "judge must be an object with source, model, and optional reasoningEffort", field: "judgeSource" } };
  const source = typeof raw.source === "string" ? raw.source.trim() : "";
  const model = typeof raw.model === "string" ? raw.model.trim() : "";
  const reasoningEffort = raw.reasoningEffort === undefined || raw.reasoningEffort === null ? undefined : typeof raw.reasoningEffort === "string" ? raw.reasoningEffort.trim() : null;
  if (!source) return { error: { message: "judge.source is required for an explicit job selection", field: "judgeSource" } };
  if (!model) return { error: { message: "judge.model is required for an explicit job selection", field: "judgeModel" } };
  if (reasoningEffort === null || reasoningEffort === "") return { error: { message: "judge.reasoningEffort must be a non-empty string when provided", field: "judgeReasoningEffort" } };
  return { value: { source, model, reasoningEffort } };
}

function startRunErrorResponse(error: unknown): NextResponse {
  const message = error instanceof Error ? error.message : String(error);
  // Known selection/registry failures are caller errors; unexpected failures
  // must remain 500s so clients do not retry malformedly or call infrastructure
  // faults a bad request.
  if (/no cases match/i.test(message)) return badRequest(message, { field: "caseIds" });
  if (/unknown harness/i.test(message)) return badRequest(message, { field: "harness" });
  return internalError("Failed to start run", error);
}

function parseStringArray(value: unknown, label: string): { value: string[]; error: string | null } {
  if (value === undefined) return { value: [], error: null };
  if (!Array.isArray(value)) return { value: [], error: `${label} must be an array of strings` };
  if (value.some((item) => typeof item !== "string")) {
    return { value: [], error: `${label} must contain only strings` };
  }
  const values = (value as string[]).map((item) => item.trim());
  if (values.some((item) => item.length === 0)) {
    return { value: [], error: `${label} must not contain blank values` };
  }
  return { value: [...new Set(values)], error: null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseBoundedInt(value: unknown, field: "parallel" | "samples"): { value: number; error: null } | { value: null; error: string } {
  if (value === undefined) return { value: 1, error: null };
  const parsed = parseRunCount(value);
  if (parsed === null) {
    return { value: null, error: `${field} must be an integer between 1 and 8` };
  }
  return { value: parsed, error: null };
}
