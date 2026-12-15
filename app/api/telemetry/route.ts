import {quickTelemetry} from "@/lib/collection/quick-telemetry";
import { refreshRates } from "@/lib/refresh-rates";
import { NextResponse } from "next/server";
import { badRequest, internalError, parseQuery } from "@/lib/api-http";
import {
  requestTelemetry,
  telemetryStatus,
} from "@/lib/collection/telemetry-worker";
import { telemetryQuery } from "@/lib/collection/session-telemetry";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: Request) {
  void refreshRates();
  const params = new URL(request.url).searchParams;
  if (params.has("status"))
    return NextResponse.json(
      telemetryStatus(params.get("status") === "visible"),
      { headers },
    );
  const query = parseQuery(request, telemetryQuery);
  if (!query.ok) return query.response;
  try {
    const q = query.data;
    if (
      params.get("quick") === "1" &&
      !params.has("generation") &&
      !params.has("export") &&
      !q.q &&
      !q.history &&
      !q.focusSession &&
      q.page === 1
    ) {
      const force = params.get("refresh") === "1";
      const state = await quickTelemetry(q, force, params.get("wait") === "1");
      return NextResponse.json(
        {
          ...state.value,
          refreshing: state.refreshing,
          stale: state.refreshing || state.failed,
          failedRefresh: state.failed,
        },
        { headers },
      );
    }
    const result = await requestTelemetry(
      {
        generation: params.has("generation")
          ? Number(params.get("generation"))
          : undefined,
        query: query.data,
        refresh: params.get("refresh") === "1",
        download: params.get("export") === "1",
      },
      request.signal,
    );
    if ("expired" in result)
      return NextResponse.json(
        {
          error: "This session list expired. Refresh to restart from page one.",
        },
        { status: 409, headers },
      );
    if ("incomplete" in result)
      return badRequest(
        "Collection scan incomplete. Refresh to finish scanning.",
        { headers },
      );
    if (!result.stream) return NextResponse.json(result.report, { headers });
    return new Response(result.stream, {
      headers: {
        ...headers,
        "Content-Type": "application/x-ndjson",
        "Content-Disposition":
          'attachment; filename="openeval-telemetry.ndjson"',
      },
    });
  } catch {
    return internalError(
      "Unable to load session telemetry. Retry the collection scan.",
    );
  }
}
