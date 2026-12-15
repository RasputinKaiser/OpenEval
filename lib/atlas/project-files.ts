import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { redactDisplay } from "../redaction";

const source =
  /\.(?:tsx?|jsx?|mjs|cjs|py|rs|swift|gd|gdshader|cpp|cc|c|h|hpp|css|scss|go|rb|kt|java|cs|vue|svelte|lua|tscn|tres|md)$/i;
const skip =
  /^(?:node_modules|dist|build|vendor|target|out|coverage|data|archive|tmp|temp|cache|generated|deriveddata|logs?|backups?|artifacts|library|assets|fixtures|secrets?|credentials?|private|keys?|auth|tokens?|third_party|addons|__pycache__)$/i;
const sensitive =
  /(?:password|credential|secret|private[-_]?key|api[-_]?key|access[-_]?token|\.min\.|\.bundle\.|\.generated\.)/i;
const safe = (s: string) => redactDisplay(s, { secrets: true });
export function allowedRoot(label: string) {
  const home = os.homedir();
  const root = label
    .replace(/^\/Users\/\[redacted\](?=\/)/, home)
    .replace(/^~\//, home + "/");
  if (
    !root.startsWith(home + "/") ||
    root.includes("..") ||
    root.split("/").some((p) => p.startsWith(".") || p === "Library")
  )
    return;
  try {
    const real = fs.realpathSync(root);
    if (real !== root || !fs.lstatSync(root).isDirectory()) return;
    if (
      ![
        ".git",
        "package.json",
        "project.godot",
        "Cargo.toml",
        "Package.swift",
        "pyproject.toml",
      ].some((n) => fs.existsSync(path.join(root, n)))
    )
      return;
    return root;
  } catch {
    return;
  }
}
export const signature =
  /^\s*(?:(?:export|default|public|private|internal|protected|static|async|final|pub|override|open|abstract|readonly|unsafe)\s+)*(?:function|class|struct|enum|interface|protocol|def|func|fn|type|trait|class_name|signal|const|let|var)\s+([a-zA-Z_]\w*)/;
export function validSource(relative: string) {
  return (
    !path.isAbsolute(relative) &&
    !/[\x00-\x1f\\]/.test(relative) &&
    relative.length <= 560 &&
    source.test(relative) &&
    relative
      .split("/")
      .every(
        (n) => n && !n.startsWith(".") && !skip.test(n) && !sensitive.test(n),
      )
  );
}
export function readSource(root: string, relative: string) {
  if (
    path.isAbsolute(relative) ||
    relative
      .split(/[\\/]/)
      .some(
        (n) => !n || n.startsWith(".") || skip.test(n) || sensitive.test(n),
      ) ||
    !source.test(relative)
  )
    return;
  const file = path.join(root, relative);
  let fd: number | undefined;
  try {
    if (fs.realpathSync(file) !== file || !file.startsWith(root + path.sep))
      return;
    const info = fs.lstatSync(file);
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.size > 2 * 1024 * 1024 ||
      !info.size
    )
      return;
    fd = fs.openSync(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
    const current = fs.fstatSync(fd);
    if (
      current.dev !== info.dev ||
      current.ino !== info.ino ||
      !current.isFile()
    )
      return;
    const buf = Buffer.alloc(Math.min(info.size, 96000));
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    if (!n || buf.subarray(0, n).includes(0)) return;
    return { lines: buf.toString("utf8", 0, n).split(/\r?\n/), info, n };
  } catch {
    return;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
export function summarizeFile(root: string, relative: string) {
  const read = readSource(root, relative);
  if (!read) return;
  const { lines, info, n } = read;

  const example = (start: number) =>
    safe(
      lines
        .slice(start, start + 12)
        .map((l) => (sensitive.test(l) ? "[redacted]" : l.slice(0, 220)))
        .join("\n"),
    );
  const declarations = lines.flatMap((line, i) => {
    const name =
      line.match(signature)?.[1] ?? line.match(/^#{1,3}\s+(.{1,90})$/)?.[1];
    if (!name || sensitive.test(name)) return [];
    const main =
      /\b(function|class|interface|protocol|def|func|fn|type|struct|trait|class_name|signal)\b|=>/.test(
        line,
      );
    const rank =
      (main ? 4 : 0) +
      (line.startsWith("export ") ? 2 : 0) +
      (/^\S/.test(line) ? 1 : 0);
    return [{ name: safe(name), line: i + 1, rank }];
  });
  const symbols = declarations
    .sort((a, b) => b.rank - a.rank || a.line - b.line)
    .slice(0, 16)
    .map((x) => ({ ...x, snippet: example(x.line - 1) }));
  const start = (symbols[0]?.line ?? 1) - 1;
  const snippet = example(start);
  return {
    path: relative,
    bytes: info.size,
    modified: info.mtimeMs,
    symbols,
    start: start + 1,
    snippet: safe(snippet),
    partial: n < info.size,
    lines: lines.length,
  };
}
// Client input only selects among enumerated source names. It never supplies a root.
export function inventory(
  labels: string[],
  needle: string,

  mentions: string[],
  rootsOnly = false,
) {
  const roots = [
    ...new Set(labels.map(allowedRoot).filter((r): r is string => !!r)),
  ].slice(0, 5);
  const ids = roots.map((r) =>
    createHash("sha256").update(r).digest("hex").slice(0, 20),
  );
  const found: {
    path: string;
    root: string;
    score: number;
    ref: string;
    mentioned: boolean;
  }[] = [];
  if (rootsOnly) return { roots, ids, found, partial: false };
  const refs = new Set(mentions.map((x) => x.toLowerCase()));
  const terms = needle.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let scanned = 0,
    dirs = 0,
    partial = false;
  const queue = roots.map((root, i) => ({ root, i, dir: "" }));
  for (const { root, i, dir } of queue) {
    if (++dirs > 1300 || scanned >= 16000) {
      partial = true;
      break;
    }
    try {
      const base = path.join(root, dir);
      if (fs.realpathSync(base) !== base) continue;
      for (const f of fs.readdirSync(base, { withFileTypes: true })) {
        if (
          f.name.startsWith(".") ||
          skip.test(f.name) ||
          sensitive.test(f.name) ||
          f.isSymbolicLink()
        )
          continue;
        const rel = path.join(dir, f.name);
        if (f.isDirectory()) {
          if (rel.split(path.sep).length < 9) queue.push({ root, i, dir: rel });
          else partial = true;
          continue;
        }
        if (!f.isFile() || !source.test(f.name)) continue;
        if (++scanned > 16000) {
          partial = true;
          break;
        }
        const lower = rel.toLowerCase(),
          baseName = f.name.toLowerCase();
        if (!terms.every((w) => lower.includes(w))) continue;
        const mentioned = refs.has(baseName);
        found.push({
          path: rel,
          root: path.basename(root),
          mentioned,
          ref: ids[i] + "/" + rel,
          score:
            (mentioned ? 200 : 0) +
            (terms.length && terms.every((w) => baseName.includes(w))
              ? 100
              : 0) +
            (/^(src|app|lib|scripts|components)\//.test(lower) ? 40 : 0) -
            (/test|spec|\.md$/.test(lower) ? 25 : 0) -
            rel.length / 10,
        });
      }
    } catch {
      partial = true;
    }
  }
  found.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return { found, roots, ids, scanned, partial };
}
export function projectFiles(
  labels: string[],
  needle: string,
  selected: string,
  mentions: string[],
) {
  const { found, roots, ids, scanned, partial } = inventory(
    labels,
    needle,
    mentions,
  );
  const items = found.slice(0, 80);
  const choice = selected ? found.find((x) => x.ref === selected) : items[0];
  if (choice && !items.includes(choice)) items[items.length - 1] = choice;
  const preview = choice
    ? summarizeFile(roots[ids.indexOf(choice.ref.split("/")[0])], choice.path)
    : undefined;
  return {
    items,
    count: found.length,
    scanned,
    partial,
    roots: roots.map((r) => path.basename(r)),
    selected: choice?.ref,
    missing: !!selected && !choice,
    preview,
  };
}
