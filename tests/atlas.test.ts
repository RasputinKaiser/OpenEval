import test from "node:test";
import assert from "node:assert/strict";
import {capture,cues} from "../lib/atlas/capture";
import {report,relevance} from "../lib/atlas/query";
import {openMining} from "../lib/mining/store";

test("Atlas resumes at the last indexed personal prompt even after notifications and agent replies",()=>{
  const db=openMining(":memory:",true);
  try{
    db.exec("INSERT INTO tracks VALUES(1,'codex','one','revision',0,0,0)");
    const put=capture(db,1,"forest","future-model");
    for(const [turn,preview] of ["Go ahead","Actually try again uniquephrase","<task-notification>finished","Tests passed","Inherited"].entries()){
      const kind=turn===3?"assistant":"user";
      db.prepare("INSERT INTO signals(track,turn,kind,at,bytes) VALUES(1,?,?,?,?)").run(turn,kind,turn+1,preview.length);
      put({preview,inherited:turn===4} as Parameters<typeof put>[0],{kind,turn} as Parameters<typeof put>[1]);
    }
    assert.equal(db.serialize().includes("uniquephrase"),false);
    const resume=report(db,{view:"resume"},["codex"]);
    assert.deepEqual(resume.hits.map(h=>h.turn),[1]);
    assert.equal(resume.hits[0].text,"Actually try again uniquephrase");
    assert.equal(report(db,{tag:"short"},["codex"]).count,2);
    assert.equal(report(db,{automation:true},["codex"]).total.prompts,3);
    assert.equal(report(db,{query:"uniquephrase",mode:"literal"},["codex"]).count,1);
    assert.equal(report(db,{},["opencode"]).count,0);
    assert.equal(report(db,{project:"other"},["codex"]).count,0);
    assert.equal(cues("I abandoned the chat").includes("reversal"),false);
  }finally{db.close();}
});
test("Atlas ranks semantic neighbors without shared words and retains exact phrases",()=>{
  const v=Buffer.alloc(512,2);
  assert.equal(relevance("speed",["speed"],"latency",v,v).match,true);
  assert.equal(relevance("speed",["speed"],"latency").match,false);
  assert.equal(relevance("speed",["speed"],"SPEED").exact,true);
});
test("Atlas gives complete terms priority over unrelated compound fragments",()=>{
  const rank=(s:string)=>relevance("disk space",["disk","space"],s);
  assert.ok(rank("storage space").score>rank("screen-space").score);
  assert.ok(rank("space on disk").match);
  assert.ok(rank("disk space").score>rank("space on disk").score);
});
