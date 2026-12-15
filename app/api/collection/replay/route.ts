import { advanceReplay, canonicalReplayReference } from "@/lib/replay/service";
import { replayResponse } from "@/lib/replay/http";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  return replayResponse(() => {
    const ref = canonicalReplayReference(p.get("sourceId") ?? "", p.get("sessionId") ?? "", p.get("file") ?? undefined);
    return advanceReplay(ref.sourceId, ref.sessionId, { generation: p.get("generation") ?? undefined, refresh: p.get("refresh") === "1", tree: p.get("tree") === "1" });
  });
}
