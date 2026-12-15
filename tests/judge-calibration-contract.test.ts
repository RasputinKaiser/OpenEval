import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { extractJudgeDigest, buildJudgePrompt } from "../lib/insights/judge";
import { validateReceiptCohort } from "../lib/insights/receipt-cohort";

function withTranscript(records: unknown[], fn: (file: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "judge-calibration-"));
  const file = path.join(dir, "source.jsonl");
  fs.writeFileSync(file, records.map(record => JSON.stringify(record)).join("\n"));
  try { fn(file); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test("slash-command goals and recorded tool outputs survive the judge projection", () => withTranscript([
  { type: "user", message: { content: "merge" } },
  { type: "assistant", message: { content: "Merged." } },
  { type: "user", message: { content: "<command-message>retro</command-message>\n<command-name>/retro</command-name>\n<command-args>Record lessons</command-args>" } },
  { type: "assistant", message: { content: [{ type: "tool_use", id: "write", name: "Write", input: { file: "lesson.md" } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "write", content: "File created successfully", is_error: false }] } },
  { type: "assistant", message: { content: "Retrospective recorded." } },
], file => {
  const digest = extractJudgeDigest(file);
  assert.equal(digest.latestUser, "User invoked /retro\nRecord lessons");
  assert.equal(digest.assistantAfterLatestUser, true);
  assert.deepEqual(digest.toolEvidence?.map(tool => [tool.record, tool.name, tool.text]), [[5, "Write", "File created successfully"]]);
  assert.ok(buildJudgePrompt(digest, { durationMin: null, toolErrorRate: 0 }).includes("record 5"));
}));

test("host policy and interruption markers do not replace a real unanswered goal", () => withTranscript([
  { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions\n<INSTRUCTIONS>Use tools</INSTRUCTIONS>\n<environment_context>cwd=/tmp</environment_context>" }] } },
  { type: "event_msg", payload: { type: "user_message", message: "Fix the login bug" } },
  { type: "event_msg", payload: { type: "user_message", message: "[Request interrupted by user]" } },
], file => {
  const digest = extractJudgeDigest(file);
  assert.equal(digest.firstUser, "Fix the login bug");
  assert.equal(digest.latestUser, "Fix the login bug");
  assert.equal(digest.assistantAfterLatestUser, false);
  assert.equal(digest.evidenceCoverage?.contextMessages, 2);
}));

test("Codex tool evidence remains bounded, attributed and separate from assistant claims", () => withTranscript([
  { type: "response_item", payload: { type: "function_call", call_id: "a", name: "exec_command", arguments: JSON.stringify({ cmd: "npm test" }) } },
  { type: "response_item", payload: { type: "function_call_output", call_id: "a", output: JSON.stringify([{ type: "text", text: "start " + "x".repeat(10_000) + " tests 5; pass 4; fail 1" }]) } },
  { type: "assistant", message: { content: "All tests passed." } },
], file => {
  const digest = extractJudgeDigest(file);
  assert.match(digest.toolEvidence![0].text, /fail 1$/);
  assert.equal(digest.toolEvidence![0].name, "exec_command");
  assert.ok(digest.toolEvidence![0].text.length < 1250);
  assert.match(digest.toolEvidence![0].input, /npm test/);
  assert.equal(digest.lastAssistant, "All tests passed.");
}));

test("sidechain tool evidence cannot substantiate parent-session work", () => withTranscript([
  { type: "user", isSidechain: true, message: { content: [{ type: "tool_result", content: "Deployed successfully" }] } },
  { type: "event_msg", payload: { type: "user_message", message: "Deploy" } },
], file => assert.equal(extractJudgeDigest(file).toolEvidence?.length, 0)));

test("executed test witnesses survive later release checks and documentation reads", () => {
  const records: unknown[] = [];
  const result = (id: string, cmd: string, output: string) => records.push(
    { type: "response_item", payload: { type: "function_call", call_id: id, name: "exec_command", arguments: JSON.stringify({ cmd }) } },
    { type: "response_item", payload: { type: "function_call_output", call_id: id, output } },
  );
  result("tests", "swift test", "Test run with 28 tests passed; exit code 0");
  for (let i = 0; i < 10; i++) result(`release-${i}`, "gh release view", "Release published");
  for (let i = 0; i < 15; i++) result(`read-${i}`, "cat release-guide.md", "Run swift test and git push. Tests passed is an example.");
  result("failure", "npm test", "tests failed; exit code 1");
  withTranscript(records, file => {
    const digest = extractJudgeDigest(file);
    assert.ok(digest.toolEvidence!.some(tool => tool.input.includes("swift test") && tool.text.includes("28 tests")));
    assert.match(digest.toolEvidence!.at(-1)!.text, /tests failed/);
    assert.ok(digest.toolEvidence!.length <= 20);
    assert.equal(digest.evidenceCoverage!.omittedToolResults, 27 - digest.toolEvidence!.length);
  });
});

test("automatic continuation summaries do not masquerade as a new human request", () => withTranscript([
  { type: "user", message: { content: "Review performance" } },
  { type: "assistant", message: { content: "Prompt is too long" } },
  { type: "user", message: { content: "This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation. Review performance." } },
], file => {
  const digest = extractJudgeDigest(file);
  assert.equal(digest.latestUser, "Review performance");
  assert.equal(digest.assistantAfterLatestUser, true);
  assert.equal(digest.evidenceCoverage?.contextMessages, 1);
}));

test("one recorded edit preserves multiple corrections without duplicating the old file", () => withTranscript([
  { type: "assistant", message: { content: [{ type: "tool_use", id: "edit", name: "Edit", input: { file_path: "policy.md", old_string: "x".repeat(5000), new_string: "First correction\n" + "middle ".repeat(200) + "\nSecond correction\nThird correction" } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "edit", content: "File updated successfully" }] } },
], file => {
  const input = extractJudgeDigest(file).toolEvidence![0].input;
  assert.match(input, /First correction/); assert.match(input, /Second correction/); assert.match(input, /Third correction/);
  assert.equal(input.includes("old_string"), false);
  assert.ok(input.length < 3001);
}));

test("cohort digest rejects membership changes and duplicate receipt paths before execution", () => {
  const entries = [{ point: { path: "/tmp/a" }, original: { file: "/tmp/a", judgedAt: 1, promptVersion: 3, score: 0.5 } }];
  const digest = crypto.createHash("sha256").update(JSON.stringify([["/tmp/a", 1, 3]])).digest("hex");
  const manifest = { schema: "openeval.receipt-cohort.v1", digest, selection: { source: "codex", model: "gpt-6-luna" }, cohort: entries };
  assert.equal(validateReceiptCohort(manifest).cohort.length, 1);
  assert.throws(() => validateReceiptCohort({ ...manifest, cohort: [...entries, ...entries] }), /duplicate/);
  assert.throws(() => validateReceiptCohort({ ...manifest, digest: "altered" }), /digest mismatch/);
});
