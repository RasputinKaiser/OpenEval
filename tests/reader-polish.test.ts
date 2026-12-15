import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  readTranscriptWindow,
  parseTranscriptRecords,
} from "../lib/live/transcript";
import {
  canContinue,
  prefixProof,
  detailPoint,
  indexWindow,
} from "../lib/collection/record-window";
import { ownsRollout } from "../lib/collection/resolver";
import type { TranscriptCursorPayload } from "../lib/collection/transcript-cursor";
import { recordScanner } from "../lib/live/recorded-text";
import { literalPattern } from "../lib/live/reader-text";

function temp(t: import("node:test").TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oe-reader-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("incremental reads verify all consumed bytes, identity and complete boundaries", (t) => {
  const file = path.join(temp(t), "rollout-test-owned.jsonl");
  const line =
    JSON.stringify({ type: "session_meta", payload: { id: "owned" } }) + "\n";
  const prefix = line + "x".repeat(280000) + "\n";
  fs.writeFileSync(file, prefix);
  assert.equal(ownsRollout(file, "owned"), true);
  assert.equal(ownsRollout(file, "other"), false);
  const proof = prefixProof(file, "fixture-A", prefix.length);
  fs.appendFileSync(file, "more\n");
  assert.ok(
    canContinue(file, "fixture-B", proof, prefix.length, prefix.length + 5),
  );
  fs.writeFileSync(
    file,
    prefix.slice(0, 140000) + "q" + prefix.slice(140001) + "more\n",
  );
  assert.equal(
    canContinue(file, "fixture-C", proof, prefix.length, prefix.length + 5),
    false,
  );
  fs.writeFileSync(file, prefix.trimEnd());
  const partial = prefixProof(file, "fixture-D", prefix.length - 1);
  fs.appendFileSync(file, "\n");
  assert.equal(
    canContinue(file, "fixture-E", partial, prefix.length - 1, prefix.length),
    false,
  );
  fs.renameSync(file, file + ".old");
  fs.writeFileSync(file, prefix + "more\n");
  assert.equal(
    canContinue(file, "fixture-F", proof, prefix.length, prefix.length + 5),
    false,
  );
  fs.writeFileSync(file, line.replace("owned", "other") + line);
  assert.equal(ownsRollout(file, "owned"), false);
});

test("block seeks address individual compound fields and resume across a split window", (t) => {
  const file = path.join(temp(t), "session.jsonl");
  const line =
    JSON.stringify({ type: "user", message: { content: "prompt" } }) + "\n";
  const compound =
    JSON.stringify({
      type: "assistant",
      message: {
        content: [
          { type: "thinking", thinking: "note" },
          { type: "text", text: "response" },
        ],
      },
    }) + "\n";
  fs.writeFileSync(file, line.repeat(239) + compound + line);
  const a = readTranscriptWindow(file, "claude-projects");
  assert.equal(a.turns.length, 240);
  assert.ok(a.consumedBytes! > a.nextByteOffset);
  const b = readTranscriptWindow(file, "claude-projects", {
    byteOffset: a.nextByteOffset,
    state: a.nextState,
  });
  const proof = prefixProof(file, file, b.consumedBytes!);
  indexWindow(b, proof);
  const cursor = {
    proof,
    state: a.nextState,
    byteOffset: a.nextByteOffset,
  } as TranscriptCursorPayload;
  assert.equal(detailPoint(cursor, 239), undefined);
  assert.equal(detailPoint(cursor, 242), undefined);
  const point = detailPoint(cursor, 240);
  assert.ok(point);
  const probe = recordScanner("", false, 240);
  const detail = readTranscriptWindow(file, "claude-projects", {
    ...point,
    visit: probe.scan,
  });
  assert.equal(detail.turns.length, 1);
  assert.equal(probe.result().detail, "response");
});

test("development cues are suggestions grounded in readable prose and exclude tool output", () => {
  const probe = recordScanner("", false, undefined, 0, true);
  parseTranscriptRecords(
    [
      { type: "user", message: { content: "Let's use the small index." } },
      {
        type: "assistant",
        message: { content: "We switched to incremental reads." },
      },
      {
        type: "response_item",
        payload: {
          type: "function_call_output",
          call_id: "id",
          output: "We chose this.",
        },
      },
    ].map((v) => JSON.stringify(v)),
    { visit: probe.scan },
  );
  assert.deepEqual(
    probe.result().rows.map((x) => x.cue),
    ["Decision", "Change of direction"],
  );
  assert.ok(probe.result().rows.every((x) => x.key.includes("@")));
  assert.equal("İ a.[x] A.[X]".match(literalPattern("a.[x]"))?.length, 2);
});
test("paging does not break surrogate pairs", () => {
  const body = "x".repeat(11999) + "🪵end";
  let output = "";
  for (let i = 0; i < 2; i++) {
    const probe = recordScanner("", false, 0, i);
    parseTranscriptRecords(
      [JSON.stringify({ type: "user", message: { content: body } })],
      { visit: probe.scan },
    );
    const part = probe.result().detail!;
    assert.equal(Buffer.from(part).toString(), part);
    output += part;
  }
  assert.equal(output, body);
});

test("changed fragments rescore independently and preserve exact positions, filters and query identity", (t) => {
  const dir = temp(t);
  const run = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "-e",
      `
 const assert=require("node:assert/strict");
 const {encrypt}=require("./lib/atlas/capture");
 const {fragmentScores,fragmentStats}=require("./lib/atlas/score-fragments");
 const {scoreBlock}=require("./lib/atlas/rank");
 encrypt("fixture","fixture");
 const block=Buffer.alloc(308*2,3),q=Buffer.alloc(300,2);
 block.writeUInt32LE(2,0);block.writeUInt32LE(9,308);
 const score=(bytes,vector)=>{
   const a=fragmentScores("fixture",vector);
   const got=[];
   a.score(bytes,(i,v)=>got.push([i,v]));
   a.save();
   assert.deepEqual(got,Array.from(scoreBlock(bytes,vector),(v,i)=>[i,v]).filter(pair=>pair[1]>=.42));
 };
 score(block,q);score(block,q);
 assert.equal(fragmentStats.reused,2);
 block[25]=200;score(block,q);
 score(block,Buffer.alloc(300,255));
 assert.equal(fragmentStats.rescored,6);
 `,
    ],
    { encoding: "utf8", env: { ...process.env, OPENEVAL_DATA_ROOT: dir } },
  );
  assert.equal(run.status, 0, run.stderr);
});

import { POST } from "../app/api/collection/transcript/route";
import { _setCollectionSourceDefsForTest } from "../lib/collection/sources";
test("reader API opens a long record after growth, follows new turns and rejects rewrites", async (t) => {
  const root = temp(t),
    file = path.join(root, "reader.jsonl");
  const sessionId = "reader",
    sourceId = "fixture";
  _setCollectionSourceDefsForTest([
    {
      id: sourceId,
      label: "Reader",
      roots: [root],
      format: "jsonl-dir",
      parseable: true,
    },
  ]);
  t.after(() => _setCollectionSourceDefsForTest(null));
  const post = (data: object) =>
    POST(
      new Request("http://localhost/api/collection/transcript", {
        method: "POST",
        body: JSON.stringify({ sourceId, sessionId, ...data }),
      }),
    );
  const line = (content: string) =>
    JSON.stringify({ type: "user", sessionId, message: { content } }) + "\n";
  fs.writeFileSync(file, line("x".repeat(12000) + "found") + line("old"));
  const response = await post({ query: "found" });
  assert.equal(response.status, 200);
  const first = await response.json();
  assert.ok(first.follow);
  assert.equal(first.rows[0].page, 1);
  fs.appendFileSync(file, line("new"));
  const detail = await post({ cursor: first.windowCursor, target: 0, page: 1 });
  assert.equal(detail.status, 200);
  assert.deepEqual(await detail.json(), {
    detail: "found",
    continued: true,
    seek: "block",
  });
  const more = await post({ cursor: first.follow });
  const next = await more.json();
  assert.equal(next.rows.length, 1);
  assert.equal(next.rows[0].index, 2);
  assert.equal(next.rows[0].excerpt, "new");
  fs.writeFileSync(
    file,
    line("x".repeat(12000) + "other") +
      line("old") +
      line("new") +
      line("different"),
  );
  assert.equal(
    (await post({ cursor: first.windowCursor, target: 0, page: 1 })).status,
    409,
  );
  assert.equal((await post({ cursor: first.follow })).status, 409);
  assert.equal(
    (await post({ cursor: next.follow, sessionId: "unrelated" })).status,
    409,
  );
});
