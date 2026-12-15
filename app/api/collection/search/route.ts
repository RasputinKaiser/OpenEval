import {ledgerSearchCount} from "@/lib/live-cache";
import { NextResponse } from "next/server";
import { SEARCH_QUERY_MAX_CHARS, searchIndexedSessions, searchSessions } from "@/lib/collection/search";

export const dynamic = "force-dynamic";

/** Full-text search across every parseable harness's indexed sessions. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  if (q.length > SEARCH_QUERY_MAX_CHARS) {
    return NextResponse.json({ error: `Search query is limited to ${SEARCH_QUERY_MAX_CHARS} characters.` }, {
      status: 400,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  const limit = Number(url.searchParams.get("limit") ?? 50);
  const result = url.searchParams.get("coverage") === "skip"
    ? { hits: searchIndexedSessions(q, limit, url.searchParams.get("legacy")==="0"), index: null }
    : searchSessions(q, limit);
  return NextResponse.json(result.index?{...result,ledgerSessions:ledgerSearchCount()}:result, { headers: { "Cache-Control": "private, no-store" } });
}
