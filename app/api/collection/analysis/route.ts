import { NextResponse } from "next/server";
import { parseChartSelection } from "@/lib/chart-analysis";
import {
  isUnsupportedCollectionSelection,
} from "@/lib/collection/analysis";
import { requestTelemetry } from "@/lib/collection/telemetry-worker";

import { apiError } from "@/lib/api-http";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 80;
const MAX_LIMIT = 200;

function positiveInteger(raw: string | null, fallback: number): number | null {
  if (raw === null || raw === "") return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : null;
}

/** Full-population Collection analysis with redaction-safe evidence rows. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const parsed = parseChartSelection(searchParams);
  if (parsed.error) return apiError(400, "Invalid chart selection", { detail: parsed.error, field: "viz" });
  const unsupported = isUnsupportedCollectionSelection(parsed.selection);
  if (unsupported) return apiError(400, "Unsupported Collection analysis filter", { detail: unsupported, field: "vizOutcome" });

  const rawLimit = searchParams.get("limit") ?? searchParams.get("page");
  const rawOffset = searchParams.get("offset");
  const limitValue = positiveInteger(rawLimit, DEFAULT_LIMIT);
  const offset = positiveInteger(rawOffset, 0);
  if (limitValue === null || limitValue === 0 || offset === null) {
    return apiError(400, "Invalid analysis page", { detail: "limit/page must be an integer from 1 to 200 and offset must be a non-negative integer." });
  }
  const limit = Math.min(MAX_LIMIT, limitValue);

  const rawGeneration = searchParams.get("generation");
  let requestedGeneration: number | undefined;
  if (rawGeneration !== null) {
    const value = Number(rawGeneration);
    if (!Number.isFinite(value)) return apiError(400, "Invalid snapshot generation", { field: "generation" });
    requestedGeneration = value;
  }

  try {
    const result=await requestTelemetry({
      kind:searchParams.get("view")==="landscape"?"landscape":"analysis",legacy:searchParams.get("legacy")==="1",selection:parsed.selection,
      generation:requestedGeneration,refresh:searchParams.get("fresh")==="1",offset,limit,query:""
    },request.signal);
    const options={headers:{"Cache-Control":"private, no-store"}};
    if("expired" in result)return NextResponse.json({error:"History changed. Refresh to restart pagination."},{...options,status:409});
    if("incomplete" in result)return NextResponse.json({error:"History refresh incomplete. Retry shortly."},{...options,status:503});
    return NextResponse.json(result.page,options);
  } catch (error) {
    return apiError(500, "Collection analysis unavailable", {
      detail: error instanceof Error ? error.message : String(error),
      headers: { "Cache-Control": "private, no-store" },
    });
  }
}

