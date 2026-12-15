import test from "node:test";
import assert from "node:assert/strict";
import { workspaceHref } from "../components/workspace-context";
import { reportCache } from "../lib/atlas/report-cache";

test("project routes round-trip the group without copying unrelated private state",()=>{
  const id="12345678901234567890";
  const link=workspaceHref("/research","/museum","#time?group="+id+"&ref=private");
  assert.equal(link,"/museum#projects/"+id);
  assert.equal(workspaceHref("/museum","/atlas",link.slice(7)),"/atlas#biography/"+id);
  assert.equal(workspaceHref("/atlas","/studio","#biography/"+id),"/studio#history?group="+id);
  assert.equal(workspaceHref("/research","/atlas","#time?group=unknown"),"/atlas");
  assert.equal(workspaceHref("/investigate","/lab","#read=private&feature=sticky+tabs&group="+id),"/lab#git?group="+id+"&feature=sticky+tabs");
  assert.equal(workspaceHref("/passages","/search","#q=one%26two&corpus=tail"),"/search#q=one%26two");
});
test("reader cache enforces both budgets, recency and stable cached identity",()=>{
  const c=reportCache<{v:string}>(120,2);
  const a={v:"a"};c.set("a",a);assert.equal(c.get("a"),a);
  c.set("b",{v:"b"});assert.equal(c.get("a")?.v,"a");
  c.set("c",{v:"c"});assert.equal(c.get("b"),undefined);
  c.set("large",{v:"x".repeat(130)});assert.equal(c.usage().count,2);
  c.set("d",{v:"x".repeat(100)});assert.equal(c.usage().count,1);
  assert.ok(c.usage().bytes<=120);
});
