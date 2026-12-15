import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { validSource, signature, readSource } from "./project-files";
import { redactDisplay } from "../redaction";

type Commit = { sha: string; at: number };
const safe = (line: string) =>
  /(password|credential|secret|private[-_ ]?key|api[-_ ]?key|access[-_ ]?token)/i.test(
    line,
  )
    ? "[redacted]"
    : redactDisplay(line.slice(0, 320), { secrets: true });
export function run(
  root: string,
  args: string[],
  limit = 8000000,
  input?: string,
  binary = false,
) {
  const git = path.join(root, ".git");
  if (!fs.lstatSync(git).isDirectory() || fs.realpathSync(git) !== git)
    throw Error("Not a local repository");
  const result = execFileSync(
    "/usr/bin/git",
    [
      "--no-pager",
      "--no-replace-objects",
      "--literal-pathspecs",
      "--git-dir=" + git,
      "--work-tree=" + root,
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    {
      cwd: root,
      timeout: 4500,
      maxBuffer: limit,
      encoding: binary ? "latin1" : "utf8",
      input,
      stdio: ["pipe", "pipe", "ignore"],
      env: {
        NODE_ENV: process.env.NODE_ENV,
        PATH: "/usr/bin:/bin",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_OPTIONAL_LOCKS: "0",
        GIT_TERMINAL_PROMPT: "0",
        GIT_NO_LAZY_FETCH: "1",
        GIT_ALLOW_PROTOCOL: "",
        LC_ALL: "C",
      },
    },
  );
  return result;
}
function log(root: string, file?: string): Commit[] {
  const output = run(root, [
    "log",
    "--first-parent",
    "--no-show-signature",
    "--format=%H %ct",
    "--max-count=20000",
    "HEAD",
    "--",
    ...(file ? [file] : []),
  ]);
  return output
    .trim()
    .split("\n")
    .flatMap((line) => {
      const [sha, time] = line.split(" ");
      return /^[0-9a-f]{40,64}$/.test(sha) && Number(time) > 0
        ? [{ sha, at: Number(time) * 1000 }]
        : [];
    });
}
export function tree(root: string, sha: string, file?: string) {
  const items = new Map<string, string>();
  for (const row of run(root, [
    "ls-tree",
    "-rz",
    sha,
    "--",
    ...(file ? [file] : []),
  ]).split("\0")) {
    const m = /^100(?:644|755) blob ([0-9a-f]{40,64})\t(.+)$/.exec(row);
    if (m && validSource(m[2])) items.set(m[2], m[1]);
  }
  return items;
}
function blob(root: string, oid: string) {
  const size = Number(run(root, ["cat-file", "-s", oid]));
  if (!Number.isSafeInteger(size) || size > 2 * 1024 * 1024 || size < 0) return;
  const text = run(root, ["cat-file", "blob", oid], 2 * 1024 * 1024 + 1);
  if (text.includes("\0")) return;
  return text.split(/\r?\n/);
}
export function excerpt(lines: string[], requested = 0, symbol = "") {
  const symbols = lines
    .flatMap((l, i) => {
      const name =
        signature.exec(l)?.[1] ?? /^#{1,3}\s+(.{1,75})$/.exec(l)?.[1];
      return name && safe(name) !== "[redacted]"
        ? [{ name: safe(name), line: i + 1 }]
        : [];
    })
    .slice(0, 400);
  const named = symbols.find((s) => s.name === symbol);
  const line = Math.min(
    lines.length,
    Math.max(1, named?.line || requested || symbols[0]?.line || 1),
  );
  const start = Math.max(0, line - 5);
  return {
    symbols,
    line,
    start: start + 1,
    n: lines.length,
    lines: lines.slice(start, start + 40).map(safe),
  };
}
// Bounded line alignment around the first divergence. Counts only cover this
// window; preserve exact old and new line positions on both sides.
export function delta(before: string[], after: string[]) {
  let i = 0;
  while (i < before.length && i < after.length && before[i] === after[i]) i++;
  if (i === before.length && i === after.length)
    return { lines: [], partial: false };
  const start = Math.max(0, i - 3),
    a = before.slice(start, start + 120),
    b = after.slice(start, start + 120);
  const dp = Array.from(
    { length: a.length + 1 },
    () => new Uint16Array(b.length + 1),
  );
  for (let x = a.length - 1; x >= 0; x--)
    for (let y = b.length - 1; y >= 0; y--)
      dp[x][y] =
        a[x] === b[y]
          ? 1 + dp[x + 1][y + 1]
          : Math.max(dp[x + 1][y], dp[x][y + 1]);
  const lines: { a?: number; b?: number; text: string }[] = [];
  let x = 0,
    y = 0;
  while ((x < a.length || y < b.length) && lines.length < 60) {
    if (x < a.length && y < b.length && a[x] === b[y]) {
      lines.push({ a: start + x + 1, b: start + y + 1, text: safe(a[x]) });
      x++;
      y++;
    } else if (
      x < a.length &&
      (y === b.length || dp[x + 1][y] >= dp[x][y + 1])
    ) {
      lines.push({ a: start + x + 1, text: safe(a[x++]) });
    } else lines.push({ b: start + y + 1, text: safe(b[y++]) });
  }
  return {
    lines,
    partial: start + x < before.length || start + y < after.length,
  };
}
export type LabParams = {
  lens?: string;
  repoId?: string;
  peerId?: string;
  baseRev?: string;
  rev?: string;
  asOf?: string;
  instant?: number;
  nextFrom?: string;
  fileRef?: string;
  fileQuery?: string;
  symbol?: string;
  line?: number;
  group?: string;
  feature?: string;
  periodKey?: string;
};
export function reconstruction(root: string, p: LabParams) {
  try {
    const history = log(root);
    const end =
      p.instant ?? (p.asOf ? Date.parse(p.asOf + "T23:59:59.999Z") : Infinity);
    if (p.nextFrom) {
      const boundary = history.findIndex((c) => c.sha === p.nextFrom);
      if (boundary < 0 || !p.fileRef || !validSource(p.fileRef))
        return { error: "This starting point is unavailable." };
      const changed = new Set(log(root, p.fileRef).map((c) => c.sha));
      const next = history
        .slice(0, boundary)
        .reverse()
        .find((c) => changed.has(c.sha));
      if (!next)
        return {
          error: "No later first-parent change was found at this path.",
        };
      p = { ...p, rev: next.sha };
    }
    const commit = history.find(
      (x) => x.at <= end && (!p.rev || p.rev === x.sha),
    );
    if (!commit)
      return { error: "No reachable first-parent commit for this selection." };
    const catalog = tree(root, commit.sha);
    const names = [...catalog.keys()].filter(
      (f) =>
        !p.fileQuery || f.toLowerCase().includes(p.fileQuery.toLowerCase()),
    );
    const file = p.fileRef || names[0];
    const oid = catalog.get(file);
    const cutoff = history.findIndex((c) => c.sha === commit.sha);
    const allowed = new Set(
      history
        .slice(cutoff)
        .filter((c) => c.at <= end)
        .map((c) => c.sha),
    );
    const changes =
      file && validSource(file)
        ? log(root, file)
            .filter((c) => allowed.has(c.sha))
            .slice(0, 100)
        : [];
    const prior = changes[1];
    const lines = oid ? blob(root, oid) : undefined;
    let difference: ReturnType<typeof delta> | undefined;
    if (lines && prior) {
      const priorId = tree(root, prior.sha, file).get(file);
      const old = priorId ? blob(root, priorId) : undefined;
      if (old) difference = delta(old, lines);
    }
    return {
      commit,
      prior: difference ? prior : undefined,
      changes,
      total: names.length,
      items: names.slice(0, 100),
      file,
      oid,
      preview: lines ? excerpt(lines, p.line, p.symbol) : undefined,
      difference,
    };
  } catch {
    return {
      error: "Local Git history is unavailable or exceeds the read limit.",
    };
  }
}
export function currentSource(root: string, file: string, p: LabParams) {
  if (!validSource(file)) return;
  const r = readSource(root, file);
  if (!r) return;
  return {
    ...excerpt(r.lines, p.line, p.symbol),
    partial: r.n < r.info.size,
    modified: r.info.mtimeMs,
  };
}
