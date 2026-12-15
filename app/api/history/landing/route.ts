import { lastDashboard } from "@/lib/collection/dashboard";
import { allCollectionSources } from "@/lib/collection/sources";
import { lastMuseum } from "@/lib/atlas/project-checkpoint";

export const dynamic = "force-dynamic";

// Never call a reader or start a worker here. Missing saved data is unknown.
export function GET() {
  const data = lastDashboard(false)?.data;
  const sources = allCollectionSources()
    .filter((s) => s.parseable)
    .map((s) => s.id);
  const saved = lastMuseum(sources);
  return Response.json(
    {
      schema: "openeval.landing.v1",
      collection: data
        ? {
            savedAt: data.generatedAtMs,
            sessions: data.totalParsedSessions,
            archived: data.totalArchivedSessions,
            partial: Boolean(
              data.partial || data.inventoryPartial || data.coveragePartial,
            ),
          }
        : null,
      museum: saved
        ? {
            savedAt: saved.time,
            prompts: saved.museum.count,
            projects: saved.museum.exhibitions.length,
            months: saved.museum.periods.length,
          }
        : null,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
