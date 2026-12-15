import Database from "better-sqlite3";
import path from "node:path";
import { ROOT } from "@/lib/config";
import {
  InvalidHistoryQuery,
  searchHistory,
  searchReplayEvents,
  parseHistoryQuery,
} from "@/lib/collection/history-search";

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  let db: Database.Database | undefined;
  let events = false;
  try {
    const body = await request.json().catch(() => null);
    if (typeof body?.query !== "string") throw new InvalidHistoryQuery("Enter a search query.");
    events = body.mode === "events";
    if (events) {
      db = new Database(path.join(ROOT, "data", "replay.db"), { readonly: true, timeout: 1500 });
      return Response.json(searchReplayEvents(db, body.query, body.offset, body), { headers });
    }
    parseHistoryQuery(body.query);
    db = new Database(path.join(ROOT, "data", "live-cache.db"), { readonly: true, timeout: 1500 });
    return Response.json(searchHistory(db, body.query, body.offset, body), { headers });
  } catch (error) {
    const invalid = error instanceof InvalidHistoryQuery;
    return Response.json(
      {
        error: invalid
          ? error.message
          : events
            ? "Replay index unavailable. Open a session in Replay to index events."
            : "Search index unavailable. Check indexing in Collection and retry.",
      },
      { status: invalid ? 400 : 503, headers },
    );
  } finally {
    db?.close();
  }
}
