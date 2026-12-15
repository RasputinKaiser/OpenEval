import { reconcileObservation } from "@/lib/collection/observation-service";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const data = await reconcileObservation();
    if (
      !data.timeline ||
      !data.collection ||
      data.collection.partial ||
      data.collection.inventoryPartial ||
      data.collection.coveragePartial
    )
      throw Error();
    return Response.json(
      new URL(request.url).searchParams.get("view") === "timeline"
        ? data.timeline
        : { generatedAtMs: data.at },
      { headers },
    );
  } catch {
    return Response.json(
      { error: "Refresh incomplete. The saved view is still available." },
      { status: 503, headers },
    );
  }
}
