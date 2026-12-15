import fs from "node:fs";

function identity(name: string) {
  const s = fs.statSync(name, { bigint: true, throwIfNoEntry: false });
  return s && s.size > 0n
    ? [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join("/")
    : null;
}
export function archiveStamp(file: string) {
  return JSON.stringify([identity(file), identity(file + "-wal")]);
}
