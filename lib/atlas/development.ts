import path from "node:path";
import type { Trace } from "./genealogy";
import type { Inspect } from "./trail";
import { tree, type LabParams } from "./revisions";
import {
  commits,
  blobs,
  definitions,
  visible,
  structure,
  clean,
  type Frame,
  type Change,
} from "./history-index";

const day = 86400000;
const stamp = ({ sha, at, title, parent, files }: Frame) => ({
  sha,
  at,
  title,
  parent,
  count: files.length,
});
const words = (s: string) =>
  s.toLowerCase().match(/[a-z0-9_-]+(?:\.[a-z0-9_-]+)*/g) ?? [];
function quote(t: Trace) {
  return {
    href: t.href,
    turn: t.turn,
    at: t.at,
    source: t.source,
    text: t.text.slice(0, 380),
    role: t.role,
  };
}
// Index once per selection so even the oldest commits can be searched without
// comparing every message against every path in every revision.
export function matcher(input: Trace[], inspect?: Inspect) {
  const rows = input.map((t) => ({
    t,
    text: (t.text + " " + (t.sourceMentions ?? "")).toLowerCase(),
  }));
  const symbolRows = new Map<string, number[]>();
  const byToken = new Map<string, number[]>();
  rows.forEach(({ text }, i) => {
    for (const w of new Set(words(text))) {
      if (w.length >= 6 && !w.includes(".")) {
        const list = symbolRows.get(w) ?? [];
        list.push(i);
        symbolRows.set(w, list);
      }
      if (!w.includes(".") && !/^[0-9a-f]{7,64}$/.test(w)) continue;
      const k = w.includes(".") ? w : w.slice(0, 7);
      const ids = byToken.get(k) ?? [];
      ids.push(i);
      byToken.set(k, ids);
    }
  });
  return (
    f: Frame,
    files = f.files,
    symbols: string[] = [],
    before = false,
    limit = 4,
  ) => {
    const hits = new Map<number, { score: number; why: Set<string> }>();
    function add(i: number, why: string, n: number) {
      const t = rows[i].t;
      if (before && t.at > f.at + 999) return;
      const h = hits.get(i) ?? { score: 0, why: new Set<string>() };
      h.why.add(why);
      h.score = Math.max(h.score, n);
      hits.set(i, h);
    }
    for (const i of byToken.get(f.sha.slice(0, 7)) ?? []) {
      if (words(rows[i].text).some((w) => w.length >= 7 && f.sha.startsWith(w)))
        add(i, "Commit ID", 100);
    }
    for (const file of new Set(files.flatMap((c) => [c.file, c.former]))) {
      const base = path.basename(file).toLowerCase();
      for (const i of byToken.get(base) ?? []) {
        const { text, t } = rows[i];
        if (Math.abs(t.at - f.at) > 7 * day) continue;
        const exact =
          file.includes("/") &&
          text
            .split(file.toLowerCase())
            .slice(0, -1)
            .some((prefix) => !/[a-z0-9_.-]$/.test(prefix));
        if (
          exact ||
          !/^((readme|index|main|test|package|page|layout|route)\.)/.test(base)
        )
          add(i, exact ? file : base, exact ? 65 : 40);
      }
    }
    if (symbols.length) {
      const names = new Map(
        symbols.filter((s) => s.length >= 6).map((s) => [s.toLowerCase(), s]),
      );
      for (const [w, name] of names)
        for (const i of symbolRows.get(w) ?? [])
          if (Math.abs(rows[i].t.at - f.at) <= 7 * day) add(i, name, 55);
    }
    return [...hits]
      .map(([i, h]) => {
        const t = rows[i].t;
        return {
          i,
          t,
          score:
            h.score +
            Math.min(12, (h.why.size - 1) * 4) +
            18 / (1 + Math.abs(f.at - t.at) / 3600000),
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ i, t, score }) => {
        const actions =
          t.role === "user" && inspect && t.at <= f.at + 999
            ? inspect(t, t.at, Math.min(f.at + 999, t.at + day)).slice(0, 3)
            : [];
        return {
          ...quote(t),
          score,
          why: [...hits.get(i)!.why].slice(0, 12),
          beyond: [...hits.get(i)!.why].some(
            (w) =>
              w !== "Commit ID" &&
              !t.text.slice(0, 380).toLowerCase().includes(w.toLowerCase()),
          ),
          actions,
        };
      });
  };
}
function excerpt(l: string[], start: number) {
  return {
    line: start + 1,
    text: l
      .slice(start, start + 6)
      .map(clean)
      .join("\n"),
  };
}
export function development(
  root: string,
  p: LabParams,
  input: Trace[],
  inspect?: Inspect,
) {
  const history = commits(root);
  const frames = history.filter((f) => f.files.length);
  if (!frames.length) throw Error("No source commits");
  const rev = p.rev ? frames.find((f) => f.sha === p.rev) : frames[0];
  const base = p.baseRev
    ? frames.find((f) => f.sha === p.baseRev)
    : frames.at(-1);
  if (!rev || !base) throw Error("Unknown revision");
  const lens = p.lens;
  const q = p.fileQuery?.trim().toLowerCase() || "";
  const relevant = frames.filter(
    (f) =>
      !q ||
      f.title.toLowerCase().includes(q) ||
      f.sha.startsWith(q) ||
      f.files.some((c) => c.file.toLowerCase().includes(q)),
  );
  const timeline = frames.map(stamp);
  const match = matcher(lens === "matches" ? [] : input, inspect);
  const turns = (lens === "matches" ? input : [])
    .filter((t) =>
      p.instant
        ? t.at === p.instant
        : !p.feature ||
          t.text.toLowerCase().includes(p.feature.trim().toLowerCase()),
    )
    .sort((a, b) => b.at - a.at);
  const ranked = lens === "matches" ? matcher(turns) : undefined;
  const matches = ranked
    ? relevant
        .flatMap((f) => {
          const links = ranked(f, f.files, [], false, 2);
          return links.length ? [{ ...stamp(f), links }] : [];
        })
        .sort((a, b) => b.links[0].score - a.links[0].score)
    : [];
  for (const f of matches.slice(0, 25))
    for (const link of f.links) {
      const t = turns.find((x) => x.href === link.href);
      if (inspect && t?.role === "user" && f.at >= t.at)
        link.actions = inspect(t, t.at, Math.min(f.at + 999, t.at + day)).slice(
          0,
          3,
        );
    }
  const at = Math.max(0, relevant.indexOf(rev));
  const start = Math.floor(at / 32) * 32;
  const window = lens === "replay" ? relevant.slice(start, start + 32) : [];
  const pathOf = (f: Frame) =>
    f.files.find((c) => c.file === p.fileRef) ??
    (q && f.files.find((c) => c.file.toLowerCase().includes(q))) ??
    f.files[0];
  const chosen = (f: Frame) => pathOf(f) || f.files[0];
  const data = blobs(
    root,
    window.flatMap((f) => [chosen(f).old, chosen(f).oid]),
  );
  const replay = window
    .map((f) => {
      const c = chosen(f);
      const old = data.get(c.old),
        now = data.get(c.oid);
      const a = (old ?? "").split("\n"),
        b = (now ?? "").split("\n");
      let i = 0;
      while (i < a.length && a[i] === b[i]) i++;
      const names = new Map(
        definitions(old ?? "").map((d) => [d.name, d.body]),
      );
      const symbols = definitions(now ?? "")
        .filter((d) => names.get(d.name) !== d.body)
        .map((d) => d.name);
      const links = match(f, f.files, symbols, true, 3);
      const following = match(f, f.files, symbols, false, 8)
        .filter((t) => t.at > f.at + 999)
        .slice(0, 2);
      const files = [c, ...f.files.filter((x) => x !== c)].slice(0, 60);
      return {
        ...stamp(f),
        files,
        file: c.file,
        symbols: symbols.slice(0, 10),
        links,
        following,
        old: old !== undefined ? excerpt(a, i) : null,
        now: now !== undefined ? excerpt(b, i) : null,
      };
    })
    .reverse();
  const compare =
    lens === "compare" ? structure(root, base.sha, rev.sha) : undefined;
  const lost =
    lens === "lost"
      ? removals(root, history, q, p.symbol || "", match)
      : undefined;
  const files = [
    ...new Set(frames.flatMap((f) => f.files.map((c) => c.file))),
  ].sort();
  const file =
    p.fileRef ||
    relevant[0]?.files.find((c) => !q || c.file.toLowerCase().includes(q))
      ?.file ||
    "";
  const evolution =
    lens === "evolution"
      ? evolve(root, frames, file, p.symbol ?? "", match)
      : undefined;
  return {
    timeline,
    head: history[0].sha,
    rev: rev.sha,
    base: base.sha,
    history: history.length,
    matched: relevant.length,
    older: relevant[start + 32]?.sha,
    newer: start ? relevant[start - 1]?.sha : undefined,
    replay,
    compare,
    lost,
    evolution,
    file,
    files:
      lens === "evolution"
        ? files.filter((f) => f.toLowerCase().includes(q)).slice(0, 500)
        : [],
    matches: matches.slice(0, 25),
    matchCount: matches.length,
    turns: input.length,
    selected: turns.length,
    choices: lens === "matches" ? turns.slice(0, 40).map(quote) : [],
  };
}

type Match = ReturnType<typeof matcher>;
// Git-only summaries expire with the parsed HEAD. Keep one selection per
// checkout, without retaining blob bodies, transcript excerpts or action links.
const summaries = new WeakMap<
  Frame[],
  { key: string; summary: ReturnType<typeof summarizeRemovals> }
>();
function removals(
  root: string,
  history: Frame[],
  q: string,
  symbol: string,
  match: Match,
) {
  const key = JSON.stringify([q, symbol]);
  const last = summaries.get(history);
  const summary =
    last?.key === key
      ? last.summary
      : summarizeRemovals(root, history, q, symbol);
  summaries.set(history, { key, summary });
  return {
    ...summary,
    items: summary.items.map((x) => {
      const f = history.find((f) => f.sha === x.sha)!;
      return {
        ...x,
        links: match(
          f,
          f.files.filter((c) => c.former === x.file),
          [x.name, ...x.related],
          false,
          2,
        ),
      };
    }),
  };
}
function summarizeRemovals(
  root: string,
  history: Frame[],
  q: string,
  symbol: string,
) {
  const head = tree(root, history[0].sha);
  const live = new Set(head.values());
  const changes = history.flatMap((f) =>
    f.files
      .filter(
        (c) =>
          f.parent &&
          c.old &&
          c.former.toLowerCase().includes(q) &&
          !c.former.endsWith(".md"),
      )
      .map((c) => ({ f, c })),
  );
  const targets = changes
    .sort((a, b) => Number(!!a.c.oid) - Number(!!b.c.oid))
    .slice(0, 600);
  const current = blobs(root, [...head.values()], 16000000);
  const bodies = new Set<string>(),
    names = new Set<string>();
  for (const text of current.values())
    for (const d of definitions(text)) {
      names.add(d.name);
      bodies.add(d.key);
    }
  const data = blobs(
    root,
    targets.flatMap(({ c }) => [c.old, c.oid]),
    18000000,
  );
  let skipped = 0,
    checked = 0;
  const proposals = [];
  const indices = new Map<string, { names: Set<string>; keys: Set<string> }>();
  function index(id: string) {
    const existing = indices.get(id);
    if (existing) return existing;
    const ds = definitions(data.get(id) ?? "");
    const entry = {
      names: new Set(ds.map((d) => d.name)),
      keys: new Set(ds.map((d) => d.key)),
    };
    indices.set(id, entry);
    return entry;
  }
  for (const { f, c } of targets) {
    if (!c.oid && (head.has(c.former) || live.has(c.old))) {
      skipped++;
      continue;
    }
    const old = data.get(c.old),
      now = data.get(c.oid);
    if (old === undefined || (c.oid && now === undefined)) continue;
    checked++;
    const after = index(c.oid);
    const defs = definitions(old);
    for (const d of defs) {
      if (symbol && !d.name.toLowerCase().includes(symbol.toLowerCase()))
        continue;
      if (after.names.has(d.name)) continue;
      if (names.has(d.name) || bodies.has(d.key) || after.keys.has(d.key)) {
        skipped++;
        continue;
      }
      proposals.push({
        ...stamp(f),
        file: c.former,
        kind: c.oid ? "Declaration removed" : "File deleted",
        name: d.name,
        line: d.line,
        get preview() {
          return d.preview;
        },
      });
    }
    if (!defs.length && !c.oid && !symbol && old.trim())
      proposals.push({
        ...stamp(f),
        file: c.former,
        kind: "File deleted",
        name: "",
        line: 1,
        preview: excerpt(old.split("\n"), 0).text,
      });
  }
  const seen = new Set<string>();
  const unique = proposals
    .sort((a, b) => b.at - a.at)
    .filter((x) => {
      const k = x.file + "#" + x.name;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  const groups = new Map<string, typeof unique>();
  for (const x of unique) {
    const key = x.sha + "#" + x.file;
    const group = groups.get(key) ?? [];
    group.push(x);
    groups.set(key, group);
  }
  const items = [...groups.values()].slice(0, 40).map(([x, ...related]) => ({
    ...x,
    related: related.map((y) => y.name),
  }));
  return {
    items,
    found: unique.length,
    groups: groups.size,
    skipped,
    checked,
    total: changes.length,
    live: [...head.values()].filter((x) => current.has(x)).length,
    head: head.size,
  };
}

function evolve(
  root: string,
  frames: Frame[],
  file: string,
  symbol: string,
  match: Match,
) {
  let path = file;
  const revisions: { f: Frame; c: Change }[] = [];
  for (const f of frames) {
    const c = f.files.find((x) => x.file === path);
    if (c) {
      revisions.push({ f, c });
      path = c.former;
    }
  }
  const data = blobs(
    root,
    revisions.flatMap(({ c }) => [c.oid, c.old]),
  );
  const options = new Set<string>();
  let name = symbol,
    checked = 0;
  const changes = [];
  for (const { f, c } of revisions) {
    if ((c.old && !data.has(c.old)) || (c.oid && !data.has(c.oid))) continue;
    checked++;
    const a = definitions(data.get(c.old) ?? ""),
      b = definitions(data.get(c.oid) ?? "");
    for (const d of [...b, ...a]) options.add(d.name);
    if (!name) name = b[0]?.name || a[0]?.name || "";
    let from = a.find((x) => x.name === name);
    let to = b.find((x) => x.name === name);
    if (!from && !to) continue;
    const similar = (list: typeof a, key: string) => {
      const same = list.filter((x) => x.key === key);
      return same.length === 1 ? same[0] : undefined;
    };
    if (!from && to) from = similar(a, to.key);
    if (!to && from) to = similar(b, from.key);
    if (from?.body === to?.body && c.file === c.former) continue;
    const kind = !from
      ? "Introduced"
      : !to
        ? "Removed"
        : from.name !== to.name
          ? "Possible rename"
          : c.file !== c.former
            ? "Moved"
            : "Changed";
    if (from) name = from.name;
    changes.push({
      ...stamp(f),
      file: c.file,
      former: c.former,
      kind,
      from: from && visible(from),
      to: to && visible(to),
      links:
        changes.length < 30
          ? match(f, [c], [name, to?.name ?? ""], false, 2)
          : [],
    });
  }
  return {
    options: [...options],
    symbol: symbol || [...options][0],
    checked,
    total: revisions.length,
    changes,
  };
}
