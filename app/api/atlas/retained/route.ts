import { retainedTurn } from "@/lib/atlas/retained-read";
import { retainedLocation } from "@/lib/transcript-location";
export async function POST(req: Request) {
  const p = retainedLocation.safeParse(await req.json().catch(() => null));
  const headers = { "Cache-Control": "private, no-store" };
  if (p.success)
    try {
      const r = retainedTurn(p.data.rev, p.data.turn, p.data.offset);
      if (r) return Response.json(r, { headers });
    } catch {
      /* unavailable, never switch revisions */
    }
  return Response.json(
    { error: "Indexed turn unavailable" },
    { headers, status: 404 },
  );
}
