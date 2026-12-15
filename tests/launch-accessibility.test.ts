import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pickerPlacement } from "../components/useSearchablePicker";

const ROOT = path.join(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

test("New Run keeps phone-width controls usable and visibly focusable", () => {
  const client = read("components/NewRunClient.tsx");
  // The sidebar can leave less room than the viewport breakpoint suggests.
  // Both the controls and the summary column must fit their actual container.
  const css = read("app/globals.css");
  assert.match(client, /className="workspace-layout /);
  assert.match(client, /className="workspace-columns gap-4"/);
  assert.match(client, /id="execution-settings-title"[\s\S]*?repeat\(auto-fit,minmax\(min\(100%,14rem\),1fr\)\)[\s\S]*?id="run-name"/);
  assert.match(css, /\.workspace-columns \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /@container workspace \(width >= 50rem\)[\s\S]*?\.workspace-columns \{ grid-template-columns: minmax\(0, 1fr\) 20rem/);
  assert.match(client, /id="parallel-workers"[\s\S]*inputMode="numeric"[\s\S]*min-h-11/);
  assert.match(client, /id="run-samples"[\s\S]*inputMode="numeric"[\s\S]*min-h-11/);
  assert.match(client, /data-testid="start-blockers"/);
  assert.match(client, /focus-visible:ring-2 focus-visible:ring-accent/);
});

test("short menus keep the options reachable when search and custom inputs grow", () => {
  assert.deepEqual(pickerPlacement(248, 93, 384, 32), { above: true, maxHeight: 248, scrollTogether: true });
  assert.deepEqual(pickerPlacement(100, 348, 384, 32), { above: false, maxHeight: 348, scrollTogether: true });
  for (const preferred of [320, 384]) {
    assert.deepEqual(pickerPlacement(600, 550, preferred, 16), { above: false, maxHeight: preferred, scrollTogether: false });
    assert.equal(pickerPlacement(340, 300, preferred, 16).scrollTogether, false);
    assert.equal(pickerPlacement(-4, -12, preferred, 16).maxHeight, 0);
  }
});

test("Harness and model pickers share keyboard navigation and expose touch-sized options", () => {
  const navigation = read("components/useSearchablePicker.ts");
  assert.match(navigation, /event\.key === "Escape"/);
  assert.match(navigation, /triggerRef\.current\?\.focus\(\)/);
  assert.match(navigation, /event\.key === "ArrowDown"/);
  assert.match(navigation, /event\.key === "ArrowUp"/);
  for (const file of ["components/HarnessPicker.tsx", "components/ModelPicker.tsx"]) {
    const picker = read(file);
    assert.match(picker, /useSearchablePicker\(id(?:, 384)?\)/, file);
    assert.match(picker, /aria-controls=\{open \? listId : undefined\}/, file);
    assert.match(picker, /id=\{listId\} role="listbox"/, file);
    assert.match(picker, /aria-hidden="true" className="fixed inset-0 z-10"/, file);
    assert.match(picker, /min-h-10 w-full flex items-center/, file);
    assert.match(picker, /focus-visible:ring-2 focus-visible:ring-accent/, file);
  }
});
