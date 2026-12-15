import { recordedCost } from "@/lib/runner-metrics";
import { getDb, getRunStatus, listRunCases } from "@/lib/db";
import { isTerminalCaseStatus, isTerminalRunStatus } from "@/lib/status";
import { caseTelemetry, computeTelemetry } from "@/lib/summary";
import { internalError, notFound } from "@/lib/api-http";

export const dynamic = "force-dynamic";

// total_changes tracks writes on this connection. SQLite's data_version
// tracks commits from other connections, including a separate CLI runner.
const telemetryCache = new Map<string, { version: string; json: string }>();
const headers = { "Content-Type": "application/json", "Cache-Control": "private, no-store" };

function snapshot(id: string) {
  const db = getDb();
  return db.transaction(() => {
    const runStatus = getRunStatus(id);
    if (!runStatus) return null;
    const version = String(db.pragma("data_version", { simple: true })) + "/" + db.prepare("SELECT total_changes()").pluck().get();
    const cached = telemetryCache.get(id);
    if (cached?.version === version) return cached.json;

    const cases = listRunCases(id);
    const settled = isTerminalRunStatus(runStatus) && cases.every((c) => isTerminalCaseStatus(c.status));
    const metrics = cases.map(caseTelemetry);
    const telemetry = computeTelemetry(cases, metrics);
    const perCase = cases.map((c, i) => {
      const r = c.runner_result;
      const t = metrics[i];
      return {
        ref: c.id, sample: c.sample ?? 0,
        caseId: c.case_id,
        caseName: c.case_name,
        category: c.category,
        status: c.status,
        tokPerSec: t.tokPerSec,
        inTokPerSec: t.inTokPerSec,
        toolCallCount: t.toolCallCount,
        errorCount: t.errorCount,
        cacheHitRate: t.cacheHitRate,
        tokensPerCase: t.tokensPerCase,
        costPerCase: t.costPerCase,
        msPerTurn: t.msPerTurn,
        msPerTool: t.msPerTool,
        durationMs: r?.durationMs ?? 0,
        model: r?.model ?? null,
        numTurns: r?.numTurns ?? 0,
        toolDurationCoverage: t.toolDurationCoverage,
        durationSource: t.durationSource,
        tokenSource: t.tokenSource,
        costSource: recordedCost(r?.usage)?.source ?? "missing",
        toolSource: t.toolSource,
        throughputMode: t.throughputMode,
        warnings: t.warnings,
        visualKind: c.case_def?.visual?.kind ?? null,
        visualArtifacts: c.case_def?.visual?.expected_artifacts ?? [],
      };
    });

    const json = JSON.stringify({ telemetry, perCase, runStatus, settled });
    if (json.length < 1_000_000) {
      if (telemetryCache.size >= 20 && !telemetryCache.has(id)) telemetryCache.delete(telemetryCache.keys().next().value!);
      telemetryCache.set(id, { version, json });
    }
    return json;
  })();
}

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  try {
    const json = snapshot(id);
    return json == null ? notFound("Run not found", { detail: `No run with id "${id}".` }) : new Response(json, { headers });
  } catch (error) {
    return internalError("Failed to compute telemetry", error);
  }
}
