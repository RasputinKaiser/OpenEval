import path from "node:path";
import type { Trace } from "./genealogy";
import type { LabParams } from "./revisions";
import {
  commits,
  blobs,
  definitions,
  clean,
  type Frame,
} from "./history-index";
import { words } from "./museum";
import { matcher } from "./development";
import { splitName } from "./source-index";
import { cosine } from "./vector";
import { codeVectors } from "./code-vectors";
import { architecture } from "./type-graph";

export const lenses = ["ideas", "rebuild", "bridges", "types", "film"];
const stop = new Set(
  "class function const number static public string private partial namespace using return false true null default module code game files file main index script src test tests docs data model port read write update check change with from this that type value".split(
    " ",
  ),
);
const tokens = (s: string) => [
  ...new Set(
    (splitName(s).match(/[a-z]{3,}/g) ?? [])
      .map((x) => x.replace(/s$/, ""))
      .filter((x) => !stop.has(x)),
  ),
];
const day = 86400000;
function quote(t: Trace) {
  return {
    source: t.source,
    at: t.at,
    href: t.href,
    turn: t.turn,
    role: t.role,
    text: t.text.slice(0, 420),
  };
}
// Keep suggested semantic neighbors out of literal counts and time gaps.
export function ideaNeighbors(
  input: Trace[],
  query: string,
  group: (id: number) => string,
  names: Map<string, string>,
  focus?: string,
  encode = codeVectors,
) {
  const candidates = input.filter(
    (t) =>
      t.role === "user" &&
      t.at &&
      t.text.length >= 16 &&
      !t.text.toLowerCase().includes(query) &&
      names.has(group(t.track)) &&
      (!focus || group(t.track) === focus) &&
      !/^\s*(?:<|# AGENTS|You are |\[task)/i.test(t.text),
  );
  const count = Math.min(candidates.length, 2400);
  const sample = Array.from(
    { length: count },
    (_, i) => candidates[Math.floor((i * candidates.length) / count)],
  );
  const result: {
    hit: ReturnType<typeof quote>;
    similarity: number;
    id: string;
    name: string;
  }[] = [];
  if (!count || !query.trim())
    return { items: result, compared: 0, available: candidates.length };
  try {
    const { vectors } = encode(
      query,
      sample.map((t) => t.text.slice(0, 360)),
    );
    if (!vectors[0]?.length)
      return { items: result, compared: 0, available: candidates.length };
    const seen = new Set<number>();
    const ranked = sample
      .map((t, i) => ({ t, similarity: cosine(vectors[0], vectors[i + 1]) }))
      .filter((x) => x.similarity >= 0.46)
      .sort((a, b) => b.similarity - a.similarity);
    for (const { t, similarity } of ranked) {
      if (seen.has(t.track)) continue;
      seen.add(t.track);
      const id = group(t.track);
      result.push({ id, name: names.get(id)!, similarity, hit: quote(t) });
      if (result.length === 10) break;
    }
    return { items: result, compared: count, available: candidates.length };
  } catch {
    return { items: result, compared: 0, available: candidates.length };
  }
}
export function ideas(
  input: Trace[],
  group: (id: number) => string,
  names: Map<string, string>,
  query: string,
  focus?: string,
) {
  const clusters = new Map<string, Trace[]>();
  const search = query.toLowerCase().trim();
  for (const t of input) {
    if (t.role !== "user" || !t.at || !names.has(group(t.track))) continue;
    const text = t.text.toLowerCase();
    if (search) {
      if (text.includes(search)) {
        const rows = clusters.get(search) ?? [];
        rows.push(t);
        clusters.set(search, rows);
      }
      continue;
    }
    if (
      /<(?:environment|system|user_message|turn_|command|instructions)|goal-role|allowed_files|worker task|^# agents\.md|^you are |^\[task|^\{/.test(
        text,
      )
    )
      continue;
    const accepted = new Set(words(text));
    const seen = new Set<string>();
    for (const m of text.matchAll(/(?=\b([a-z]{4,22} [a-z]{4,22})\b)/g)) {
      const term = m[1];
      if (
        /fully implemented|higher quality|completed|normally|preserved|across|usage limit|chunk|returned|successfully|approval|process|finished|thinking|tooling|maximum|enabled|selected|reported|execution|authorized|automatically|parallel|explicit|always|possibly|available|quality public|please|important|failed|following|during|constraints|assigned|existing|requirements|checkpoint|already|provided|timeout|perform|minutes|workspace|lastest|latest|personal|remaining|without|resources|worker|running|related|between|directly|actually|want|could|would|continue|currently|review|realistic|eventually|otherwise|earlier|something|attempt|enough|taking|because|locally/.test(
          term,
        )
      )
        continue;
      if (
        !term.includes(" ") ||
        !term.split(" ").every((w) => accepted.has(w)) ||
        seen.has(term)
      )
        continue;
      seen.add(term);
      const rows = clusters.get(term) ?? [];
      rows.push(t);
      clusters.set(term, rows);
    }
  }
  const list = [];
  for (const [name, items] of clusters) {
    if (!search && items.length < 2) continue;
    const sorted = items.sort((a, b) => a.at - b.at);
    const first = sorted[0].at,
      last = sorted.at(-1)!.at;
    const projects = new Map<string, Trace[]>();
    const chats = new Set<number>(),
      harnesses = new Set<string>();
    let gap = 0,
      resume = 0;
    sorted.forEach((t, i) => {
      const id = group(t.track);
      chats.add(t.track);
      harnesses.add(t.source);
      const hits = projects.get(id) ?? [];
      hits.push(t);
      projects.set(id, hits);
      if (i && t.at - sorted[i - 1].at > gap) {
        gap = t.at - sorted[i - 1].at;
        resume = i;
      }
    });
    if (focus && !projects.has(focus)) continue;
    if (
      !search &&
      (chats.size < 2 ||
        last - first < day ||
        new Set(items.map((t) => t.text.slice(0, 120))).size < 2)
    )
      continue;
    const intent = items.filter((t) =>
      /\b(?:build|idea|add|design|experiment|create|make|invent|implement|improve|develop|explore|prototype|visualize|integrate|feature)\b/i.test(
        t.text,
      ),
    ).length;
    const score =
      (1 + intent / items.length) *
      Math.log2(1 + chats.size) *
      Math.log2(2 + gap / day) *
      (1 + Math.min(projects.size, 4) / 3);
    list.push({
      name,
      first,
      last,
      gap: Math.floor(gap / day),
      gapStart: sorted[Math.max(0, resume - 1)].at,
      gapEnd: sorted[resume].at,
      count: items.length,
      chats: chats.size,
      score,
      harnesses: [...harnesses],
      projects: [...projects]
        .map(([id, ts]) => ({
          id,
          name: names.get(id)!,
          count: ts.length,
          dates: ts.slice(0, 120).map((t) => t.at),
        }))
        .sort((a, b) => b.count - a.count),
      samples: [
        ...new Set([
          sorted[0],
          sorted[Math.max(0, resume - 1)],
          sorted[resume],
          sorted.at(-1)!,
          ...[...projects.values()].map((x) => x[0]),
          ...sorted,
        ]),
      ]
        .slice(0, search ? 40 : 8)
        .sort((a, b) => a.at - b.at)
        .map((t) => ({ ...quote(t), id: group(t.track) })),
    });
  }
  return {
    related: search
      ? ideaNeighbors(input, search, group, names, focus)
      : undefined,
    read: input.length,
    total: list.length,
    items: list.sort((a, b) => b.score - a.score).slice(0, 64),
  };
}
type Entry = {
  file: string;
  id: string;
  rev: string;
  removed: boolean;
  at: number;
};
const stamp = (f: Frame) => ({
  title: f.title,
  sha: f.sha,
  at: f.at,
  parent: f.parent,
});
function catalog(history: Frame[]) {
  const entries = new Map<string, Entry>();
  for (const f of history)
    for (const c of f.files) {
      if (!entries.has(c.file))
        entries.set(c.file, {
          file: c.file,
          id: c.oid || c.old,
          rev: c.oid ? history[0].sha : f.parent,
          removed: !c.oid,
          at: f.at,
        });
      if (c.former !== c.file && !entries.has(c.former))
        entries.set(c.former, {
          file: c.former,
          id: c.old,
          rev: f.parent,
          removed: true,
          at: f.at,
        });
    }
  return [...entries.values()].filter(
    (x) => x.rev && x.id && !x.file.endsWith(".md"),
  );
}
function overlap(a: string[], b: Set<string>) {
  return a.filter((x) => b.has(x));
}
function inspect(
  root: string,
  history: Frame[],
  query: string,
  focus: string,
  related?: Set<string>,
  limit = 1200,
) {
  const terms = tokens(query);
  const candidates = catalog(history)
    .map((e) => ({
      ...e,
      score: overlap(terms, new Set(tokens(e.file))).length,
      priority: Number(e.file === focus),
    }))
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        b.score - a.score ||
        Number(a.removed) - Number(b.removed) ||
        b.at - a.at,
    );
  const ids = candidates.slice(0, limit);
  const data = blobs(
    root,
    ids.map((e) => e.id),
    related ? 26000000 : 12500000,
  );
  const sources = [];
  for (const e of ids) {
    const text = data.get(e.id);
    if (!text) continue;
    const bodyTerms = new Set<string>();
    if (related || e.file === focus || (!focus && sources.length < 10)) {
      for (const m of text.slice(0, 60000).matchAll(/\b[A-Za-z]{5,26}\b/g)) {
        const w = m[0].toLowerCase();
        if (
          (!related || related.has(w)) &&
          !stop.has(w) &&
          !/secret|token|password|credential|private|access|copyright/.test(w)
        )
          bodyTerms.add(w);
        if (bodyTerms.size >= 420) break;
      }
    }
    const defs = definitions(text);
    const pathWords = tokens(e.file);
    const ids = defs.map((d) => d.name);
    const identifiers = tokens(ids.join(" "));
    const lexicon = new Set([...pathWords, ...identifiers]);
    const hits = overlap(terms, lexicon);
    const relevant =
      defs.find((d) => tokens(d.name).some((x) => terms.includes(x))) ??
      defs[0];
    const line = relevant?.line ?? 1;
    const preview =
      relevant?.preview ?? text.split("\n", 5).map(clean).join("\n");
    sources.push({
      ...e,
      score: e.score * 4 + hits.length * 2,
      lexicon,
      bodyTerms,
      ids,
      line,
      preview,
      signature: splitName(e.file + " " + ids.slice(0, 24).join(" ")).slice(
        0,
        500,
      ),
    });
  }
  return { sources, total: candidates.length, read: sources.length };
}
type Source = ReturnType<typeof inspect>["sources"][number];
function sample(s: Source) {
  const { file, rev, removed, line, preview, at } = s;
  return { file, rev, removed, line, preview, at, names: s.ids.slice(0, 12) };
}
export function lineage(
  root: string,
  history: Frame[],
  other: string,
  p: LabParams,
) {
  const query = p.feature || p.fileRef || "";
  const left = inspect(root, history, query, p.fileRef || "");
  const a =
    left.sources.find((x) => x.file === p.fileRef) ??
    left.sources.find((x) => x.score > 0) ??
    (!query ? left.sources[0] : undefined);
  const right = inspect(
    other,
    commits(other),
    query +
      " " +
      (a?.signature ?? "") +
      " " +
      [...(a?.bodyTerms ?? [])].join(" "),
    "",
    a?.bodyTerms,
  );
  const options = left.sources
    .filter((x) => x.score > 0 || !query || x.file === a?.file)
    .slice(0, 100)
    .map((x) => x.file);
  if (!a)
    return {
      options,
      read: left.read,
      total: left.total,
      compared: right.read,
      available: right.total,
      items: [],
      anchor: undefined,
      semantic: false,
    };
  let vectors: Buffer[] = [];
  try {
    vectors = codeVectors(
      a.signature,
      right.sources.map((x) => x.signature),
    ).vectors;
  } catch {
    /* Identifiers remain usable. */
  }
  const keys = [...a.lexicon];
  const freq = new Map<string, number>();
  for (const b of right.sources)
    for (const w of b.bodyTerms) freq.set(w, (freq.get(w) ?? 0) + 1);
  const matches = right.sources
    .map((b, i) => {
      const shared = overlap(keys, b.lexicon);
      const exact = a.ids.filter((x) => x.length > 5 && b.ids.includes(x));
      const similarity =
        vectors[0]?.length && vectors[i + 1]?.length
          ? cosine(vectors[0], vectors[i + 1])
          : 0;
      const rare = [...b.bodyTerms]
        .filter((w) => (freq.get(w) ?? 0) <= Math.max(2, right.read * 0.035))
        .sort((x, y) => freq.get(x)! - freq.get(y)!)
        .slice(0, 8);
      const weight = rare.reduce(
        (n, w) => n + Math.log(1 + right.read / freq.get(w)!) / 2,
        0,
      );
      const score =
        weight +
        exact.length * 10 +
        shared.length * 2 +
        similarity * 4 +
        overlap(tokens(query), b.lexicon).length * 2 +
        overlap(tokens(query), new Set(tokens(b.file))).length * 3 +
        (shared.length / Math.sqrt(1 + b.lexicon.size)) * 5;
      return {
        source: sample(b),
        rare,
        exact: exact.slice(0, 8),
        shared: shared.slice(0, 12),
        similarity,
        score,
      };
    })
    .filter(
      (x) =>
        x.shared.length ||
        x.exact.length ||
        x.rare.length >= 2 ||
        x.similarity > 0.63,
    )
    .sort((a, b) => b.score - a.score);
  return {
    anchor: sample(a),
    options,
    read: left.read,
    total: left.total,
    compared: right.read,
    available: right.total,
    items: matches.slice(0, 24),
    semantic: !!vectors[0]?.length,
  };
}
export function reconstruct(
  root: string,
  history: Frame[],
  turns: Trace[],
  p: LabParams,
) {
  const q = p.feature?.trim() || "";
  const terms = tokens(q);
  const focus = p.fileRef;
  const deleted = new Map<string, { file: string; frame: Frame }>();
  const live = new Set<string>();
  for (const f of history)
    for (const c of f.files) {
      if (
        !live.has(c.file) &&
        !deleted.has(c.file) &&
        !c.oid &&
        !c.file.endsWith(".md")
      )
        deleted.set(c.file, { file: c.file, frame: f });
      live.add(c.file);
    }
  const suggestions = [...deleted.values()]
    .slice(0, 60)
    .map(({ file, frame }) => ({ file, ...stamp(frame) }));
  const matches = (s: string) =>
    terms.length
      ? terms.every((x) => splitName(s).includes(x))
      : !!q && s.toLowerCase().includes(q.toLowerCase());
  const anchor =
    focus || (!q && p.lens !== "film" ? suggestions[0]?.file : undefined);
  const whole = !q && !anchor;
  // Resolve an idea mentioned in prose to paths explicitly cited in those turns.
  // Keep these separate from literal matches on Git subjects and filenames.
  const cited = new Map<string, number>();
  const termsInTurns = q && !focus ? turns.filter((t) => matches(t.text)) : [];
  if (termsInTurns.length) {
    const known = new Map<string, string | null>();
    for (const file of live) {
      const name = path.basename(file).toLowerCase();
      known.set(name, known.has(name) ? null : file);
    }
    for (const t of termsInTurns) {
      const found = new Set<string>();
      for (const word of (t.text + " " + (t.sourceMentions ?? ""))
        .toLowerCase()
        .match(/[a-z0-9_.-]+\.[a-z0-9]+/g) ?? []) {
        const file = known.get(word);
        if (file && !/^(?:index|page|test|main|game|readme)\./.test(word))
          found.add(file);
      }
      for (const file of found) cited.set(file, (cited.get(file) ?? 0) + 1);
    }
  }
  const aliases = new Set(anchor ? [anchor] : []);
  if (anchor)
    for (const f of history)
      for (const c of f.files) if (aliases.has(c.file)) aliases.add(c.former);
  const seeds = new Set<string>();
  const primary: Frame[] = [];
  for (const f of history) {
    const files = f.files.filter((c) =>
      anchor ? aliases.has(c.file) || aliases.has(c.former) : matches(c.file),
    );
    for (const c of files) {
      seeds.add(c.file);
      seeds.add(c.former);
    }
    if (
      files.length ||
      (!anchor && matches(f.title)) ||
      (whole && f.files.length)
    )
      primary.push(f);
  }
  if (!primary.length && cited.size) {
    const top = [...cited].sort((a, b) => b[1] - a[1]).slice(0, 5);
    for (const [file] of top) seeds.add(file);
    for (const f of history)
      if (f.files.some((c) => seeds.has(c.file))) primary.push(f);
  }
  const count = new Map<string, number>();
  for (const f of primary)
    for (const c of f.files)
      if (!seeds.has(c.file) && f.files.length <= 80)
        count.set(c.file, (count.get(c.file) ?? 0) + 1);
  const companions = [...count].sort((a, b) => b[1] - a[1]).slice(0, 12);
  const paths = [
    ...new Set([
      ...(anchor ? [anchor] : []),
      ...seeds,
      ...cited.keys(),
      ...companions.map((x) => x[0]),
    ]),
  ].slice(0, 36);
  const timeline = primary.slice().reverse();
  const frames =
    timeline.length <= 48
      ? timeline
      : Array.from(
          { length: 48 },
          (_, i) => timeline[Math.round((i * (timeline.length - 1)) / 47)],
        );
  const selected = timeline.find((x) => x.sha === p.rev);
  if (selected && !frames.includes(selected)) {
    frames.push(selected);
    frames.sort((a, b) => timeline.indexOf(a) - timeline.indexOf(b));
  }
  const find = matcher(turns);
  const points = frames.map((f) => {
    const c =
      f.files.find((x) => x.file === anchor) ??
      f.files.find((x) => seeds.has(x.file)) ??
      f.files[0];
    const relevant = f.files.filter(
      (x) => whole || seeds.has(x.file) || !seeds.size,
    );
    return {
      ...stamp(f),
      links: find(f, relevant, [], false, 2),
      files: f.files.length,
      c,
    };
  });
  const data = blobs(
    root,
    points.flatMap((x) => (x.c ? [x.c.old, x.c.oid] : [])),
  );
  const bySha = new Map(primary.map((f) => [f.sha, f]));
  const fstats = (sha: string, kind: string) =>
    bySha.get(sha)!.files.filter((c) => c.kind === kind).length;
  const events = points.map(({ c, ...x }) => {
    const old = c ? data.get(c.old) : undefined,
      now = c ? data.get(c.oid) : undefined;
    const a = old?.split("\n") ?? [],
      b = now?.split("\n") ?? [];
    let line = 0;
    while (line < a.length && a[line] === b[line]) line++;
    const excerpt = (rows: string[]) =>
      rows
        .slice(line, line + 8)
        .map(clean)
        .join("\n");
    return {
      ...x,
      file: c?.file,
      former: c?.former,
      kind: c?.kind,
      line: line + 1,
      added: fstats(x.sha, "A"),
      removed: fstats(x.sha, "D"),
      moved: fstats(x.sha, "R"),
      before: excerpt(a),
      after: excerpt(b),
    };
  });
  // Companion edits are useful leads, not evidence that a turn mentioned
  // the selected file. Only accept a bare name when unique in this history.
  const names = new Map<string, number>();
  for (const file of live) {
    const name = path.basename(file).toLowerCase();
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  const relevantPaths = [...(anchor ? aliases : seeds)].map((x) =>
    x.toLowerCase(),
  );
  const uniqueNames = new Set(
    relevantPaths
      .map((x) => path.basename(x))
      .filter((x) => names.get(x) === 1),
  );
  const refs = turns
    .filter((t) => {
      if (!anchor && q && matches(t.text)) return true;
      if (!relevantPaths.length) return false;
      const text = (t.text + " " + (t.sourceMentions ?? "")).toLowerCase();
      const files = text.match(/[a-z0-9_.\/-]+\.[a-z0-9]+/g) ?? [];
      return files.some(
        (file) =>
          uniqueNames.has(path.basename(file)) ||
          relevantPaths.some((x) => file === x || file.endsWith("/" + x)),
      );
    })
    .sort((a, b) => a.at - b.at);
  const evidence =
    refs.length <= 20 ? refs : [...refs.slice(0, 10), ...refs.slice(-10)];
  return {
    suggestions,
    anchor,
    primary: primary.length,
    events,
    paths: paths.map((file) => ({
      file,
      removed: deleted.has(file),
      mentions: cited.get(file),
      hits: count.get(file),
      direct: seeds.has(file),
    })),
    viaCitation:
      !anchor && !!q && seeds.size > 0 && [...seeds].every((x) => !matches(x)),
    references: refs.length,
    quotes: evidence.map(quote),
  };
}
export function expedition(
  root: string,
  p: LabParams,
  turns: Trace[],
  other?: string,
) {
  const history = commits(root);
  const rev = p.rev
    ? history.find((f) => f.sha === p.rev)?.sha
    : history[0].sha;
  if (!rev) throw Error("Revision unavailable");
  return {
    head: history[0].sha,
    count: history.length,
    graph:
      p.lens === "types"
        ? architecture(root, rev, p.feature ?? "", p.fileRef ?? "")
        : undefined,
    lineage:
      p.lens === "bridges" && other
        ? lineage(root, history, other, p)
        : undefined,
    story:
      p.lens === "rebuild" || p.lens === "film"
        ? reconstruct(root, history, turns, p)
        : undefined,
  };
}
