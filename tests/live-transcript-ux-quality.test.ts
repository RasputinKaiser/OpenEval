import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AgentReasoningBlock,
  getReasoningView,
  isAgentReasoningTurn,
  MAX_REASONING_CHARS,
  MAX_REASONING_PARAGRAPHS,
} from "../components/live/AgentReasoningBlock";

import { timelinePage } from "../components/live/live-shared";
import type { LiveTranscriptTurn } from "../lib/live";

const ROOT = path.join(__dirname, "..");
const read = (relativePath: string) => fs.readFileSync(path.join(ROOT, relativePath), "utf8");

test("reasoning classification and display projection remain bounded", () => {
  assert.equal(isAgentReasoningTurn({ type: "response_item", subtype: "agent_reasoning", label: "Assistant" }), true);
  assert.equal(isAgentReasoningTurn({ type: "message", subtype: "text", label: "Assistant" }), false);

  const longPreview = Array.from({ length: MAX_REASONING_PARAGRAPHS + 3 }, (_, index) => `Paragraph ${index} ${"detail ".repeat(700)}`).join("\n\n");
  const bounded = getReasoningView(longPreview);
  assert.equal(bounded.status, "available");
  assert.ok(bounded.truncated);
  assert.ok(bounded.paragraphs.length <= MAX_REASONING_PARAGRAPHS);
  assert.ok(bounded.paragraphs.join("\n").length <= MAX_REASONING_CHARS);
  assert.equal(getReasoningView("(encrypted reasoning)").status, "encrypted");
  assert.equal(getReasoningView("(1 thinking block)").status, "unavailable");
  assert.equal(getReasoningView("(truncated reasoning)").status, "truncated");
});

test("rendered reasoning uses disclosure, metadata, and safe unavailable copy", () => {
  const available = renderToStaticMarkup(React.createElement(AgentReasoningBlock, {
    preview: "First bounded paragraph.\n\nSecond bounded paragraph.",
    model: "gpt-test",
    at: Date.parse("2026-01-05T10:00:05.000Z"),
  }));
  assert.match(available, /<details/);
  assert.match(available, /<summary/);
  assert.match(available, /Agent reasoning/);
  assert.match(available, /Model: gpt-test/);
  assert.match(available, /First bounded paragraph\./);
  assert.match(available, /Second bounded paragraph\./);

  const unavailable = renderToStaticMarkup(React.createElement(AgentReasoningBlock, { preview: "(encrypted reasoning)" }));
  assert.match(unavailable, /Content unavailable/);
  assert.match(unavailable, /encrypted or was not emitted/);
  assert.match(unavailable, /raw transcript remains authoritative/);
  assert.doesNotMatch(unavailable, /encrypted reasoning/);

  const truncated = renderToStaticMarkup(React.createElement(AgentReasoningBlock, { preview: "(truncated reasoning)" }));
  assert.match(truncated, /Preview truncated/);
  assert.match(truncated, /truncated reasoning marker/);
  assert.doesNotMatch(truncated, /\(truncated reasoning\)/);
});

test("the Live drawer shows a readable first line only for an available recorded note", () => {
  const render = (preview: string) => renderToStaticMarkup(React.createElement(AgentReasoningBlock, {
    preview, showExcerpt: true, at: 1_720_000_000_000,
  })).split("</summary>")[0];
  const summary = render("The bridge opens before dawn.\nA separate paragraph.");
  assert.match(summary, /The bridge opens before dawn/);
  assert.doesNotMatch(summary, /A separate paragraph/);
  assert.match(summary, /<time/);
  assert.doesNotMatch(render("x".repeat(3000)), /x{200}/);
  for (const marker of ["(encrypted reasoning)", "(1 thinking block)", "(truncated reasoning)"]) {
    const hidden = render(marker);
    assert.ok(!hidden.includes(marker));
    assert.match(hidden, /Content unavailable|Preview truncated/);
  }
});

test("Live timeline pages start at the newest evidence and keep chronological order", () => {
  const turns = Array.from({ length: 53 }, (_, i): LiveTranscriptTurn => ({
    type: "message", label: "Assistant", severity: i === 2 ? "error" : i === 50 ? "warning" : "info",
    preview: `note ${i}`, ...(i % 2 ? { reasoning: { source: "generic", kind: "summary" } as const } : {}),
  }));
  const latest = timelinePage(turns, "all", 0);
  assert.equal(latest.rows.length, 24);
  assert.deepEqual(latest.counts, { all: 53, notes: 26, issues: 2 });
  assert.deepEqual(latest.rows, turns.slice(-24));
  const earlier = timelinePage(turns, "all", 1);
  const oldest = timelinePage(turns, "all", 2);
  assert.deepEqual([...oldest.rows, ...earlier.rows, ...latest.rows], turns);
  assert.deepEqual(timelinePage(turns, "issues", 0).rows, [turns[2], turns[50]]);
  assert.deepEqual(timelinePage(turns, "notes", 1).rows, [turns[1], turns[3]]);
  assert.deepEqual(timelinePage(turns.slice(0, 3), "all", 2).rows, turns.slice(0, 3));
  assert.deepEqual(timelinePage([], "all", 0).rows, []);
});

test("agent reasoning has an explicit bounded disclosure contract", () => {
  const reasoning = read("components/live/AgentReasoningBlock.tsx");

  assert.match(reasoning, /<details/);
  assert.match(reasoning, /<summary/);
  assert.match(reasoning, /Agent reasoning/);
  assert.match(reasoning, /Model unavailable/);
  assert.match(reasoning, /raw transcript/);
  assert.match(reasoning, /MAX_REASONING_PARAGRAPHS/);
  assert.match(reasoning, /MAX_REASONING_CHARS/);
});

test("transcript and Live surfaces keep reasoning distinct from ordinary prose", () => {
  const transcript = read("components/TranscriptClient.tsx");
  const drawer = read("components/live/SessionDrawer.tsx");
  const table = read("components/live/SessionTable.tsx");
  const livePage = read("app/live/page.tsx");
  const sessionPage = read("app/collection/session/page.tsx");

  assert.match(transcript, /isAgentReasoningTurn/);
  assert.match(transcript, /<AgentReasoningBlock/);
  assert.match(drawer, /<AgentReasoningBlock/);
  assert.match(drawer, /errors and agent reasoning/);
  assert.match(table, /No parsed sessions are available in this scan/);
  assert.match(livePage, /ERRORING_TURN_CAP/);
  assert.match(livePage, /isAgentReasoningTurn/);
  assert.match(sessionPage, /<TranscriptClient/);
  assert.match(transcript, /<TranscriptSearch[^>]*count=\{notesCount\}/);
  assert.match(read("components/TranscriptSearch.tsx"), /Agent reasoning and saved plans appear in Notes &amp; scratchpads/);
});

test("existing transcript navigation and conversation-first defaults remain wired", () => {
  const transcript = read("components/TranscriptClient.tsx");

  assert.match(transcript, /const defaultFilter: Filter/);
  assert.match(transcript, /totalCounts\?\.chat \?\? countTurns\(turns\)\.chat/);
  assert.match(transcript, /Previous transcript match/);
  assert.match(transcript, /Next transcript match/);
  assert.match(transcript, /Load next .*to continue search/);
});
