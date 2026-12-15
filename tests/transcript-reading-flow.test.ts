import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(__dirname, "..");
const read = (relativePath: string) => fs.readFileSync(path.join(ROOT, relativePath), "utf8");

test("session reading flow opens on conversation evidence while keeping raw coverage visible", () => {
  const page = read("app/collection/session/page.tsx");
  const transcript = read("components/TranscriptClient.tsx");

  assert.doesNotMatch(page, /TranscriptReadingGuide/, "stale first-window counts must not compete with live counts");
  assert.match(page, /<TranscriptInvestigation/);
  assert.match(transcript, /label: "Tools".*counts.tools/);
  assert.match(transcript, /label: "Errors".*counts.errors/);
  assert.match(transcript, /label: "Conversation".*counts.chat/);
  assert.match(transcript, /All normalized events/);
  assert.match(transcript, /const defaultFilter: Filter/);
  assert.match(transcript, /totalCounts\?\.chat \?\? countTurns\(turns\)\.chat/);
  assert.match(transcript, /Conversation first/);
  assert.match(transcript, /sticky top-2/);
  assert.match(transcript, /match\{visible\.length === 1 \? "" : "es"\} in loaded turns/);
  assert.match(transcript, /Previous transcript match/);
  assert.match(transcript, /Next transcript match/);
  assert.match(transcript, /No matches in the loaded window\. Load next to continue searching/);
});

test("tool evidence keeps call and result phases inspectable", () => {
  const transcript = read("components/TranscriptClient.tsx");

  assert.match(transcript, /t\.tool\.phase === "call" \? "call" : "result"/);
  assert.match(transcript, /Call \$\{show\(t\.tool\.callId\)\}/);
  assert.match(transcript, /Tool evidence/);
});

test("collection search hands the user off to the session catalog", () => {
  const collection = read("components/CollectionClient.tsx");

  assert.match(collection, /query \? "sessions" : selectedSection/);
  assert.match(collection, /isVisible\("sessions"\) && !query/, "hide unrelated rows under search hits");
  assert.equal(collection.match(/<CollectionSearch /g)?.length, 1);
  assert.match(collection, /Search and open retained transcript summaries/);
});
