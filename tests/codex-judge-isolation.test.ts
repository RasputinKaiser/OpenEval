import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { codexJudgeIsolationArgs } from "../lib/grader/codex-isolation";

test("Codex judges disable unrelated services without changing operator settings", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "judge-isolation-"));
  const file = path.join(dir, "config.toml");
  const config = '[mcp_servers.alpha]\ncommand="some-command"\n[mcp_servers.alpha.env]\nTOKEN="private-placeholder"\n[mcp_servers."beta-server"]\nurl="https://example.test"\n';
  fs.writeFileSync(file, config);
  try {
    const args = codexJudgeIsolationArgs(file);
    assert.ok(args.includes("plugins") && args.includes("multi_agent") && args.includes("shell_tool"));
    assert.ok(args.includes("project_doc_max_bytes=0"));
    assert.equal(args.filter(arg => arg === "mcp_servers.alpha.enabled=false").length, 1);
    assert.ok(args.includes("mcp_servers.beta-server.enabled=false"));
    assert.equal(args.join(" ").includes("private-placeholder"), false);
    assert.equal(fs.readFileSync(file, "utf8"), config);
    fs.writeFileSync(file, '[mcp_servers."unsafe.key"]\ncommand="some-command"\n');
    assert.throws(() => codexJudgeIsolationArgs(file), /unsupported MCP server key/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
