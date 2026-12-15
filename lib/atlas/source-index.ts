import path from "node:path";
import { readSource, validSource, signature } from "./project-files";
import { codeVectors } from "./code-vectors";
import { cosine } from "./vector";
import { redactDisplay } from "../redaction";

export const splitName = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_./-]+/g, " ")
    .toLowerCase()
    .trim();
type Hit = {
  file: string;
  line: number;
  text: string;
  score: number;
  kind: string;
  similarity?: number;
};
const imports =
  /(?:\bfrom\s+|\bimport\s+|\b(?:require|import|preload|load)\s*\(\s*)["']([^"'\n]{1,250})["']|^\s*(?:from|import)\s+([.\w]+)(?:\s+import|\s*$)/gm;
const clean = (s: string) =>
  redactDisplay(s.trim().slice(0, 215), { secrets: true });
export function localEdges(file: string, text: string, names: Set<string>) {
  const refs = new Set<string>();
  for (const m of text.matchAll(imports)) {
    const key = m[1] ?? m[2];
    const py = !!m[2] && file.endsWith(".py");
    const name = py ? key.replace(/^\./, "./").replace(/(\w)\./g, "$1/") : key;
    const base = name.startsWith(".")
      ? path.posix.join(path.posix.dirname(file), name)
      : name.replace(/^(@\/|res:\/\/)/, "");
    const resolved = [
      "",
      ".ts",
      ".tsx",
      ".js",
      ".jsx",
      ".mjs",
      ".py",
      "/index.ts",
      "/index.tsx",
      "/index.js",
      "/__init__.py",
    ]
      .map((x) => base + x)
      .find((x) => names.has(x));
    if (resolved && resolved !== file) refs.add(resolved);
  }
  return [...refs];
}
export function sourceScan(
  root: string,
  files: string[],
  query: string,
  focus: string,
  mode: "modules" | "find" | "lineage",
) {
  const terms = splitName(query)
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const names = new Set(files);
  const priority = (f: string) =>
    Number(f === focus) * 100 +
    terms.filter((w) => f.toLowerCase().includes(w)).length * 10 -
    Number(/(^|\/)(tests?|docs?|examples?)\//.test(f)) * 2;
  const ordered = files
    .map((file) => ({ file, n: priority(file) }))
    .sort((a, b) => b.n - a.n);
  const sections: string[] = [];
  const edges: { from: string; to: string }[] = [];
  const ranked: Hit[] = [],
    candidates: Hit[] = [];
  let bytes = 0,
    read = 0,
    skipped = 0;
  const small = mode === "lineage";
  const limit = small ? 260 : 1400;
  for (const { file } of ordered) {
    if (bytes >= (small ? 5 : 22) * 1024 * 1024 || read >= limit) break;
    if (!validSource(file)) continue;
    const src = readSource(root, file);
    if (!src) {
      skipped++;
      continue;
    }
    bytes += src.n;
    read++;
    if (mode === "modules") {
      for (const to of localEdges(file, src.lines.join("\n"), names))
        edges.push({ from: file, to });
      continue;
    }
    if (!terms.length) continue;
    let best: Hit | undefined;
    const words = splitName(file);
    const header = splitName(src.lines.slice(0, 24).join(" "));
    const overviewScore =
      terms.length > 1 && terms.every((w) => header.includes(w)) ? 9 : 0;
    const fileScore = terms.filter((w) => words.includes(w)).length;
    let samples = 0;
    for (const [i, line] of src.lines.entries()) {
      if (
        !line ||
        line.length > 900 ||
        /password|secret|credential|private[_ -]?key|api[_ -]?key|access[_ -]?token/i.test(
          line,
        )
      )
        continue;
      const declaration = signature.test(line);
      const doc =
        file.endsWith(".md") || /^\s*(?:\/\/|#|\*|\/\*|""")/.test(line);
      const text = splitName(line);
      const matches = terms.filter((w) => text.includes(w)).length;
      const kind = doc ? "Documentation" : declaration ? "Declaration" : "Code";
      const score =
        overviewScore +
        matches * 10 +
        fileScore * 3 +
        (text.includes(splitName(query)) ? 6 : 0) +
        (declaration ? 3 : doc ? 2 : 0);
      if ((matches || fileScore) && (!best || score > best.score))
        best = { file, line: i + 1, text: clean(line), kind, score };
      if (
        !small &&
        (doc || declaration) &&
        samples < 6 &&
        candidates.length < 3200 &&
        text.length > 8
      ) {
        const section = src.lines
          .slice(i, i + 6)
          .filter(
            (l) =>
              l.length < 600 &&
              !/password|secret|credential|private.key|api.key|access.token/i.test(
                l,
              ),
          )
          .join(" ");
        sections.push(
          splitName(path.basename(file) + " " + clean(section)).slice(0, 240),
        );
        candidates.push({ file, line: i + 1, text: clean(line), kind, score });
        samples++;
      }
    }
    if (best) ranked.push(best);
  }
  let semantic = false,
    reused = 0,
    stored = 0;
  if (mode === "find" && terms.length && candidates.length) {
    try {
      const batch = codeVectors(splitName(query), sections);
      const [q, ...vecs] = batch.vectors;
      reused = batch.reused;
      stored = batch.stored;
      if (q.length === 300) {
        semantic = true;
        candidates.forEach((x, i) => {
          const similarity = cosine(q, vecs[i]);
          if (similarity >= 0.43)
            ranked.push({ ...x, similarity, score: x.score + similarity * 12 });
        });
      }
    } catch {
      /* Lexical matches remain available. */
    }
  }
  const seen = new Set<string>();
  const results = ranked
    .sort((a, b) => b.score - a.score)
    .filter((x) => {
      if (seen.has(x.file)) return false;
      seen.add(x.file);
      return true;
    })
    .slice(0, 36);
  const degree = new Map<string, number>();
  for (const { from, to } of edges)
    for (const name of [from, to])
      degree.set(name, (degree.get(name) ?? 0) + 1);
  const hubs = [...degree].sort((a, b) => b[1] - a[1]).slice(0, 25);
  const center = focus && names.has(focus) ? focus : (hubs[0]?.[0] ?? "");
  const incoming = edges.filter((x) => x.to === center).map((x) => x.from),
    outgoing = edges.filter((x) => x.from === center).map((x) => x.to);
  return {
    results,
    semantic,
    reused,
    stored,
    sections: sections.length,
    read,
    bytes,
    skipped,
    available: files.length,
    edges: edges.length,
    hubs,
    center,
    incoming,
    outgoing,
  };
}
