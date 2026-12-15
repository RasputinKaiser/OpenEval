import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {CaseDefinitionSchema} from "../lib/cases";
import {transcriptCase} from "../lib/transcript-case";
import {regressionSignals} from "../lib/regression-signals";
import type {ComparisonRow} from "../lib/comparison";
import {withDirectoryIndex,listDirectory,directoryStats} from "../lib/live/directory-index";

test("case drafts use a literal expectation and pass the strict loader",()=>{
  const draft=CaseDefinitionSchema.parse(transcriptCase("Example","Give a version","v1.0 [x] + $5"));
  const check=draft.graders[0];
  assert.ok(check.type==="regex_match");
  assert.ok(new RegExp(check.pattern).test("v1.0 [x] + $5"));
  assert.equal(transcriptCase("","",""),null);
});
test("resource comparisons require matched samples and compatible costs",()=>{
  const row={caseId:"a",outcome:"passed",a:[{durationMs:2,cost:1,costSource:"inferred"}],b:[{durationMs:3,cost:2,costSource:"measured"}]} as ComparisonRow;
  const result=regressionSignals([row,{...row,outcome:"excluded"}]);
  assert.equal(result.slower,1);
  assert.equal(result.priced,0);
});
test("directory index reuses unchanged listings and reconciles additions",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"oe-dirs-"));
  const read=()=>withDirectoryIndex(root,()=>listDirectory(root).map(f=>f.name));
  try {
    assert.deepEqual(read(),[]);
    read();
    assert.equal(directoryStats.directoryHits,1);
    fs.writeFileSync(path.join(root,"file"),"ok");
    assert.deepEqual(read(),["file"]);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
