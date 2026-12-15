import { NextResponse } from "next/server";
import { checkJudgeSelection, makeJudgeSelection } from "@/lib/grader/selection";
import { DEFAULT_JUDGE_INPUT, DEFAULT_OPENROUTER_JUDGE_MODEL } from "@/lib/model-catalog";
import { z } from "zod";
import { parseQuery } from "@/lib/api-http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const query = parseQuery(request, z.object({ source: z.string().max(120).optional(), model: z.string().max(200).optional(), reasoningEffort: z.string().max(20).optional() }));
  if (!query.ok) return query.response;
  if (query.data.source) {
    const selection = await checkJudgeSelection(makeJudgeSelection({ ...query.data, resolution: "job" }));
    return NextResponse.json({ selection }, { headers: { "Cache-Control": "private, no-store" } });
  }
  const sources = [
    { id: "codex", label: "Codex subscription", model: DEFAULT_JUDGE_INPUT.model, effort: DEFAULT_JUDGE_INPUT.reasoningEffort },
    { id: "claude-code", label: "Claude", model: "sonnet", effort: null },
    { id: "stub", label: "Deterministic stub", model: "deterministic-v1", effort: null },
    // OpenRouter is an opt-in transport. Do not advertise a choice that the
    // job preflight will necessarily reject just because the package knows
    // its default model; the API key is the configured-readiness boundary.
    ...(process.env.OPENROUTER_API_KEY ? [{ id: "openrouter", label: "OpenRouter", model: DEFAULT_OPENROUTER_JUDGE_MODEL, effort: null }] : []),
  ] as const;
  const choices = await Promise.all(sources.map(async (source) => {
    const selection = await checkJudgeSelection(makeJudgeSelection({ source: source.id, model: source.model, reasoningEffort: source.effort, resolution: "fallback" }));
    return { ...source, selection };
  }));
  return NextResponse.json({ sources: choices }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
}
