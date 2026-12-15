# Session Replay and Live Follow

Replay opens collected agent sessions at `/collection/replay?sourceId=…&sessionId=…`. Live's session drawer, Collection session rows, and the transcript viewer provide Replay links; the existing transcript and Run Watch entry points remain available.

## Working with a recording

A session starts paused. The agent tree, activity timeline, virtualized event stream, and evidence inspector share the selected event. On narrow screens, Events, Agents, and Evidence become switchable panels, with sticky playback controls.

- Play or pause, step backward or forward, scrub by event position, or jump to the next error.
- Choose 0.5×, 1×, 2×, 4×, or 8×. By default, playback caps idle waits at two seconds before applying speed, while labeling the actual recorded gap. Clear **Skip idle gaps** for original recorded timing.
- Use Space to play/pause and Left/Right to step while focus is outside an interactive control. Native buttons, filters, and the slider remain keyboard accessible. Reduced motion disables smooth scrolling.
- Search bounded indexed event text and filter by event type. Coverage is explicitly partial while indexing. Search does not imply full-text indexing of every raw envelope; expand source evidence to inspect a larger record.
- Inspect recorded tool identity, pairing, timing, status provenance, captured inputs/results/diffs, and source-record location. **Open transcript evidence** returns to the corresponding record and expansion in the transcript viewer.
- Select linked child/parent tracks on demand. Returning to an opened track restores its selected event and filters. The URL stores the active track, event, and filters on explicit navigation or pause, without writing history on each playback tick.

The timeline preserves source order. A track uses recorded timing only when all indexed timestamps are available and nondecreasing. Otherwise it explicitly uses **event-paced** playback: one event per second at 1×. That spacing is synthetic and is never a measured duration. Tracks keep their own source order; Replay does not infer a global order between clocks on different agents.

## Following new activity

**Follow live** is an explicit opt-in. Visibility-aware polling runs every two seconds with one manifest request in flight, cancellation when navigating away, and retry backoff up to 30 seconds. Indexing catches up in bounded batches. The interface distinguishes following activity, idle, catching up, disconnected, source changed, and source unavailable.

Selecting an earlier event unpins the live position without stopping observation. New arrivals accumulate a count; **Jump to live** selects the newest indexed event. A quiet source or completed turn does not imply the entire agent session has finished.

JSONL records are accepted only after a complete newline-terminated record is available. Incomplete trailing bytes stay in the source and are retried from the last complete boundary. Already indexed bytes and a partly expanded compound record are verified before append continuity is accepted. Replacement, truncation, or a changed indexed record pauses follow and retains the old projection until **Refresh source** explicitly builds a new generation.

## Source capabilities and limits

| Source | Recorded evidence | Continuity and limits |
| --- | --- | --- |
| Codex session JSONL | Messages, reasoning availability, tool calls/results, source timestamps, recorded parent relationships | Complete-record appends; adjacent protocol mirror suppression; source-qualified identities |
| Claude project JSONL | Ordered prose/thinking/tool blocks; IDs, timestamps, explicit inherited flags | Compound envelopes resume across page boundaries without dropping remaining blocks |
| Supported generic JSONL descriptors | Shared known envelopes and configured final-text/tool field mappings | Capabilities depend on recorded fields; missing timing and identity remain unknown |
| Hermes JSON | Messages, recorded tool IDs, optional recorded message timestamps/inherited flags | Bounded snapshot comparison, up to the existing 32 MiB transcript limit; changes to consumed records invalidate the generation |
| Hermes SQLite | Session-scoped row identities, messages, recorded timestamps and tool IDs | Read-only keyset batches; database and WAL revisions checked; full-row digests verify changes even beyond the 8,000-character display body cap |
| Detect-only sources | No replay parser | Explicit unsupported/unavailable explanation |

Only recorded parent relationships create links. Competing active recordings with the same source-qualified identity retain the inventory's canonical winner for totals, but Replay labels the lineage identity ambiguous. A normal archive/current rotation does not create that ambiguity. The known tree stays visible when an unavailable parent is selected, and returning to the prior track restores its position. Unknown children cannot be reconstructed; missing parents, ambiguous identities, and unavailable transcripts remain visible. Explicit inherited flags and Codex's recorded parent-session/child-session metadata boundary are shown as inherited context. Replay does not guess a fork boundary for sources that omit it.

Calls/results pair only through their recorded identity. Missing IDs or multiple outstanding calls with the same ID stay unpaired; timing stays unknown when a reliable pair is unavailable. Error status inferred from output is labeled separately from explicit recorded failure fields. Reasoning starts collapsed; encrypted or absent reasoning is unavailable.

Captured diffs and file references remain source evidence. A path does not preserve a file's historical contents. The existing artifact resolver is owned by evaluation run/case records, and collected session events do not provide that ownership mapping. Therefore this release does **not** open workspace files or provide artifact-history previews from session paths. Existing evaluation artifact previews remain available in run detail and represent their resolver's current contents. No new artifact capture, historical reconstruction, or arbitrary-path resolver is added.

## Derived index and APIs

Replay's rebuildable database is `${OPENEVAL_DATA_ROOT}/data/replay.db`, separate from evaluation history. It stores bounded projections, source references, timeline bins, and parser checkpoints. Sessions index on demand, at most 240 events per batch. The browser requests pages of at most 240 events and renders at most 16 event rows at a time. Expanded source envelopes load on selection and are capped at 64 KiB; ingestion retains the existing 4 MiB JSONL record guard.

Event identity includes source ID, session ID, generation, source-record ordinal, and expansion position. A parser contract change invalidates old transcript cursors with a recoverable refresh response. The current shared parser contract is version 26.

- `GET /api/collection/replay?sourceId=…&sessionId=…` advances one index batch and returns the manifest. `tree=1` lazily discovers linked tracks; `generation=…` checks continuity; `refresh=1` explicitly rebuilds.
- `GET /api/collection/replay/events?sourceId=…&sessionId=…&generation=…` returns a capped page. It accepts `cursor`, `offset`, `eventId`, `kind`, `q`, and `afterSequence`. Cursors are scoped to source, session, generation, and filters.
- `GET /api/collection/replay/event?sourceId=…&sessionId=…&generation=…&id=…` loads selected source detail and its transcript evidence link.

Manifests expose generation, coverage, continuation, timing/lineage capabilities, source state, and bounded timeline metadata. Responses use `private, no-store`. Source resolution uses the server-owned inventory. A client-supplied file path never becomes filesystem authority.

The index is derived evidence, not a second source of truth. If raw data disappears, retained projections are labeled and raw-detail access is disabled. Refresh replaces the indexed generation; it does not alter the raw transcript. Unchanged polls do not parse source records again. Changed JSONL files require prefix integrity reads, and changed Hermes ledgers require prior-row integrity checks; those costs increase with the indexed source size.

## Investigation workspace refinement

Replay uses a compact session summary with a collapsible agent rail, event stream, and evidence inspector. Narrow layouts switch panels and keep playback controls sticky. **Playback options** exposes idle-gap timing and explicit live follow on phones; a new-events banner remains visible while investigating earlier evidence.

The **Activity** filter shows conversation, tools, and failures without bookkeeping or reasoning. **All events** retains every indexed projection in source order. Search covers bounded indexed previews, with incomplete coverage disclosed while indexing. Clear filters returns to the complete indexed sequence.

Deep links, paired-event navigation, and next-error navigation retain up to six preceding matching events for context. The selected event remains explicit. No-later-error feedback does not reload or discard the investigation.

The inspector loads readable content for the selected semantic block on demand, capped at 64 KiB of UTF-8. Compound source records do not mix sibling messages or tool calls into that selected content. Tool pairs are shown together as indexed projections; raw source loss disables expanded contents and preserves clearly labeled projections. **Copy displayed evidence** uses the current redaction setting. Provenance and source envelopes remain available in disclosures, and exact transcript links preserve Replay's position for browser return.

Cold source-qualified lookup prioritizes matching filenames within the server-owned inventory, then verifies their parsed session identity. Filename hints never authorize a file or substitute for identity verification.
