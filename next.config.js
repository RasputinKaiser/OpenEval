const path = require("path");
const distDir = process.env.OPENEVAL_BUILD_DIR || ".next";
const runtimeArtifacts = ["data", ".codex", ".test-data", ".playwright-mcp", ".claude/worktrees"];
const otherBuilds = [".next", ".next-judge-polish-build", ".next-judge-polish-dev", ".next-interactive", ".next-motion", ".pages-dist"].filter((dir) => dir !== distDir);
const runtimeTraceExcludes = [...runtimeArtifacts, ...otherBuilds].flatMap((dir) => [`**/${dir}`, `**/${dir}/**/*`]);

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Validation previews can build independently of the running development server.
  distDir,
  // Keep the first history request ahead of unrelated routes on cold starts.
  experimental: { preloadEntriesOnStart: false },
  // Pin the workspace root so a stray parent-directory lockfile doesn't confuse file tracing.
  outputFileTracingRoot: path.join(__dirname),
  // Mutable operator evidence and old build trees are runtime inputs, not
  // deployment files. Exclude them before tracing can crawl private archives.
  outputFileTracingExcludes: { "**/*": runtimeTraceExcludes },
  serverExternalPackages: ["better-sqlite3"],
  webpack: (config) => {
    config.resolve.fallback = { ...config.resolve.fallback, fs: false };
    // Next 15 applies outputFileTracingExcludes after its webpack trace has
    // already enumerated dynamic filesystem inputs. Apply the same runtime
    // exclusions to that earlier trace so private archives aren't crawled.
    for (const plugin of config.plugins ?? []) {
      if (plugin?.constructor?.name === "TraceEntryPointsPlugin" && Array.isArray(plugin.traceIgnores)) {
        plugin.traceIgnores.push(...runtimeTraceExcludes);
      }
    }
    return config;
  },
};
module.exports = nextConfig;
