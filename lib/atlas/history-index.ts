import { historyStore } from "./git-store";
import path from "node:path";
import { run, tree } from "./revisions";
import { signature, validSource } from "./project-files";
import { redactDisplay } from "../redaction";
import { localEdges } from "./source-index";
export type Change = {
  file: string;
  former: string;
  old: string;
  oid: string;
  kind: string;
};
export type Frame = {
  sha: string;
  parent: string;
  at: number;
  title: string;
  files: Change[];
};
export const clean = (s: string) =>
  /password|credential|secret|private.key|api.key|access.token/i.test(s)
    ? "[redacted]"
    : redactDisplay(s.slice(0, 225), { secrets: true });
const hash = /^[a-f0-9]{40,64}$/;
export function parseLog(data: string) {
  const tokens = data.split("\0"),
    raw: Frame[] = [];
  let frame: Frame | undefined;
  for (let i = 0; i < tokens.length; i++) {
    const line = tokens[i].replace(/^\n/, "");
    if (line.startsWith("\x1e")) {
      const [sha, stamp, parent] = line.slice(1).split(" ");
      const title = clean(tokens[++i] ?? "");
      if (!hash.test(sha) || !Number.isFinite(+stamp))
        throw Error("Invalid commit");
      frame = {
        sha,
        parent: parent || "",
        title,
        at: +stamp * 1000,
        files: [],
      };
      raw.push(frame);
      continue;
    }
    const m = /^:(\d+) (\d+) ([a-f0-9]+) ([a-f0-9]+) ([AMDRT])\d*$/.exec(line);
    if (!frame || !m) continue;
    const former = tokens[++i],
      file = m[5] === "R" ? tokens[++i] : former;
    const before = /^100(644|755)$/.test(m[1]) && validSource(former);
    const after = /^100(644|755)$/.test(m[2]) && validSource(file);
    if (!before && !after) continue;
    frame.files.push({
      file: after ? file : former,
      former: before ? former : file,
      old: before ? m[3] : "",
      oid: after ? m[4] : "",
      kind: !after ? "D" : !before ? "A" : m[5],
    });
  }
  return raw;
}
const cache = new Map<string, Frame[]>();
export function commits(root: string) {
  const head = run(root, ["rev-parse", "--verify", "HEAD"]).trim();
  if (!hash.test(head)) throw Error("HEAD unavailable");
  const key = root + "@" + head;
  let all = cache.get(key);
  if (!all) {
    const chain = run(root, [
      "rev-list",
      "--first-parent",
      "--max-count=5000",
      head,
      "--",
    ])
      .trim()
      .split("\n");
    all = historyStore(root, chain, (n) =>
      parseLog(
        run(
          root,
          [
            "log",
            "--first-parent",
            "--diff-merges=first-parent",
            "--no-ext-diff",
            "--no-textconv",
            "--no-show-signature",
            "--format=%x1e%H %ct %P%x00%s",
            "--max-count=" + n,
            "--raw",
            "--no-abbrev",
            "--find-renames=70%",
            "-l100",
            "-z",
            head,
            "--",
          ],
          18000000,
        ),
      ),
    );
    if (!all.length || all[0].sha !== head) throw Error("History unavailable");
    if (cache.size >= 3) cache.delete(cache.keys().next().value!);
    cache.set(key, all);
  }
  return all;
}

// Git batch output includes a byte length. Decode each UTF-8 payload only
// after slicing on that length, including files with embedded newlines.
export function blobs(
  root: string,
  objects: string[],
  budget = 12 * 1024 * 1024,
) {
  const ids = [...new Set(objects.filter((x) => hash.test(x)))].slice(0, 3500);
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const sizes = run(
    root,
    ["cat-file", "--batch-check"],
    1000000,
    ids.join("\n") + "\n",
  );
  let pending: string[] = [],
    n = 0,
    total = 0;
  function flush() {
    if (!pending.length) return;
    const data = Buffer.from(
      run(
        root,
        ["cat-file", "--batch"],
        n + pending.length * 128 + 1024,
        pending.join("\n") + "\n",
        true,
      ),
      "latin1",
    );
    let pos = 0;
    for (const id of pending) {
      const end = data.indexOf(10, pos);
      const [key, type, len] = data.toString("ascii", pos, end).split(" ");
      if (
        key !== id ||
        type !== "blob" ||
        !Number.isSafeInteger(+len) ||
        +len < 0 ||
        end < 0 ||
        end + 1 + +len >= data.length
      )
        throw Error("Invalid object frame");
      const b = data.subarray(end + 1, end + 1 + +len);
      pos = end + 2 + +len;
      if (!b.includes(0)) out.set(id, b.toString("utf8"));
    }
    pending = [];
    n = 0;
  }
  for (const line of sizes.split("\n")) {
    const [oid, type, size] = line.split(" ");
    if (
      type !== "blob" ||
      !hash.test(oid) ||
      +size > 512 * 1024 ||
      total + +size > budget
    )
      continue;
    pending.push(oid);
    n += +size;
    total += +size;
    if (n >= 3000000) flush();
  }
  flush();
  return out;
}
export type Definition = {
  name: string;
  line: number;
  body: string;
  key: string;
  preview: string;
};
export function definitions(text: string) {
  const lines = text.split(/\r?\n/),
    starts: { name: string; line: number }[] = [];
  for (const [i, l] of lines.entries()) {
    if (
      l.length > 700 ||
      /password|credential|secret|private.key|api.key|access.token/i.test(l)
    )
      continue;
    const name =
      (/\b(?:function|class|interface|enum|def|func|fn|struct|protocol|class_name|trait|type)\s+/.test(
        l,
      ) || /=>/.test(l)
        ? signature.exec(l)?.[1]
        : undefined) ??
      /^\s*(?:(?:public|private|protected|internal|static|virtual|override|async|partial)\s+)+(?:[\w<>[\],.?]+\s+)(\w+)\s*\(/.exec(
        l,
      )?.[1];
    if (name && name.length >= 3) starts.push({ name, line: i + 1 });
    if (starts.length >= 400) break;
  }
  return starts.map((d, i) => {
    const section = lines.slice(
      d.line - 1,
      Math.min((starts[i + 1]?.line ?? lines.length + 1) - 1, d.line + 79),
    );
    const body = section.join("\n").trim();
    return {
      ...d,
      body,
      key: body.replaceAll(d.name, "_").replace(/\s+/g, ""),
      get preview() {
        return section.slice(0, 7).map(clean).join("\n");
      },
    };
  });
}
export function visible(d: Definition) {
  return { name: d.name, line: d.line, preview: d.preview };
}
export function structure(root: string, before: string, after: string) {
  const a = tree(root, before),
    b = tree(root, after);
  const files = [...new Set([...a.keys(), ...b.keys()])]
    .filter((f) => !f.endsWith(".md"))
    .sort(
      (x, y) =>
        Number(a.get(x) === b.get(x)) - Number(a.get(y) === b.get(y)) ||
        x.localeCompare(y),
    );
  const targets = files.slice(0, 1400);
  const data = blobs(
    root,
    targets.flatMap((f) => [a.get(f) ?? "", b.get(f) ?? ""]),
    23000000,
  );
  const l = new Set(a.keys()),
    r = new Set(b.keys());
  let compared = 0;
  const diffs: { file: string; target: string; kind: string }[] = [];
  let prior = 0,
    current = 0;
  for (const f of targets) {
    const old = a.get(f),
      now = b.get(f);
    if ((old && !data.has(old)) || (now && !data.has(now))) continue;
    const from = old ? localEdges(f, data.get(old)!, l) : [],
      to = now ? localEdges(f, data.get(now)!, r) : [];
    compared++;
    prior += from.length;
    current += to.length;
    for (const target of from)
      if (!to.includes(target))
        diffs.push({ file: f, target, kind: "Removed" });
    for (const target of to)
      if (!from.includes(target))
        diffs.push({ file: f, target, kind: "Added" });
  }
  const names = (a: Map<string, string>, b: Map<string, string>) =>
    [...a.keys()].filter((x) => !b.has(x));
  const added = names(b, a).filter((x) => !x.endsWith(".md")),
    removed = names(a, b).filter((x) => !x.endsWith(".md"));
  const folders = new Map<
    string,
    { name: string; added: number; removed: number; changed: number }
  >();
  for (const file of files) {
    if (a.get(file) === b.get(file)) continue;
    const name = path.dirname(file);
    const row = folders.get(name) ?? { name, added: 0, removed: 0, changed: 0 };
    if (!a.has(file)) row.added++;
    else if (!b.has(file)) row.removed++;
    else row.changed++;
    folders.set(name, row);
  }
  const volume = (r: { added: number; removed: number; changed: number }) =>
    r.added + r.removed + r.changed;
  const totals = new Map<string, number>();
  for (const f of diffs) {
    const dir = path.dirname(f.file);
    totals.set(dir, (totals.get(dir) ?? 0) + 1);
  }
  return {
    before,
    after,
    prior,
    current,
    compared,
    total: files.length,
    added: added.length,
    removed: removed.length,
    newFiles: added.slice(0, 40),
    oldFiles: removed.slice(0, 40),
    edgeChanges: diffs.length,
    diffs: diffs.slice(0, 120),
    folders: [...folders.values()]
      .sort((x, y) => volume(y) - volume(x))
      .slice(0, 10),
    areas: [...totals].sort((x, y) => y[1] - x[1]).slice(0, 8),
  };
}
