import { expedition, ideas, lenses } from "./inventions";
import { development } from "./development";
import type { Inspect } from "./trail";
import type { Trace } from "./genealogy";
import type { excavate } from "./dig";
import { inventory, allowedRoot } from "./project-files";
import { reconstruction, currentSource, type LabParams } from "./revisions";
import { sourceScan, splitName } from "./source-index";
import { study } from "./study";
import { reportStage } from "./trail";
import path from "node:path";
type Scan = (
  scope: (id: number) => boolean,
  terms: string[],
  semantic?: boolean,
  fast?: boolean,
  conversation?: boolean,
  paths?: boolean,
) => ReturnType<typeof excavate>;
type Project = { id: string; name: string; labels: string[] };
function stamp(value: string | undefined) {
  return value ? Date.parse(value + "T23:59:59.999Z") : Infinity;
}
function evidence(t: Trace) {
  return {
    at: t.at,
    source: t.source,
    turn: t.turn,
    href: t.href,
    role: t.role,
    text: t.text.slice(0, 490),
    similarity: t.similarity,
    kind:
      t.role === "user"
        ? "Request or mention"
        : (reportStage(t.text) ?? "Assistant mention"),
  };
}
export function lab(
  p: LabParams,
  projects: Project[],
  personal: Trace[],
  group: (id: number) => string,
  scan?: Scan,
  inspect?: Inspect,
  replayCache: { project?: string; turns?: Trace[] } = {},
) {
  const available = projects
    .filter((x) => x.labels.some((l) => allowedRoot(l)))
    .map(({ id, name }) => ({ id, name }));
  const selected = projects.find((x) => x.id === (p.group || available[0]?.id));
  const labels = selected?.labels ?? [];
  const historical = [
    ...lenses,
    "replay",
    "lost",
    "compare",
    "evolution",
    "matches",
  ].includes(p.lens ?? "");
  const { roots, ids, found, partial } = inventory(labels, "", [], historical);
  const repos = roots.map((r, i) => ({ name: path.basename(r), id: ids[i] }));
  const index = p.repoId ? ids.indexOf(p.repoId) : 0;
  const root = roots[index],
    repo = repos[index];
  const files = found
    .filter((x) => x.ref.startsWith(repo?.id + "/"))
    .map((x) => x.path);
  const q = p.fileQuery?.trim().toLowerCase() ?? "";
  const list = files.filter((x) => x.toLowerCase().includes(q));
  const target = p.fileRef || list[0] || "";
  const current =
    root && files.includes(target) && p.lens === "trace"
      ? currentSource(root, target, p)
      : undefined;
  const project = selected?.id ?? "";
  const scope = (id: number) => group(id) === project;
  const lens = p.lens ?? "git";
  let result: ReturnType<typeof development> | undefined;
  const atlas =
    lens === "ideas"
      ? ideas(
          personal,
          group,
          new Map(projects.map((x) => [x.id, x.name])),
          p.feature || "",
          p.group,
        )
      : undefined;
  const peers =
    lens === "bridges"
      ? available
          .flatMap((x) => {
            const inv = inventory(
              projects.find((z) => z.id === x.id)!.labels,
              "",
              [],
              true,
            );
            return inv.roots.map((value, i) => ({
              value,
              id: inv.ids[i],
              group: x.id,
              name: x.name + " / " + path.basename(value),
            }));
          })
          .filter((x) => x.id !== repo?.id)
      : [];
  const peer = p.peerId
    ? peers.find((x) => x.id === p.peerId)
    : (peers.find((x) => x.group === project) ?? peers[0]);
  let journey: ReturnType<typeof expedition> | undefined;
  if (root && historical && lens !== "ideas") {
    try {
      if (
        !["compare", "types", "bridges"].includes(lens) &&
        project !== replayCache.project
      ) {
        replayCache.turns =
          scan?.(scope, [], false, false, true, true).hits ?? [];
        replayCache.project = project;
      }
      if (lenses.includes(lens))
        journey = expedition(root, p, replayCache.turns ?? [], peer?.value);
      else
        result = development(
          root,
          p,
          lens === "compare" ? [] : (replayCache.turns ?? []),
          inspect,
        );
    } catch {
      /* Other checkouts remain selectable. */
    }
  }
  const git = root && lens === "git" ? reconstruction(root, p) : undefined;
  const file = git?.file ?? target;
  const symbol = p.symbol?.trim() ?? "";
  const phrase = p.feature?.trim() ?? "";
  const search =
    root && (lens === "find" || lens === "modules")
      ? sourceScan(root, files, phrase, p.fileRef ?? "", lens)
      : undefined;
  const until =
    p.instant ??
    ((p.rev || p.nextFrom) && git?.commit
      ? Math.min(stamp(p.asOf), git.commit.at + 999)
      : stamp(p.asOf));
  const references = (text: string, semantic = false, all = false) => {
    if (!text || !scan) return [];
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return scan(all ? () => true : scope, words, semantic, semantic)
      .hits.filter((t) => t.at <= until)
      .sort((a, b) => a.at - b.at || a.turn - b.turn);
  };
  const literal = (value: string) => {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const boundary = new RegExp(
      "(?<![a-zA-Z0-9_])" + escaped + "(?![a-zA-Z0-9_])",
      "i",
    );
    return references(value).filter((t) => boundary.test(t.text));
  };
  const exact =
    (lens === "trace" || lens === "git") && file
      ? literal(path.basename(file))
      : [];
  const symbols =
    (lens === "trace" || lens === "git") && symbol ? literal(symbol) : [];
  const concept = phrase || (symbol ? splitName(symbol) : "");
  const concepts =
    lens === "find" || (lens === "trace" && symbol)
      ? references(concept, true)
      : [];
  function sample(list: Trace[]) {
    const rows =
      list.length > 30 ? [...list.slice(0, 15), ...list.slice(-15)] : list;
    return { count: list.length, items: rows.map(evidence) };
  }
  const lineage = [];
  if (lens === "lineage" && phrase) {
    const matches = references(phrase, false, true);
    const candidates = available
      .map((x) => ({
        ...x,
        rows: matches.filter((t) => group(t.track) === x.id),
      }))
      .sort(
        (a, b) =>
          Number(b.id === project) - Number(a.id === project) ||
          b.rows.length - a.rows.length,
      );
    for (const c of candidates.slice(0, 6)) {
      const source = projects.find((x) => x.id === c.id)!;
      const inv =
        c.id === project
          ? { roots, ids, found }
          : inventory(source.labels, "", []);
      const slot = c.id === project ? index : 0;
      if (!inv.roots[slot]) continue;
      const local = inv.found
        .filter((x) => x.ref.startsWith(inv.ids[slot] + "/"))
        .map((x) => x.path);
      const hits = sourceScan(inv.roots[slot], local, phrase, "", "lineage");
      const words = splitName(phrase).split(/\s+/);
      const code = hits.results
        .filter((x) =>
          words.every((w) => splitName(x.file + " " + x.text).includes(w)),
        )
        .slice(0, 3);
      lineage.push({
        id: c.id,
        name: c.name,
        repo: inv.ids[slot],
        checkout: path.basename(inv.roots[slot]),
        code,
        read: hits.read,
        available: hits.available,
        first: c.rows[0] ? evidence(c.rows[0]) : undefined,
        last: c.rows.length > 1 ? evidence(c.rows.at(-1)!) : undefined,
        n: c.rows.length,
      });
    }
    lineage.sort(
      (a, b) => (a.first?.at ?? Infinity) - (b.first?.at ?? Infinity),
    );
  }
  const period = p.periodKey ?? new Date().toISOString().slice(0, 4);
  const end =
    period.length === 4
      ? period + "-12-31"
      : new Date(Date.UTC(+period.slice(0, 4), +period.slice(5), 0))
          .toISOString()
          .slice(0, 10);
  const edition =
    lens === "edition"
      ? study(
          personal,
          group,
          (id) => projects.find((x) => x.id === id)?.name ?? "Unassigned",
          {
            group: project,
            since: period + (period.length === 4 ? "-01-01" : "-01"),
            until: end,
            room: "edition",
          },
        )
      : undefined;
  let snapshot =
    root && edition
      ? reconstruction(root, {
          asOf: end,
          fileRef: p.fileRef,
          fileQuery: p.fileQuery || edition.mentioned[0]?.name,
        })
      : undefined;
  if (root && snapshot?.commit && !snapshot.file && !p.fileQuery && !p.fileRef)
    snapshot = reconstruction(root, { asOf: end });

  return {
    journey,
    atlas,
    peers: peers.map(({ id, group, name }) => ({ id, group, name })),
    peerId: peer?.id,
    development: result,
    available,
    repo,
    repos,
    group: project,
    name: selected?.name,
    partial,
    list: list.slice(0, 100),
    total: list.length,
    current,
    file,
    git,
    search,
    exact: sample(exact),
    symbols: sample(symbols),
    concepts: sample(concepts),
    lineage,
    edition,
    snapshot,
    end,
  };
}
