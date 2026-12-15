import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

test("saved startup reports are exact-query, private, verified, and never replace good data with partial results", async () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"oe-start-"));
  const old=process.env.OPENEVAL_DATA_ROOT;
  process.env.OPENEVAL_DATA_ROOT=root;
  try {
    const {savedReport,saveReport}=await import("../lib/collection/saved-telemetry");
    const {sessionTelemetry,telemetryQuery}=await import("../lib/collection/session-telemetry");
    const q=telemetryQuery.parse({});
    const snap={value:{sessions:[],aggregate:{}},generatedAtMs:Date.now()-10} as unknown as Parameters<typeof sessionTelemetry>[0];
    const {report}=sessionTelemetry(snap,q);
    saveReport(q,report);
    assert.equal(savedReport(q)?.stale,true);
    assert.equal(savedReport({...q,page:2}),null);
    const legacy=telemetryQuery.parse({legacy:"1"});
    assert.equal(savedReport(legacy),null);
    saveReport(legacy,report);
    assert.equal(savedReport(legacy),null);
    assert.equal(savedReport(telemetryQuery.parse({source:"ncode"})),null);
    saveReport(q,{...report,partial:true,generatedAtMs:Date.now()});
    assert.equal(savedReport(q)?.generatedAtMs,report.generatedAtMs);
    saveReport({...q,q:"private query"},report);
    assert.equal(savedReport({...q,q:"private query"}),null);
    const dir=path.join(root,"data","telemetry-views");
    const file=path.join(dir,fs.readdirSync(dir)[0]);
    assert.equal(fs.statSync(file).mode & 0o077,0);
    const encoded = JSON.parse(fs.readFileSync(file,"utf8"));
    assert.ok(encoded.gzip);
    fs.writeFileSync(file,JSON.stringify({...encoded,checksum:"bad"}));
    assert.equal(savedReport(q),null);
    fs.writeFileSync(file,JSON.stringify({...encoded,gzip:"corrupt"}));
    assert.equal(savedReport(q),null);
  } finally {
    if (old===undefined) delete process.env.OPENEVAL_DATA_ROOT; else process.env.OPENEVAL_DATA_ROOT=old;
    fs.rmSync(root,{recursive:true,force:true});
  }
});
