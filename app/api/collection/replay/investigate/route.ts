import { parseQuery } from "@/lib/api-http";
import { replayResponse } from "@/lib/replay/http";
import { investigate, investigationQuery } from "@/lib/replay/investigate";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const query = parseQuery(request, investigationQuery);
  if (!query.ok) return query.response;
  return replayResponse(() => investigate(query.data));
}
