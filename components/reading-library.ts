import {sessionEvidenceHref} from "../lib/transcript-location";
import { browserList } from "./browser-list";
import { z } from "zod";
import { positionUrl } from "./transcript-reader";
import type { Clip } from "./reading-shelf";

export function transcriptLink(raw: string) {
  if (!raw.startsWith("/collection/session?") || raw.length > 10000) return;
  const u = new URL(raw, "http://localhost");
  if (
    u.pathname !== "/collection/session" ||
    !u.searchParams.get("sourceId") ||
    !u.searchParams.get("sessionId")
  )
    return;
  const clean = new URLSearchParams();
  for (const k of [
    "sourceId",
    "sessionId",
    "record",
    "expansion",
    "row",
    "readerCheck",
    "turn",
    "seek",
    "generation",
    "revision",
    "hermesRevision",
  ]) {
    const v = u.searchParams.get(k);
    if (v) clean.set(k, v);
  }
  return u.pathname + "?" + clean;
}
export function readerLink(
  source: string,
  session: string,
  key: string,
  turn: number,
  revision?: string,
) {
  const q = new URLSearchParams({ sourceId: source, sessionId: session });
  if (revision && turn > 0) {
    return transcriptLink(sessionEvidenceHref({source,session,revision},turn))!;
  }
  return transcriptLink(
    positionUrl(source, session, key) || "/collection/session?" + q,
  )!;
}
export function investigate(
  link: string,
  feature = "",
  group = "",
  repoId = "",
) {
  const q = new URLSearchParams();
  if (link) q.set("read", link);
  if (feature) q.set("feature", feature);
  if (group) q.set("group", group);
  if (repoId) q.set("repoId", repoId);
  return "/investigate#" + q;
}
const key = "oe.reading.library.v1";
const item = z.object({
  id: z.string().max(3000),
  href: z.string().refine((x) => transcriptLink(x) === x),
  source: z.string().max(160),
  turn: z.number().int().nonnegative(),
  at: z.number(),
  title: z.string().max(140),
  folder: z.string().max(70),
  note: z.string().max(2400),
  pinned: z.boolean(),
  done: z.boolean(),
});
export type Reading = z.infer<typeof item>;
const schema = z.array(item).max(250);
export const {
  read: library,
  write: writeLibrary,
  useRows: useReading,
} = browserList(key, schema.parse, "oe-library");
export function recent(
  source: string,
  session: string,
  href: string,
  turn: number,
  at = Date.now(),
) {
  const rows = library(),
    id = JSON.stringify([source, session]),
    prev = rows.find((x) => x.id === id);
  if (prev?.href === href && at - prev.at < 30000) return rows;
  const entry = {
    title: "",
    folder: "",
    note: "",
    pinned: false,
    done: false,
    ...prev,
    id,
    source,
    href,
    turn,
    at,
  };
  const kept = rows.filter((x) => x.id !== id);
  if (kept.length >= 250) {
    let evict = kept.length - 1;
    while (evict >= 0) {
      const x = kept[evict];
      if (!x.folder && !x.title && !x.note && !x.pinned && !x.done) break;
      evict--;
    }
    if (evict < 0) return rows;
    kept.splice(evict, 1);
  }
  return writeLibrary([entry, ...kept]);
}
export function clipLink(x: Clip) {
  return positionUrl(x.source, x.session, x.key)!;
}
