import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { parseGrowingFile } from "../lib/live/append-checkpoint";
import { parseCodexSession } from "../lib/live/parse-codex";
import { parseLiveSession } from "../lib/live/parse-claude";
import { readFileLines } from "../lib/live/util";

for (const codex of [true,false]) test((codex?"Codex":"Claude")+" verified append resumes across open tool calls and rejects changed prefixes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"oe-append-"));
  const file = path.join(dir,"stream.jsonl");
  try {
    const time = Date.UTC(2026,1,1);
    const lines = codex ? [
      {type:"session_meta",payload:{id:"s"}},
      {type:"response_item",payload:{type:"function_call",name:"read",call_id:"x"}},
      {type:"response_item",payload:{type:"function_call_output",call_id:"x",output:"Exit code: 0"}},
    ] : [
      {type:"system",sessionId:"s"},
      {type:"assistant",message:{content:[{type:"tool_use",name:"read",id:"x"}]}},
      {type:"user",message:{content:[{type:"tool_result",tool_use_id:"x",content:"ok"}]}},
    ];
    const records = lines.map((row,i)=>JSON.stringify({...row,timestamp:new Date(time+i*1000).toISOString()})+"\n");
    let resumed = false;
    const parser: Parameters<typeof parseGrowingFile>[0]=(f,l,n,d,m,c)=>{
      resumed=!!c?.state;
      return codex ? parseCodexSession(f,l,n,d,m,c) : parseLiveSession(f,l,n,d,m,undefined,undefined,true,c);
    };
    const parse = (mt:number)=>parseGrowingFile(parser,file,"proj",fs.statSync(file).size,mt,"ctx",false);
    fs.writeFileSync(file,records[0]+records[1]);
    assert.ok(parse(time+2000));
    fs.appendFileSync(file,records[2]);
    const inc=parse(time+3000);
    assert.ok(resumed);
    assert.equal(inc?.toolDurations[0]?.maxMs,1000);
    const full=parser(file,readFileLines(file),fs.statSync(file).size,"proj",time+3000);
    assert.deepEqual({...inc,staleMs:0},{...full,staleMs:0});
    fs.writeFileSync(file,records.join("").replace("read","edit")+"{}\n");
    assert.equal(parse(time+4000)?.toolDurations[0]?.name,"edit");
    assert.equal(resumed,false);
    fs.writeFileSync(file,records[0]+records[1].trim());
    parse(time+5000);
    fs.appendFileSync(file,"\n"+records[2]);
    parse(time+6000);
    assert.equal(resumed,false);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test("checkpoint files authenticate parser context and fall back after corruption",async()=>{
  const {persistCheckpoint,restoreCheckpoint}=await import("../lib/live/checkpoint-store");
  const key=crypto.randomUUID();
  const secret="sensitive text "+key;
  persistCheckpoint(key,{secret});
  assert.deepEqual(restoreCheckpoint(key),{secret});
  assert.equal(restoreCheckpoint(key+"other"),undefined);
  const {ROOT}=await import("../lib/config");
  const {PARSER_VERSION}=await import("../lib/live-cache");
  const {createHash}=await import("node:crypto");
  const file=path.join(ROOT,"data","parser-checkpoints",createHash("sha256").update(JSON.stringify([1,PARSER_VERSION,process.versions.v8,key])).digest("hex"));
  const bytes=fs.readFileSync(file);
  assert.equal(bytes.includes(secret),false);
  bytes[bytes.length-1]^=1;
  fs.writeFileSync(file,bytes);
  assert.equal(restoreCheckpoint(key),undefined);
  fs.unlinkSync(file);
});
