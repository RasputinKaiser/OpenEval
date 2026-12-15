import { NextResponse } from "next/server";
import { ReplayError } from "./service";
export function replayResponse(action: () => unknown): NextResponse {
  try { return NextResponse.json(action(), { headers: { "Cache-Control": "private, no-store" } }); }
  catch (error) {
    const status = error instanceof ReplayError ? error.status : 500;
    return NextResponse.json({ error: error instanceof ReplayError ? error.message : "Replay could not read this source. Retry or refresh the session.", refreshRequired: status === 409 }, { status, headers: { "Cache-Control": "private, no-store" } });
  }
}
