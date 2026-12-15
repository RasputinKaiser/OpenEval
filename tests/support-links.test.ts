import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { SUPPORT_LINKS } from "../components/SupportLinks";
import { installedReleaseUrl } from "../lib/releases";

const ROOT = path.join(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

test("support surface exposes the canonical outbound links with safe external navigation", () => {
  const source = read("components/SupportLinks.tsx");
  assert.deepEqual(SUPPORT_LINKS.map(({ label, href }) => [label, href]), [
    ["GitHub repository", "https://github.com/RasputinKaiser/OpenEval"],
    ["Project site", "https://rasputinkaiser.github.io/OpenEval/"],
    ["Support OpenEval", "https://ko-fi.com/rasputinkaiser"],
    ["Contact on X", "https://x.com/RasputinKaiser"],
  ]);
  const release = installedReleaseUrl(JSON.parse(read("package.json")).version);
  assert.match(release, /^https:\/\/github\.com\/RasputinKaiser\/OpenEval\/releases\/tag\/v\d+\.\d+\.\d+$/);
  assert.match(source, /target="_blank"/);
  assert.match(source, /rel="noopener noreferrer"/);
  assert.match(source, /OpenEval is free and local-first/);
  assert.match(source, /Support is optional/);
});

test("support links are reachable from both persistent desktop and mobile navigation", () => {
  const sidebar = read("components/Sidebar.tsx");
  const mobile = read("components/MobileNav.tsx");
  const readme = read("README.md");

  assert.match(sidebar, /<SupportLinks compact collapsed=\{collapsed\} headingId="desktop-support-links-title" \/>/);
  assert.match(mobile, /<SupportLinks headingId="mobile-support-links-title" \/>/);
  assert.match(mobile, /useFocusTrap\(panelRef, open\)/);
  assert.match(readme, /\]\(https:\/\/ko-fi\.com\/rasputinkaiser\)/);
});


test("settings and the public quick start use the same automatic launcher", () => {
  const panel = read("components/UpdatePanel.tsx");
  assert.match(panel, /installedReleaseUrl\(version\)/);
  assert.match(panel, /release\?\.available/);
  assert.doesNotMatch(panel, /npm run setup/);
  for (const file of ["components/UpdatePanel.tsx", "site/index.html", "README.md"]) {
    assert.match(read(file), /npm run open/, file);
  }
});
