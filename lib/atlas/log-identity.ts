import { createHash } from "node:crypto";
export function logRef(file: string, source: string, session: string) {
  return createHash("sha256")
    .update(JSON.stringify([file, source, session]))
    .digest("hex");
}
export function logSession(file: string, format: string) {
  return format === "codex-sessions"
    ? file.match(/([0-9a-f-]{36})\.jsonl$/i)?.[1]
    : file.split("/").at(-1)?.slice(0, -6);
}
