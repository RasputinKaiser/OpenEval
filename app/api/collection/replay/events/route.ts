import { replayEvents } from "@/lib/replay/service";
import { replayResponse } from "@/lib/replay/http";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  return replayResponse(() => replayEvents(p.get("sourceId") ?? "", p.get("sessionId") ?? "", p.get("generation") ?? "", {
    afterSequence: p.has("afterSequence") ? Number(p.get("afterSequence")) : undefined,
    offset: Number(p.get("offset") ?? 0), cursor: p.get("cursor") ?? undefined, kind: p.get("kind") ?? "all", q: p.get("q") ?? "", eventId: p.get("eventId") ?? undefined,
  }));
}
