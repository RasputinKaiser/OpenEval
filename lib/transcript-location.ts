import { z } from "zod";

// Live file and ledger readers use different coordinates. Retained text
// belongs to a specific immutable generation and never resolves by session ID.
export const retainedLocation = z.object({
  rev: z.string().regex(/^(archive:ta_[a-f0-9]{40}|tail:[0-9a-f-]{36})$/),
  turn: z.coerce.number().int().positive().safe(),
  offset: z.coerce.number().int().min(0).safe().default(0),
});
export const retainedPageSize = 12000;
type SessionRef = { source: string; session: string; revision: string };
type Location =
  | ({ kind: "session"; turn: number } & SessionRef)
  | ({ kind: "retained" } & z.output<typeof retainedLocation>);

export function transcriptHref(ref: Location) {
  if (ref.kind === "retained")
    return (
      "/passages/read#" +
      new URLSearchParams({
        rev: ref.rev,
        turn: String(ref.turn),
        offset: String(ref.offset),
      })
    );
  const q = new URLSearchParams({
    sourceId: ref.source,
    sessionId: ref.session,
  });
  const ledger = /^(hermes|opencode):/.test(ref.revision);
  q.set(ledger ? "hermesRevision" : "revision", ref.revision);
  q.set(ledger ? "turn" : "seek", String(ref.turn));
  return "/collection/session?" + q;
}
export function sessionEvidenceHref(row: SessionRef, turn: number) {
  return transcriptHref({
    kind: "session",
    source: row.source,
    session: row.session,
    revision: row.revision,
    turn,
  });
}
