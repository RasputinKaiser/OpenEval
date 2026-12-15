import { build } from "esbuild";
import path from "node:path";
import { spawnSync } from "node:child_process";

const outdir = path.resolve(process.env.OPENEVAL_BUILD_DIR || ".next");
await build({
  entryPoints: {
    "openeval-worker": "lib/collection/telemetry-response.ts",
    "mining-worker": "lib/mining/precompute.ts",
    "atlas-query": "lib/atlas/query.ts",
    "atlas-sync": "lib/atlas/sync.ts",
    "observation-worker": "lib/dashboard-observation.ts",
    "dashboard-worker": "lib/collection/dashboard-projection.ts",
  },
  outdir,
  outExtension: { ".js": ".cjs" },
  platform: "node",
  target: "node20",
  format: "cjs",
  bundle: true,
  packages: "external",
  logLevel: "info",
});

// Native acceleration is optional. Keep script and portable fallbacks usable.
if (process.platform === "darwin") {
  const include = path.resolve(path.dirname(process.execPath), "../include/node");
  const cpu = process.arch === "arm64" ? ["-mcpu=apple-m1"] : [];
  function compile(tool, target, args) {
    const result = spawnSync(tool, [...args, "-o", path.join(outdir, target)], {
      timeout: 60_000, stdio: "inherit",
    });
    if (result.status !== 0) console.warn(`Could not build ${target}. Using its fallback.`);
  }
  compile("/usr/bin/swiftc", "atlas-native", ["scripts/atlas-vector.swift"]);
  compile("/usr/bin/swiftc", "atlas-words", ["-O", "scripts/atlas-words.swift"]);
  compile("/usr/bin/clang", "atlas-rank.node", [
    "-O3", ...cpu, "-I", include, "-bundle", "-undefined", "dynamic_lookup", "scripts/atlas-rank.c",
  ]);
}
