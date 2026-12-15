import { blobs } from "./history-index";
import { tree } from "./revisions";
import { localEdges } from "./source-index";

const typePattern =
  /\b(partial\s+)?(?:class|struct|interface|enum|record(?:\s+(?:class|struct))?)\s+([A-Za-z_]\w*)/g;
const mask = (text: string) =>
  text.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|@"(?:""|[^"])*"|"(?:\\.|[^"\\\n])*"/g,
    (m) => m.replace(/[^\n]/g, " "),
  );
export function typeGraph(
  sources: Map<string, string>,
  query: string,
  file: string,
) {
  const nodes = new Map<
    string,
    {
      file: string;
      ns: string;
      types: string[];
      parts: Set<string>;
      uses: Set<string>;
      code: string;
    }
  >();
  const owners = new Map<string, string[]>();
  for (const [file, text] of sources) {
    const code = file.endsWith(".cs") ? mask(text) : text;
    const ns = /\bnamespace\s+([\w.]+)/.exec(code)?.[1] ?? "";
    const types: string[] = [],
      parts = new Set<string>();
    const uses = new Set(
      Array.from(code.matchAll(/\busing\s+([\w.]+)\s*;/g), (x) => x[1]),
    );
    if (file.endsWith(".cs"))
      for (const m of code.matchAll(typePattern)) {
        if (types.includes(m[2])) continue;
        types.push(m[2]);
        if (m[1]) parts.add(m[2]);
        const refs = owners.get(m[2]) ?? [];
        refs.push(file);
        owners.set(m[2], refs);
      }
    nodes.set(file, { file, ns, types, parts, uses, code });
  }
  const keys = new Set(nodes.keys());
  const edgeList: { from: string; to: string; kind: string; via: string }[] =
    [];
  const seen = new Set<string>();
  function edge(from: string, to: string, kind: string, via: string) {
    const key = JSON.stringify([from, to, kind, via]);
    if (from !== to && keys.has(to) && !seen.has(key) && seen.size < 40000) {
      seen.add(key);
      edgeList.push({ from, to, kind, via });
    }
  }
  let ambiguous = 0;
  for (const [name, files] of owners) {
    const anchors = new Map<string, string>();
    for (const path of files) {
      const n = nodes.get(path)!;
      if (!n.parts.has(name)) continue;
      const anchor = anchors.get(n.ns);
      if (anchor) edge(path, anchor, "Partial class", name);
      else anchors.set(n.ns, path);
    }
  }
  for (const [file, n] of nodes) {
    if (!file.endsWith(".cs")) {
      for (const target of localEdges(file, n.code, keys))
        edge(file, target, "Import", target);
      for (const m of n.code.matchAll(/["']res:\/\/([^"'\n]+)["']/g))
        edge(file, m[1], "Resource", m[1]);
      continue;
    }
    for (const name of new Set(n.code.match(/[A-Za-z_]\w*/g) ?? [])) {
      const paths = owners.get(name);
      if (!paths || n.types.includes(name)) continue;
      const nearby = paths.filter((p) => nodes.get(p)!.ns === n.ns);
      const targets = nearby.length
        ? nearby
        : paths.filter(
            (p) =>
              n.uses.has(nodes.get(p)!.ns) ||
              n.code.includes(nodes.get(p)!.ns + "." + name),
          );
      if (!targets.length) continue;
      if (new Set(targets.map((x) => nodes.get(x)!.ns)).size > 1) {
        ambiguous++;
        continue;
      }
      edge(file, targets[0], "Type reference", name);
    }
  }
  const sizes = new Map<string, number>();
  for (const { from, to } of edgeList)
    for (const x of [from, to]) sizes.set(x, (sizes.get(x) ?? 0) + 1);
  const matches = [...nodes.values()]
    .filter((n) =>
      (n.file + " " + n.ns + " " + n.types.join(" "))
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
    .sort((a, b) => (sizes.get(b.file) ?? 0) - (sizes.get(a.file) ?? 0));
  const selected = nodes.get(file) ?? matches[0];
  const links = edgeList.filter(
    (x) => x.from === selected?.file || x.to === selected?.file,
  );
  if (selected)
    for (const name of selected.parts) {
      for (const to of owners.get(name) ?? [])
        if (
          to !== selected.file &&
          nodes.get(to)?.ns === selected.ns &&
          nodes.get(to)?.parts.has(name) &&
          !links.some(
            (x) =>
              x.kind === "Partial class" &&
              x.via === name &&
              (x.from === to || x.to === to),
          )
        )
          links.push({
            from: selected.file,
            to,
            kind: "Partial class",
            via: name,
          });
    }
  return {
    file: selected?.file,
    types: selected?.types ?? [],
    ns: selected?.ns,
    options: matches.slice(0, 300).map((n) => n.file),
    count: matches.length,
    links: links.slice(0, 250),
    degree: links.length,
    edges: edgeList.length,
    read: nodes.size,
    ambiguous,
    partial: edgeList.length >= 40000,
  };
}
export function architecture(
  root: string,
  rev: string,
  query: string,
  file: string,
) {
  const files = [...tree(root, rev)].filter(([x]) => !x.endsWith(".md"));
  const rank = (x: string) =>
    file === x
      ? 0
      : query && x.toLowerCase().includes(query.toLowerCase())
        ? 1
        : /\.(tscn|tres|gd)$/.test(x)
          ? 2
          : x.endsWith(".cs")
            ? 3
            : 4;
  files.sort(([a], [b]) => rank(a) - rank(b));
  const data = blobs(
    root,
    files.map((x) => x[1]),
    26000000,
  );
  const sources = new Map<string, string>();
  let bytes = 0;
  for (const [file, id] of files) {
    const body = data.get(id);
    if (!body || bytes + body.length > 26000000) continue;
    bytes += body.length;
    sources.set(file, body);
  }
  return { rev, total: files.length, ...typeGraph(sources, query, file) };
}
