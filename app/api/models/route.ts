import {refreshRates} from "@/lib/refresh-rates";
import { NextResponse } from "next/server";
import { z } from "zod";
import { discoverModels, invalidateModelCache, isValidModelId, resolveDefaultModel, type ModelInfo } from "@/lib/models";
import { discoverOpenRouterModels } from "@/lib/openrouter-models";
import { DEFAULT_OPENROUTER_JUDGE_MODEL, MODEL_CATALOG_VERIFIED_AT } from "@/lib/model-catalog";
import { internalError, parseJsonBody, parseQuery } from "@/lib/api-http";

export const dynamic = "force-dynamic";

const getQuerySchema = z.object({ harness: z.string().optional(), refresh: z.enum(["1"]).optional() });
const validateBodySchema = z.object({ id: z.string().min(1, "id required") });

export async function GET(request: Request) {
  void refreshRates();
  const query = parseQuery(request, getQuerySchema);
  if (!query.ok) return query.response;
  const { harness, refresh } = query.data;
  try {
    if (refresh) invalidateModelCache();
    const models: ModelInfo[] = harness === "openrouter" ? await discoverOpenRouterModels(Boolean(refresh))
      : harness === "stub" ? [{ id: "deterministic-v1", label: "Deterministic v1", family: "other", source: "default", capabilities: { visionInput: false, visualCodeOutput: false } }]
      : discoverModels(harness);
    const resolvedDefault = harness === "openrouter"
      ? { id: DEFAULT_OPENROUTER_JUDGE_MODEL, source: "descriptor" as const }
      : harness === "stub" ? { id: "deterministic-v1", source: "descriptor" as const }
      : harness ? resolveDefaultModel(harness) : { source: "none" as const };
    return NextResponse.json(
      { models, defaultModel: resolvedDefault.id ?? null, defaultModelSource: resolvedDefault.source, catalogVerifiedAt: MODEL_CATALOG_VERIFIED_AT },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return internalError("Failed to discover models", error);
  }
}

export async function POST(req: Request) {
  const body = await parseJsonBody(req, validateBodySchema);
  if (!body.ok) return body.response;
  return NextResponse.json({ valid: isValidModelId(body.data.id), id: body.data.id });
}
