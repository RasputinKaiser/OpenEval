import { indexedWindow } from "@/lib/atlas/window";
import { openMining } from "@/lib/mining/store";
import { allCollectionSources } from "@/lib/collection/sources";
import { z } from "zod";
import { resolveCollectionSession } from "@/lib/collection/resolver";
import { sparseSeek } from "@/lib/collection/sparse-transcript";
import { seekHermes } from "@/lib/mining/hermes";
import { redactDisplay } from "@/lib/redaction";
const schema = z.object({
  sourceId: z.string().min(1).max(180),
  sessionId: z.string().min(1).max(1024),
  revision: z.string().min(1).max(180),
  live: z.boolean().optional(),
  turn: z.number().int().positive().max(10000000),
});
const headers = { "Cache-Control": "private, no-store" };
export async function POST(req: Request) {
  const input = schema.safeParse(await req.json().catch(() => null));
  if (!input.success)
    return Response.json(
      { error: "Invalid turn reference." },
      { headers, status: 400 },
    );
  const { sourceId, sessionId, revision, turn } = input.data;
  const unavailable = () =>
    Response.json(
      {
        error:
          "The transcript changed or this turn is unavailable. Refresh the index or open the source.",
      },
      { headers, status: 409 },
    );
  function snapshot() {
    if (!allCollectionSources().some((s) => s.id === sourceId && s.parseable))
      return;
    const db = openMining();
    try {
      const data = indexedWindow(db, sourceId, sessionId, revision, turn);
      if (data) return Response.json(data, { headers });
    } finally {
      db.close();
    }
  }
  try {
    if (turn > 1000 && !revision.includes(":") && !input.data.live) {
      const indexed = snapshot();
      if (indexed) return indexed;
    }
    const resolved = resolveCollectionSession({ sourceId, sessionId });
    if (!resolved || !("file" in resolved)) return unavailable();
    const result = resolved.spec.format.endsWith("-sqlite")
      ? seekHermes(
          resolved.file,
          sessionId,
          revision,
          turn,
          resolved.spec.format === "opencode-sqlite",
        )
      : await sparseSeek(resolved, turn, revision);
    if (!result) return snapshot() ?? unavailable();
    if ("pending" in result)
      return (
        snapshot() ??
        Response.json(
          {
            error:
              "Indexed through turn " + result.count + ". Retry to continue.",
          },
          { headers, status: 202 },
        )
      );
    if (result.target !== turn - 1 || result.generation !== revision)
      return unavailable();
    const turns = result.turns.map((t, i) => ({
      num: result.start + i + 1,
      role: t.role,
      at: t.at,
      error: t.severity === "error",
      text: t.reasoning
        ? "Reasoning omitted"
        : redactDisplay(t.preview, { secrets: true }).slice(0, 3000),
    }));
    return Response.json(
      { turns, count: result.count, complete: result.complete },
      { headers },
    );
  } catch {
    return unavailable();
  }
}
