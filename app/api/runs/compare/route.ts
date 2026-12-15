import { NextResponse } from "next/server";
import { z } from "zod";
import { badRequest, internalError, notFound, parseQuery } from "@/lib/api-http";
import { getDb, getRun, iterateRunCases } from "@/lib/db";
import { compareRuns, comparisonRun } from "@/lib/compare-runs";
import type { ComparisonSnapshot } from "@/lib/comparison";

export const dynamic = "force-dynamic";

const id = z.string().trim().min(1).max(200);
const schema = z.object({ a: id, b: id });

export async function GET(request: Request) {
  const query = parseQuery(request, schema);
  if (!query.ok) return query.response;
  const { a, b } = query.data;
  if (a === b) return badRequest("Select two different runs.");
  try {
    // A background evaluation can finish during the read. Both summaries and
    // all sample records must describe the same SQLite snapshot.
    const snapshot = getDb().transaction((): ComparisonSnapshot | null => {
      const left = getRun(a), right = getRun(b);
      if (!left || !right) return null;
      return {
        a: { ...comparisonRun(left), summary: left.summary },
        b: { ...comparisonRun(right), summary: right.summary },
        rows: compareRuns(iterateRunCases(a), iterateRunCases(b)),
      };
    })();
    if (!snapshot) return notFound("One or both runs are unavailable.");
    return NextResponse.json(snapshot, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return internalError("Failed to compare runs", error);
  }
}
