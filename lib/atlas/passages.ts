import { growingTracks, mergePassages, hasGrowingIndex } from "./join-passages";
import { transcriptHref } from "../transcript-location";
import { projectGroupKey, projectName, repository } from "./genealogy";
import { excavate, type depthReader } from "./dig";
import type { AtlasParams } from "./query";
import type { Trace } from "./genealogy";

export function organize(hits: Trace[], p: AtlasParams) {
  const filtered = hits.filter(
    (h) =>
      (!p.role || h.role === p.role) &&
      (!p.since || h.at >= Date.parse(p.since)) &&
      (!p.until || h.at < Date.parse(p.until) + 86400000),
  );
  const exact = filtered
    .filter((x) => x.similarity == null)
    .sort((a, b) => (p.sort === "first" ? a.at - b.at : b.at - a.at));
  const related = filtered
    .filter((x) => x.similarity != null)
    .sort((a, b) => b.similarity! - a.similarity!);
  const distinct = new Map<number, Trace>();
  for (const h of related) if (!distinct.has(h.track)) distinct.set(h.track, h);
  const page = Math.min(
    Math.max(1, p.page || 1),
    Math.max(1, Math.ceil(exact.length / 24)),
  );
  return {
    exact: exact.slice((page - 1) * 24, page * 24),
    total: exact.length,
    chats: new Set(exact.map((h) => h.track)).size,
    page,
    related: [...distinct.values()].slice(0, 16),
  };
}
export function passages(
  tracks: Parameters<typeof excavate>[0],
  p: AtlasParams,
  reader?: ReturnType<typeof depthReader>,
) {
  const phrase = p.feature?.trim().toLowerCase();
  if (!phrase || phrase.length < 2) return;
  const { hits, stats } = excavate(
    tracks,
    () => true,
    [phrase],
    p.automation,
    p.semantic,
    undefined,
    true,
    false,
    reader,
    false,
    p,
  );
  let growing:
    | {
        logs: number;
        covered: number;
        duplicates: number;
        turns: number;
        failed: number;
      }
    | undefined;
  if (p.corpus === "combined") {
    try {
      if (!hasGrowingIndex())
        growing = { logs: 0, covered: 0, turns: 0, duplicates: 0, failed: 0 };
      else {
        const extra = growingTracks(tracks, p);
        const tail = excavate(
          extra.tracks,
          () => true,
          [phrase],
          p.automation,
          p.semantic,
          undefined,
          true,
          false,
          extra.reader,
          false,
          p,
        );
        const duplicates = mergePassages(
          hits,
          tail.hits,
          extra.tracks,
          extra.paired,
        );
        growing = {
          logs: tail.stats.sessions,
          covered: tail.stats.covered,
          turns: tail.stats.rows,
          duplicates,
          failed: tail.stats.failed,
        };
        stats.failed += tail.stats.failed;
        stats.capped ||= tail.stats.capped;
        stats.spans += tail.stats.spans;
      }
    } catch {
      stats.failed++;
    }
  }
  const results = organize(hits, p);
  const groups = new Map<string, string>();
  function attach(hit: Trace) {
    delete hit.proof;
    if (hit.href.startsWith("/passages/read#"))
      return { ...hit, group: undefined };
    if (p.corpus === "archive" || p.corpus === "tail") {
      const rev = tracks.get(hit.track)!.revision;
      return {
        ...hit,
        group: undefined,
        href: transcriptHref({
          kind: "retained",
          rev,
          turn: hit.turn,
          offset: hit.offset || 0,
        }),
      };
    }
    if (!groups.has(hit.project)) {
      const name = projectName(hit.project),
        repo = name ? repository(hit.project) : undefined;
      groups.set(
        hit.project,
        repo || name === "Kin & Timber" || name === "OpenEval"
          ? projectGroupKey(name, repo)
          : "",
      );
    }
    return { ...hit, group: groups.get(hit.project) };
  }
  return {
    ...results,
    growing,
    exact: results.exact.map(attach),
    related: results.related.map(attach),
    stats,
  };
}
