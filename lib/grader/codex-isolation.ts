import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Per-invocation restrictions; never edits the operator's Codex settings. */
export function codexJudgeIsolationArgs(configPath = path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "config.toml")): string[] {
  const args = ["--disable", "plugins", "--disable", "multi_agent", "--disable", "shell_tool", "-c", "project_doc_max_bytes=0"];
  let config = "";
  try {
    if (fs.statSync(configPath).size > 1024 * 1024) throw new Error("Codex judge configuration exceeds bounded reader limit");
    config = fs.readFileSync(configPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const names = new Set<string>();
  for (const match of config.matchAll(/^\s*\[mcp_servers\.([^\]]+)\]\s*$/gm)) {
    // Env/header subtables belong to the same named server. The CLI override
    // parser uses literal dotted keys; quoted keys create a different server.
    const key = match[1].trim().match(/^(?:"([^"]+)"|'([^']+)'|([^.]+))(?:\.|$)/);
    const name = key?.[1] ?? key?.[2] ?? key?.[3] ?? "";
    if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new Error("Codex judge cannot isolate an unsupported MCP server key");
    names.add(name);
  }
  for (const name of names) args.push("-c", `mcp_servers.${name}.enabled=false`);
  return args;
}
