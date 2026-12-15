import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { SourceMonitor } from "../lib/collection/source-monitor";

test("source monitor coalesces bursts and unregisters removed roots",async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"oe-watch-"));
  let count=0;
  const monitor=new SourceMonitor(()=>count++);
  try {
    monitor.reconcile([dir,dir]);
    assert.equal(monitor.roots,1);
    for(let i=0;i<8;i++) fs.appendFileSync(path.join(dir,"changes.jsonl"),"{}\n");
    for(let i=0;i<50 && !monitor.dirty;i++) await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(count,1);
    assert.equal(monitor.dirty,true);
    monitor.reconcile([]);
    assert.equal(monitor.roots,0);
  } finally {monitor.close(); fs.rmSync(dir,{recursive:true,force:true});}
});

test("metadata fallback catches an append even before directory events arrive",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"oe-sample-"));
  const monitor=new SourceMonitor(()=>{});
  try {
    const file=path.join(root,"active.jsonl");
    fs.writeFileSync(file,"{}\n");
    monitor.reconcile([root]);
    monitor.trackRecent([{path:file,lastEventAt:Date.now()}]);
    monitor.checkMetadata();
    assert.equal(monitor.metadataChanges,0);
    fs.appendFileSync(file,"{}\n");
    monitor.checkMetadata();
    assert.equal(monitor.metadataChanges,1);
  } finally {monitor.close();fs.rmSync(root,{recursive:true,force:true});}
});
