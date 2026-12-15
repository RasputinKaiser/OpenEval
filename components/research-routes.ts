import type { LabParams } from "@/lib/atlas/revisions";
export type ResearchSelection = LabParams & { peerFile?: string };
export function researchUrl(p: ResearchSelection, route: string) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p))
    if (k !== "lens" && v) q.set(k, String(v));
  return "/" + route + "#" + p.lens + "?" + q;
}
export function routeFor(route: string) {
  const url = (p: ResearchSelection, target = route) => researchUrl(p, target);
  const go = (p: ResearchSelection) => {
    location.hash = url(p).split("#")[1];
  };
  return { url, go };
}
export function parseResearch<M extends string>(
  hash: string,
  modes: Record<M, unknown>,
  fallback: M,
) {
  const [name, query] = hash.replace(/^#/, "").split("?");
  const lens = Object.hasOwn(modes, name) ? (name as M) : fallback;
  const params = new URLSearchParams(query);
  const state: ResearchSelection & { lens: M } = { lens };
  for (const k of [
    "group",
    "repoId",
    "peerId",
    "peerFile",
    "fileRef",
    "fileQuery",
    "symbol",
    "feature",
    "asOf",
    "rev",
    "baseRev",
    "nextFrom",
    "periodKey",
  ] as const) {
    const v = params.get(k);
    if (v) state[k] = v;
  }
  for (const k of ["instant", "line"] as const) {
    const n = Number(params.get(k));
    if (Number.isSafeInteger(n) && n > 0) state[k] = n;
  }
  if (lens === "edition" && !state.periodKey)
    state.periodKey = new Date().toISOString().slice(0, 4);
  return state;
}
