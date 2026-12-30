import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { REPOSITORY_URL, PROJECT_SITE_URL } from "../lib/releases";
const read = (path: string) => readFileSync(path, "utf8");

test("Spektis branding retains the OpenEval migration identity and existing release URLs", () => {
  const readme = read("README.md");
  const html = read("site/index.html");
  const app = read("app/layout.tsx");
  const pkg = JSON.parse(read("package.json"));
  const manifest = JSON.parse(read("public/manifest.json"));
  assert.match(readme, /^# Spektis \(formerly OpenEval\)/);
  assert.match(readme, /name="inside-openeval"/);
  assert.match(readme, /name="using-openeval-from-an-agent-or-script"/);
  assert.match(html, /<title>Spektis \| Open-source AI agent analytics and evaluations<\/title>/);
  assert.match(html, /property="og:site_name" content="Spektis"/);
  assert.ok(html.includes(`rel="canonical" href="${PROJECT_SITE_URL}"`));
  assert.ok(readme.includes(REPOSITORY_URL + ".git"));
  assert.equal(pkg.name, "openeval");
  assert.equal(manifest.name, "Spektis");
  assert.equal(manifest.short_name, "Spektis");
  assert.match(app, /title: "Spektis/);
  assert.match(readme, /OPENEVAL_DATA_ROOT/);
  assert.match(readme, /openeval\.history\.v1/);
  assert.match(app, /openeval-theme/);
  assert.match(read("lib/releases.ts"), /RasputinKaiser\/OpenEval/);
  assert.match(read("app/api/atlas/route.ts"), /X-OpenEval-Prepare/);
});
