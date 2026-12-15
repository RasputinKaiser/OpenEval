import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  identity,
  restoreDiscovery,
  type Snapshot,
} from "../lib/atlas/discovery";
import { rankIndex, scoreBlock } from "../lib/atlas/rank";
import {
  coordinates,
  allowedTurns,
  indexedTurns,
} from "../lib/atlas/passage-index";
import { preparationFor } from "../components/prepare-history";
import { projectGroups } from "../lib/atlas/genealogy";

test("Prepare only history destinations without passing draft searches or fragment state", () => {
  assert.equal(preparationFor("/settings"), undefined);
  assert.equal(preparationFor("/passages#q=something"), undefined);
  assert.deepEqual(preparationFor("/passages"), {
    view: "passages",
    corpus: "combined",
    deep: true,
    semantic: true,
  });
  assert.equal(preparationFor("/studio")?.view, "history");
  assert.equal(preparationFor("/museum")?.view, "museum");
});

test("A chronology crosses harnesses only via exact turns and stops at hidden evidence", () => {
  const candidates = Array.from({ length: 6 }, (_, i) => ({
    track: i + 1,
    turn: 1,
    at: (i + 1) * 86400000,
    source: ["codex", "hemlock", "claude-code"][i % 3],
    project: "OpenEval",
    model: "m",
    text: "Investigate the transcript calendar in iteration " + i,
    terms: ["calendar", "transcript"],
    quality: 12,
    reason: "Experiment",
    href: "/collection/session?sessionId=" + i,
  }));
  const snapshot: Snapshot = {
    passages: candidates,
    last: candidates.map((t) => [t.track, t.at]),
    matches: [],
    pairs: candidates
      .slice(1)
      .map((after, i) => ({
        before: candidates[i],
        after,
        score: 10,
        gap: 1,
        why: "shared project",
      })),
  };
  const discover = restoreDiscovery(snapshot);
  const chain = (ids: string[]) =>
    discover({ view: "discover", ids }).finds.find(
      (f) => f.id === identity(candidates[2]),
    )!.continuity;
  assert.deepEqual(
    chain([]).map((t) => t.at),
    candidates.slice(0, 5).map((t) => t.at),
  );
  assert.deepEqual(
    chain([identity(candidates[3])]).map((t) => t.at),
    candidates.slice(0, 3).map((t) => t.at),
  );
  assert.deepEqual(chain([])[1].shared, ["calendar", "transcript"]);
  snapshot.pairs[2].before = { ...candidates[2], turn: 999 };
  const result = restoreDiscovery(snapshot)({ view: "discover" }).finds.find(
    (f) => f.id === identity(candidates[2]),
  )!;
  assert.equal(result.continuity.at(-1)?.at, candidates[2].at);
});

test("A matched project uses the same group across worktree labels", () => {
  const rows = [
    { project: "/a/AgentEvals.nosync" },
    { project: "/b/OpenEval" },
    { project: "/c/Elsewhere" },
  ];
  const groups = projectGroups(rows, () => undefined);
  assert.equal(
    groups.groupKey(rows[0].project),
    groups.groupKey(rows[1].project),
  );
  assert.notEqual(
    groups.groupKey(rows[2].project),
    groups.groupKey(rows[1].project),
  );
});

test("Streamed vector scores preserve order and never cache an incomplete revision", () => {
  const db = new Database(":memory:");
  try {
    db.exec("CREATE TABLE v(rev TEXT,seq INTEGER,b BLOB)");
    const parts = Array.from({ length: 7 }, (_, i) =>
      Buffer.alloc(308 * (i + 1), 1 + i),
    );
    for (const [i, b] of parts.entries())
      db.prepare("INSERT INTO v VALUES('a',?,?)").run(i, b);
    const q = Buffer.alloc(300, 5),
      index = rankIndex(),
      stmt = db.prepare("SELECT b FROM v WHERE rev=? ORDER BY seq").pluck();
    for (const b of index.fragments(stmt, "a")) {
      assert.equal(b.length, 308);
      break;
    }
    assert.equal(index.size(), 0);
    index.resize(3000);
    const actual = [...index.fragments(stmt, "a")].flatMap((b) =>
      Array.from(scoreBlock(b, q)),
    );
    assert.deepEqual(actual, Array.from(scoreBlock(Buffer.concat(parts), q)));
    assert.equal(index.size(), 0);
    index.resize(16000);
    assert.deepEqual([...index.fragments(stmt, "a")], parts);
    assert.equal(index.size(), 1);
    assert.deepEqual([...index.fragments(stmt, "a")], parts);
  } finally {
    db.close();
  }
});

test("Compact eligibility matches the reference for 500 irregular turn sequences", () => {
  let seed = 98;
  const rng = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (let i = 0; i < 500; i++) {
    const rows = Array.from({ length: 32 }, (_, j) => ({
      turn: rng() % 301,
      role: j % 2 ? "user" : "assistant",
      text: "",
      automatic: rng() % 5 === 0,
      at: j === 5 ? 0 : Date.UTC(2025, 1, j),
    }));
    const blocks = [
      coordinates(rows.slice(0, 16)),
      coordinates(rows.slice(16)),
    ];
    for (const scope of [
      {},
      { automation: true },
      { role: "assistant", since: "2025-02-03" },
    ]) {
      const base = allowedTurns(blocks, scope),
        index = indexedTurns(blocks, scope);
      assert.equal(index.size, base.size);
      for (const row of rows)
        assert.equal(index.has(row.turn), base.has(row.turn));
    }
  }
});

test("Recovered compact filters keep every real match and never reuse another chunk's payload", async () => {
  const {pack}=await import("../lib/atlas/depth");
  const {warmFilter,compactFilter,resizeFilters,recoverFilter,possible,maintainFilters,excluded,candidates}=await import("../lib/atlas/prefilter");
  const db=new Database(":memory:");
  try {
    db.exec("CREATE TABLE chunks(rev TEXT, seq INTEGER, body BLOB, PRIMARY KEY(rev,seq))");
    const words=Array.from({length:500},(_,i)=>"harness-"+(i*3217).toString(36));
    const row={turn:4,at:1,role:"user",automatic:false,text:words.join(" ")};
    const body=pack([row],"r/0");
    db.prepare("INSERT INTO chunks VALUES('r',0,?)").run(body);
    assert.equal(maintainFilters(db),1);
    const payload=db.prepare("SELECT payload FROM gram_filters").pluck().get() as Buffer;
    const key=warmFilter(body,"r/0",payload);
    const size=compactFilter(key)!.bits.length;
    let reads = 0;
    const read = () => { reads++; return payload; };
    assert.deepEqual(candidates(body,"r/0",[words[0]],[],read),[row]);
    assert.equal(reads,0,"restored filters must skip the payload read");
    const edited = {...row, text: "newest revision"};
    assert.deepEqual(candidates(pack([edited],"r/0"),"r/0",["newest"],[],read),[edited]);
    assert.equal(reads,1,"the same revision id with different bytes must be rechecked");
    resizeFilters(0);
    assert.equal(compactFilter(key),undefined);
    resizeFilters(20*1024**2);
    recoverFilter(key,()=>payload);
    const filter=compactFilter(key)!;
    assert.equal(filter.bits.length,size);
    for(const word of words)assert.ok(possible(filter.bits,[word]));
    assert.equal(excluded(key,["not-a-match"],[4]),false);
    const changed=warmFilter(pack([{...row,text:"different"}],"r/0"),"r/0",payload);
    assert.notEqual(changed,key);
    assert.equal(compactFilter(changed),undefined);
  } finally {resizeFilters(32*1024**2);db.close();}
});

test("A duplicate depth writer reuses coverage, and a failed write rolls back its chunks",async()=>{
  const {commitDepthOnce}=await import("../lib/atlas/incremental");
  const db=new Database(":memory:");
  try {
    db.exec("CREATE TABLE coverage(rev TEXT PRIMARY KEY,n INTEGER,short INTEGER);CREATE TABLE chunks(rev TEXT PRIMARY KEY)");
    const insert=db.prepare("INSERT INTO chunks VALUES(?)");
    assert.throws(()=>commitDepthOnce(db,"r",()=>{insert.run("r");throw Error("changed")}),/changed/);
    assert.equal(db.prepare("SELECT count(*) FROM chunks").pluck().get(),0);
    assert.equal(commitDepthOnce(db,"r",()=>{insert.run("r");db.exec("INSERT INTO coverage VALUES('r',10,1)")}),undefined);
    assert.deepEqual(commitDepthOnce(db,"r",()=>assert.fail("duplicate")), {n:10,short:1});
  }finally{db.close()}
});

test("Ledger enumeration follows storage format for ZCode and excludes hidden Hermes sessions",async()=>{
  const {ledgerSessions}=await import("../lib/mining/hermes");
  const db=new Database(":memory:");
  try {
    db.exec("CREATE TABLE session(id TEXT); INSERT INTO session VALUES('zcode-item')");
    assert.deepEqual([...ledgerSessions(db,"opencode-sqlite")],[{id:"zcode-item"}]);
    db.exec("CREATE TABLE sessions(id TEXT,hidden INTEGER); INSERT INTO sessions VALUES('visible',0),('hidden',1)");
    assert.deepEqual([...ledgerSessions(db,"hermes-sqlite")],[{id:"visible"}]);
    assert.throws(()=>ledgerSessions(db,"unknown-sqlite"),/Unsupported ledger/);
  }finally{db.close()}
});

import { homeProject, matchesProject } from "../lib/home-project";
import { homedir } from "node:os";
import { basename } from "node:path";
import { compactDisplayPath } from "../lib/redaction";
import { historyPreview } from "../lib/collection/history-preview";
import { monthWindows } from "../lib/collection/month-windows";
import { spawnSync } from "node:child_process";

test("Home project labels cover cached basenames and roots without swallowing nested projects", () => {
  assert.equal(homeProject(basename(homedir())), "User");
  for (const project of ["/Users/fixture/", "/home/fixture", "/Users/[redacted]", "~", "C:\\Users\\fixture"]) {
    assert.equal(homeProject(project), "User");
    assert.equal(compactDisplayPath(project, true), "User");
    assert.equal(compactDisplayPath(project, false), project);
    assert.equal(historyPreview({project, text:"", model:""}).project, "User");
  }
  assert.equal(homeProject("/Users/fixture/Code/Moss"), "/Users/fixture/Code/Moss");
  assert.equal(compactDisplayPath("/home/fixture/Moss", true), "~/Moss");
  assert.equal(homeProject(""), "");
  assert.ok(matchesProject("User", "User"));
  assert.ok(!matchesProject("/Users/[redacted]/Moss", "User"));
  assert.ok(matchesProject("/Users/[redacted]/Moss", "moss"));
});

test("Month comparisons keep partial UTC windows and the leap day", () => {
  const days = Array.from({length:30}, (_,i)=>({ date:new Date(Date.UTC(2024,1,i+1)).toISOString().slice(0,10),count:i===28?3:0 }));
  const [feb,mar]=monthWindows(days);
  assert.deepEqual([feb.partial,feb.active,feb.sessions,feb.toMs,mar.partial],[false,1,3,mar.fromMs,true]);
});

test("History CLI provides JSON help and rejects an invalid limit before contacting the server", () => {
  for (const args of [["help"],["sessions","--limit","100"]]) {
    const result=spawnSync(process.execPath,["--import","tsx","lib/cli/history.ts",...args],{encoding:"utf8"});
    assert.equal(result.status,args[0]==="help"?0:2);
    assert.equal(JSON.parse(result.stdout).schema,"openeval.history.v1");
  }
});
