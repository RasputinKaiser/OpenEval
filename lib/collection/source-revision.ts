import path from "node:path";
import { conversationFile } from "../live/hemlock";
import fs from "node:fs";
import { createHash } from "node:crypto";
import type { telemetryRevisions } from "../live-cache";

export type Stamp = { size: number; mtime: number; identity: string };
export function revision(file: string, ledger: boolean): Stamp {
  const s = fs.statSync(file, { bigint: true });
  const wal =
    ledger &&
    fs.statSync(file + "-wal", { bigint: true, throwIfNoEntry: false });
  // Hemlock titles, project roots and fork origins may change independently.
  const registry =
    conversationFile(file) &&
    fs.lstatSync(path.join(path.dirname(file), "..", "registry.json"), {
      bigint: true,
      throwIfNoEntry: false,
    });
  return {
    size: Number(s.size),
    mtime:
      Number(s.mtimeNs / 1000000000n) * 1000 +
      Number(s.mtimeNs % 1000000000n) / 1e6,
    identity: [
      s.size,
      s.mtimeNs,
      s.dev,
      s.ino,
      s.ctimeNs,
      ...(wal ? [wal.size, wal.mtimeNs, wal.dev, wal.ino, wal.ctimeNs] : []),
      ...(registry
        ? [
            registry.dev,
            registry.ino,
            registry.size,
            registry.mtimeNs,
            registry.ctimeNs,
          ]
        : []),
    ].join(":"),
  };
}

// Live inputs are already keyed by physical revision. Rewriting their SQLite
// summaries during a scan must not invalidate the next scan. A pruned row,
// by contrast, depends on both its cache token and absence from disk.
export function archiveRevision(
  revisions: NonNullable<ReturnType<typeof telemetryRevisions>>,
  roots: string[],
  files: ReadonlyMap<string, unknown>,
) {
  const hash = createHash("sha256");
  for (const { file, token } of revisions.rows) {
    if (!files.has(file) && roots.some((root) => file.startsWith(root)))
      hash.update(JSON.stringify([file, token, fs.existsSync(file)]));
  }
  return hash.digest("hex");
}
