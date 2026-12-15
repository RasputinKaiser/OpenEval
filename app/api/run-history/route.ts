import { NextResponse } from "next/server";
import { runHistory } from "@/lib/run-history";
import { internalError } from "@/lib/api-http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const params = Object.fromEntries(new URL(request.url).searchParams);
    return NextResponse.json(runHistory(params), { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return internalError("Unable to read run history. Retry in a moment.");
  }
}
