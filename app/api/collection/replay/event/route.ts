import { replayDetail } from "@/lib/replay/service";
import { replayResponse } from "@/lib/replay/http";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  return replayResponse(() => replayDetail(p.get("sourceId") ?? "", p.get("sessionId") ?? "", p.get("generation") ?? "", p.get("id") ?? ""));
}
