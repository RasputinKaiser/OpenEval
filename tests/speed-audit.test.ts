import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { maintenanceDelay } from "../lib/history-scheduler";
import { intersection, auditTargets, auditWidths, allRoutes, coreRoutes, headingOverlap, mobileLabelOverlaps } from "../lib/layout-audit";
import { usableObservation } from "../lib/collection/observation-service";
import type { Observation } from "../lib/dashboard-observation";

test("maintenance yields to interactive work and pressure without starving the watcher", () => {
  assert.equal(maintenanceDelay(0, 5000, false, false, 0), 0);
  for (const [active, idle, pressure, load] of [
    [2, 2000, false, false],
    [0, 50, false, false],
    [0, 5000, true, false],
    [0, 3000, false, true],
  ] as const) {
    assert.ok(maintenanceDelay(active, idle, pressure, load, 0) > 0);
    assert.equal(maintenanceDelay(active, idle, pressure, load, 120000), 0);
  }
});
test("layout checks ignore adjacent borders and detect actual intersections", () => {
  assert.equal(new Set(allRoutes).size, 27);
  assert.ok(auditWidths.includes(1024));
  const a = { top: 0, left: 0, right: 100, bottom: 20 };
  assert.equal(intersection(a, { ...a, top: 19, bottom: 40 }), 0);
  assert.equal(intersection(a, { ...a, left: 90, right: 200 }), 10);
  for (let i = 0; i < 500; i++) {
    const b = {
      top: (i % 50) - 15,
      left: (i % 150) - 50,
      right: (i % 150) + 50,
      bottom: (i % 50) + 5,
    };
    assert.equal(intersection(a, b), intersection(b, a));
    assert.ok(intersection(a, b) <= 20);
  }
});
test("the audit catches phone labels that overlap outside main even when the links fit", () => {
  // The six centered labels measured at 200% in a 360px viewport with a scrollbar.
  const widths = [57, 95, 67, 94, 66, 49];
  function layout(columns: number, visible = true) {
    const bar = { localName: "nav" };
    const links = widths.map(() => ({ localName: "a", parentElement: bar, previousElementSibling: null as unknown }));
    const labels = widths.map((width, i) => {
      if (i) links[i].previousElementSibling = links[i - 1];
      const left = (i % columns + 0.5) * 349 / columns - width / 2;
      const top = Math.floor(i / columns) * 64;
      return {
        localName: "span", parentElement: links[i],
        textContent: "private label",
        getBoundingClientRect: () => visible
          ? { left, top, right: left + width, bottom: top + 30 }
          : { left: 0, top: 0, right: 0, bottom: 0 },
      };
    });
    return { querySelectorAll: (selector: string) => {
      assert.equal(selector, ".mobile-nav__item > span");
      return labels;
    } } as unknown as Document;
  }
  const issues = mobileLabelOverlaps(layout(6));
  assert.ok(issues.some(issue => issue.kind === "overlap" && issue.px > 15));
  assert.ok(issues.every(issue => issue.other && issue.other !== issue.selector));
  assert.ok(!JSON.stringify(issues).includes("private label"));
  assert.deepEqual(mobileLabelOverlaps(layout(3)), []);
  assert.deepEqual(mobileLabelOverlaps(layout(6, false)), []);
});

test("section jumps catch headings hidden by the newly expanded navigation", () => {
  const targets = auditTargets(coreRoutes);
  assert.ok(targets.includes("/collection?section=fidelity#fidelity"));
  assert.ok(targets.includes("/collection?section=sessions#sessions"));
  assert.equal(targets.length, new Set(targets).size);
  const box = (top: number, bottom: number) => ({
    localName: "h2", getBoundingClientRect: () => ({left: 0, top, right: 200, bottom}),
  });
  const doc = {querySelector: () => box(0, 87)} as unknown as Document;
  const jump = (top: number) => headingOverlap(doc, {querySelector: () => box(top, top+22)} as unknown as HTMLElement);
  assert.equal(jump(64)?.px, 22);
  assert.equal(jump(102), undefined);
});

test("joint previews reject failed or incomplete snapshots and clock drift", () => {
  const v = { at: 100, timeline: {}, collection: {} } as Observation;
  assert.ok(usableObservation(v, 101));
  assert.equal(usableObservation(v, 99), false);
  assert.equal(usableObservation(v, 100 + 86400000), false);
  assert.equal(
    usableObservation({ ...v, timelineError: "incomplete" }, 101),
    false,
  );
  assert.equal(usableObservation({ ...v, timeline: null }, 101), false);
  assert.equal(
    usableObservation(
      { ...v, collection: { ...v.collection!, inventoryPartial: true } },
      101,
    ),
    false,
  );
});
test("rank checkpoints require the same order, scope, vector, scorer and SQLite generation", () => {
  const dir = mkdtempSync(join(tmpdir(), "oe-rank-"));
  try {
    const probe = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "-e",
        `
  const assert=require("node:assert/strict")
  const {openMining}=require("./lib/mining/store")
  const {encrypt}=require("./lib/atlas/capture")
  const {rankCheckpoint,rankStamp}=require("./lib/atlas/rank-checkpoint")
  const db=openMining(undefined,true)
  encrypt("test","fixture")
  const keys=new Map([["rev",1],["rev2",2]])
  const call=(q=4,k=keys,n=false,s={role:"user"})=>rankCheckpoint(db.name,rankStamp(db.name),Buffer.alloc(300,q),k,n,s)
  const old=call(), result={spans:3,matches:new Map([["1/3",{score:.6,offset:31}]])}
  assert.equal(old.read(),undefined)
  old.save(result);assert.deepEqual(call().read(),result)
  assert.equal(call(3).read(),undefined)
  assert.equal(call(4,new Map([...keys].reverse())).read(),undefined)
  assert.equal(call(4,keys,true).read(),undefined)
  assert.equal(call(4,keys,false,{role:"assistant"}).read(),undefined)
  db.exec("CREATE TABLE changed(id INTEGER)")
  assert.equal(old.read(),undefined);old.save(result)
  assert.equal(call().read(),undefined)
  db.close()
 `,
      ],
      { encoding: "utf8", env: { ...process.env, OPENEVAL_DATA_ROOT: dir } },
    );
    assert.equal(probe.status, 0, probe.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
