import test from "node:test";
import assert from "node:assert/strict";
import { validLanding } from "../lib/atlas/project-checkpoint";
import type { AtlasReport } from "../lib/atlas/query";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("only successful same-scope Museum views from the last day are displayable", () => {
  const time = 100000000,
    scope = "viewer";
  const museum = { count: 14 };
  const entry = {
    token: "v1",
    scope,
    time,
    report: {
      tree: { museum, depth: { failed: 0 } },
    } as unknown as AtlasReport,
  };
  assert.deepEqual(validLanding(entry, scope, time + 86399999), {
    museum,
    time,
  });
  for (const now of [time - 1, time + 86400000, NaN])
    assert.equal(validLanding(entry, scope, now), undefined);
  assert.equal(validLanding(entry, "other", time), undefined);
  assert.equal(validLanding(undefined, scope, time), undefined);
  const report = {
    tree: { museum, depth: { failed: 1 } },
  } as unknown as AtlasReport;
  assert.equal(validLanding({ ...entry, report }, scope, time), undefined);
});

test("landing storage survives view churn, enforces its own cap and rejects corrupt entries", () => {
  const dir = mkdtempSync(join(tmpdir(), "oe-landing-"));
  try {
    const probe = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "-e",
        `
      const assert=require("node:assert/strict"),fs=require("node:fs");
      const {persistCheckpoint:save,restoreCheckpoint:read}=require("./lib/live/checkpoint-store");
      const path=process.env.OPENEVAL_DATA_ROOT+"/data/parser-checkpoints/";
      for(let i=0;i<7;i++)assert.ok(save("screen"+i,{i},"landing"));
      assert.ok(save("screen6",{i:42},"view"));
      const files=fs.readdirSync(path).filter(x=>x.startsWith("landing-"));
      assert.equal(files.length,6);
      assert.equal(read("screen6","view").i,42);
      assert.equal(read("screen6","landing").i,6);
      for(const f of files)fs.writeFileSync(path+f,Buffer.alloc(60));
      assert.equal(read("screen6","landing"),undefined);
      assert.equal(read("screen6","view").i,42);
    `,
      ],
      { encoding: "utf8", env: { ...process.env, OPENEVAL_DATA_ROOT: dir } },
    );
    assert.equal(probe.status, 0, probe.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a WAL change invalidates fresh answers while a scoped landing preview survives", () => {
  const dir = mkdtempSync(join(tmpdir(), "oe-overview-"));
  try {
    const probe = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "-e",
        `
      const assert=require("node:assert/strict"),fs=require("node:fs");
      const {openMining,miningFile}=require("./lib/mining/store");
      const {encrypt}=require("./lib/atlas/capture");
      const {projectCheckpoint,lastMuseum}=require("./lib/atlas/project-checkpoint");
      const db=openMining(miningFile,true);
      encrypt("fixture","test");
      const scope=["fixture"],query={view:"museum",overviewOnly:true};
      const checkpoint=()=>projectCheckpoint(db,query,scope);
      assert.equal(projectCheckpoint(db,{...query,source:"fixture"},scope),undefined);
      assert.equal(lastMuseum(scope),undefined);
      const report={tree:{museum:{count:7},depth:{failed:0}}};
      checkpoint().save(report);
      assert.deepEqual(checkpoint().read(),report);
      assert.equal(lastMuseum(["other"]),undefined);
      const prior=checkpoint();
      db.exec("CREATE TABLE changed(n INTEGER)");
      assert.equal(checkpoint().read(),undefined);
      prior.save({tree:{museum:{count:1},depth:{failed:0}}});
      assert.equal(lastMuseum(scope).museum.count,7);
      db.close();
      fs.renameSync(miningFile,miningFile+".old");
      assert.equal(lastMuseum(scope),undefined);
      const replacement=openMining(miningFile,true);
      assert.equal(lastMuseum(scope),undefined);
      replacement.close();
    `,
      ],
      { encoding: "utf8", env: { ...process.env, OPENEVAL_DATA_ROOT: dir } },
    );
    assert.equal(probe.status, 0, probe.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

import {nextHistoryChange} from "../lib/atlas/history";
test("overview expiry respects inclusive and exclusive age boundaries",()=>{
  const day=86400000,at=day*100;
  assert.equal(nextHistoryChange([{at}],at-10),at);
  assert.equal(nextHistoryChange([{at}],at+30*day-1),at+30*day);
  assert.equal(nextHistoryChange([{at}],at+30*day),at+30*day+1);
  assert.equal(nextHistoryChange([{at}],at+45*day-20),at+45*day);
  assert.equal(nextHistoryChange([{at}],at+45*day),at+46*day);
});
