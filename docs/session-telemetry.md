# Session telemetry and transcript investigation

Open **Telemetry** in the sidebar or mobile navigation. From the keyboard, press `g`, then `t`. Press `/` to focus search.

## From a spike to the event

1. Pick the time range and choose **Session start** or **Last active**. Use **Tokens**, **Cost**, **Sessions**, **Tool calls**, or **Tool errors** to change the chart and ranking.
2. Use the chart or the day picker to narrow results. On the chart, use the arrow keys, Home, and End to move, then Enter to select. **Square root** makes smaller days easier to see alongside a large spike. Changing scale leaves the values unchanged.
3. Choose a project, model, source, or tool to filter the session list. Use **Rank sessions** to find the slowest calls, largest sessions, or most expensive work. Select an active filter to remove it.
4. Open the session title to read the conversation. The action at the end of each row opens the investigation view with the applicable tool and event mode.
5. In **Search across this session**, choose an event type or search a phrase. Select a result to see up to three events on each side. **Inspect in Replay** opens that exact indexed event. **Open transcript evidence** follows the source record and its expansion when raw evidence is available.

## Reading the data

- A UTC day contains **whole sessions** grouped by the chosen date. Last activity can include file modification time. Choose a daily, weekly or monthly interval. Longer ranges use coarser buckets to preserve coverage. Select two bars with **Select range** to inspect their dates. **All history** includes older and undated sessions in totals, results and export.
- Prior values cover the immediately preceding interval of equal length. The current day is unfinished. A day filter narrows totals and results while keeping the surrounding chart. OpenEval omits the comparison when the preceding interval has no sessions.
- Tokens sum input and output. Cache reads and writes appear separately. A dash means unknown. A tilde marks an estimate, including totals containing estimated costs. Coverage shows how many sessions contribute token and cost evidence.
- The list shows 40 rows per page. Totals cover the entire selection. Group lists show up to 12 rows. A session using two models contributes its whole totals to both model groups, so those rows can overlap. Filtering by tool finds sessions using that tool. Their costs and tokens still describe the entire session.
- The tool breakdown uses retained summaries. For Codex, the per-tool count and maximum keep updating after the first 256 timings. Percentiles use that bounded sample. The summary retains up to ten timing groups including the longest observed span. Archived summaries from earlier parsers can have lower limits. Slow-call search requires matching call and result IDs, tool names, reciprocal links and ordered timestamps. Overlapping calls can make summed elapsed time exceed wall time.
- **Rescan** requests a fresh collection snapshot. Check the snapshot time and coverage messages. Archived summaries can remain in totals after a raw file disappears.

## Search scope and privacy

**Collection** searches previously indexed excerpts across sessions. **Update index** checks the source inventory and updates changed files. **Stop indexing** leaves committed work available for the next pass. A job continues if you leave Collection. Stop takes effect between batches. Each batch attempts up to 12 files with a soft 350 ms budget and a 125 ms pause. A long file can exceed that budget. Updates run in one background worker with a 256 MiB JavaScript old-generation heap limit. Database-backed Hermes sessions use their own session search. Typing a search never starts a source scan.

**Search across this session** searches the local Replay index. It uses literal matches in labels and bounded previews. Collection can find words in separate events, while a single-event query needs the phrase together. Try a shorter term if the handoff has no match. Check coverage and use **Continue indexing** on long sessions. Reasoning stays collapsed. The transcript's **Find in loaded turns** filters only pages already read.

**Export** streams newline-delimited JSON for every matching session. It omits prompt text, titles, paths, and event bodies. Rows retain session and source IDs, a stable project hash, model details, counters and measurement sources. Treat the file and URLs containing search terms as private. Exports use the snapshot available at download time.

## Evaluations

**Runs** searches the stored history before pagination, including case IDs and names. **Has failed cases** finds graded failures, while **Failed runs** filters execution status. **Cases** separates attempts on the current definition from other versions.

**Leaderboard** uses the latest 200 runs. Its overall rate uses passed and failed attempts. It lists errors, skips and unfinished work separately. Model groups distinguish reported, requested, legacy and missing identities. The shared-task view checks saved behavioral definitions and grading evidence, including recorded judge identity where required. It averages attempts within each shared task version, then weights every shared task version equally. Duplicate sample slots are excluded from shared scores. Use the attempt links for evidence or [compare two runs](run-comparison.md) for sample-level changes.


## Startup and refresh

After a successful scan, the server saves the first 30-day and all-history views plus recent exact filter combinations. When available, a saved view appears immediately with its original timestamp and a **Saved snapshot** label. A fresh scan replaces it. Missing or corrupt reports fall back to a normal load. Exports always use the collection service. Free-text queries are excluded from the saved-view cache.

Large Codex and Claude JSONL files can resume after a worker restart from a verified newline boundary. The parser checks the entire old prefix with SHA-256. Replacement, truncation, a modified prefix, a missing final newline or a missing checkpoint requires a full parse. Verification reads bytes even when parsing can skip them. The worker retains up to 32 MiB of serialized state in memory. It also saves up to 128 compressed, authenticated AES-GCM checkpoints within a 64 MiB disk budget. Treat the entire private `data/parser-checkpoints` folder as sensitive. Parser state can contain conversation fragments, and the local key lives in that folder. Anyone with access to both can decrypt the state.

While Telemetry is visible, it checks worker status every five seconds. The worker batches filesystem events and samples recent file and directory metadata every three seconds to catch silent appends. Automatic checks allow ten seconds between a completed scan and another change-triggered refresh. High system load, low free memory or low disk space extends that delay to 30 seconds. Foreground requests can still refresh immediately. A request after three minutes reconciles the inventory even without events. This interval falls to 30 seconds when no watchers are available or a watcher fails. Use **Rescan** to check immediately.

The worker checks the file inventory against a persistent journal. An append or a new unambiguous session can update a single file. Removing a source file, changing archived evidence or encountering an identity conflict rebuilds the affected source. SQLite ledger revisions include the write-ahead log. A separate 64 MiB cache holds up to 128 encrypted projections, aggregate sets and transcript indexes. These share the private checkpoint key. Cache misses can require a full scan. Low disk space pauses new cache writes.

The dedicated telemetry worker exits after two minutes with no requests or open exports. Its next request restarts it from local caches. In-memory append checkpoints expire with the worker. For deployments that need a different tradeoff, set `OPENEVAL_TELEMETRY_IDLE_MS` in milliseconds between 1,000 and 3,600,000. Installations without the TypeScript worker runtime use the bundled reader in the server process.

**Open transcript evidence** jumps directly into a window of up to 120 indexed turns. The reader checks the source revision and Replay generation first. For JSONL sources, **Go to turn** also works beyond Replay coverage. The first jump walks forward from the nearest verified position and saves parser state and byte offsets every 240 turns. Repeat jumps can read a single window. Long jumps offer a continuation after a bounded batch, with smaller batches under resource pressure. A changed file invalidates its old positions. Sparse coverage describes the furthest position reached, which may precede the end of the file. **Read from start** restores sequential reading.

**Diagnostics** shows the last worker sample, scan duration, snapshot reuse and checkpoint counts. Worker heap excludes other processes and native allocations. **Measure storage** compares database sizes with the previous sample in this browser. On supported macOS systems with Python 3, it reports private allocation for measured archive files. Snapshots may retain blocks even after deletion.

Session investigation pauses new index requests in hidden tabs. Use **Pause indexing** to stop advancing while reading, then **Resume indexing** to continue. The separate Collection background indexing job continues when you navigate away.

The main unfiltered reports reuse subtotals across snapshots and worker restarts in 64 stable groups. Stored day, project, model, source and tool totals are reused only when the query, UTC date and group inputs match. Changed groups are recalculated, including maxima and model membership. Ranking and row labels always come from the current selection.

## Local storage and upgrades

**Settings** shows the available space on the data volume alongside the transcript archive, Replay, parsed cache and saved views. The archive may share blocks with original files. Its logical byte count cannot predict recoverable disk space. Preserve original sources and verified archive objects.

Saved views are local display projections, including session labels and identifiers. OpenEval retains up to 16 reports of at most 512 KiB each under `data/telemetry-views`. New reports use lossless gzip compression. Older views remain readable and are upgraded on refresh. Both encoded and decoded sizes are bounded. The reader rejects damaged checksums and falls back to a live scan. Background search indexing and new report writes pause below 2 GiB available. Resume an interrupted index with **Update index**.


The first scan after an upgrade can take longer while the reader refreshes derived summaries. Keep the original sessions available.

## Investigation workflows

- **Telemetry** supports custom UTC dates, group comparisons, project detail and three session densities. Model groups can overlap. Compare the number of measured sessions and shared sessions before interpreting the means. The start-page preference is stored in a browser cookie. The Dashboard navigation item still opens the evaluation overview.
- **Event activity** works from the local Replay index. It reads at most 30,000 events across the latest 100 registered Replay sessions. Use the coverage information before interpreting missing periods. Event counts and recorded tool errors use event timestamps. Recorded cumulative token counters can support deltas within a track. Short-gap activity intervals and their overlap are estimates. Replay coverage can differ dramatically from the number of sessions in Telemetry.
- **Search history** queries indexed excerpts. Try `source:codex has:error`, `project:app after:2026-01-01` or a quoted phrase. Deep search uses a separate literal query over indexed Replay labels and previews. Both modes may miss text. Counts in the evidence pane describe the displayed page. Saved searches and reader notes stay in browser storage in plain text. Keep secrets out of both.
- **Transcript reader** builds byte positions during ordinary JSONL paging. The map and prompt chapters cover loaded turns. Bookmarks check the normalized preview and event metadata at the recorded coordinates. Edits outside the preview can be invisible to this check. Use the original evidence for verification.
- **Create evaluation case** starts an editable local JSON draft from a user excerpt in the current window. Review the prompt, add a name and specify a literal required phrase. Review the redacted output before downloading. The draft is not installed or run automatically. A phrase match alone is a weak oracle for open-ended tasks.
- **Compare** shows paired duration, cost and turn-count regressions and cases with mixed outcomes. Unmatched samples are excluded. Costs must share a measurement basis.
- **Live** shows which models appear in each session. A session can count toward more than one model. Inferred models use the harness default. Data quality reflects recorded metrics, parsing and tool or hook errors.
- Open a Live session and choose **Timeline** to jump to recorded notes and the turns around warnings or errors. The preview keeps up to 240 turns and has a separate size limit. It opens on the latest 24 entries. Use **Earlier** to move back or choose **Notes** to read excerpts. If the session changes, **Refresh timeline** updates the preview. **Full transcript** opens the reader with the same harness and session ID, including for Hermes and OpenCode databases. A missing parent or a gap between events does not prove a failure.
- **Live** also offers optional local alert rules and a subagent explorer.

## Local performance and archive checks

The default production build compiles the telemetry worker after Next.js finishes. Custom build directories use the runtime fallback. Rebuild after source edits. For a running local server on port 3000, run `npm run bench:history -- 3000`. Diagnostics displays the latest 20 of at most 100 local samples. The first request may use an existing worker. A saved HTML response and a verified data refresh measure different work.

The Collection and Telemetry landing views can show a saved report while the next scan runs. A failed scan leaves the saved timestamp and a retry option visible. **Rescan** keeps the number of loaded Collection rows and requests a new snapshot.

For local clients, add `wait=1` to the same quick request to wait for a refresh in progress. Use `refresh=1&wait=1` to request an explicit rescan. Keep the original filters. The response is usable as fresh evidence only after checking `refreshing`, `stale`, `partial` and the route’s error field (`refreshError` for Collection or `failedRefresh` for Telemetry). Pagination by cursor or pinned generation keeps its original snapshot contract.

The benchmark records the initial response time in `collection`, time through the completed scan in `collectionReady`, response count in `collectionRequests` and uncompressed JSON bytes in `collectionJsonBytes`. Timing fields use milliseconds. Run `npm run bench:history -- 3000 --cold` to include fresh-process checks against the existing local indexes.

A new process can still reuse saved search rankings. On macOS, a broad semantic search or an uncached Museum or project history overview can ask the operating system to read ahead. Each reader can request up to 128 MiB from the two ends of each index file once. Search and project overviews share that allowance for the same depth index. This trades extra disk reads for fewer waits and lets the search reader avoid a separate 64 MiB mapping per index. A saved ranking or valid saved overview skips its read-ahead request. SQLite still checks the data in its read transaction, and search works if the hint is unavailable.

The directory index reuses names and entry types only in the telemetry scan, checks directory revisions and expires listings after three minutes. A changed Hermes profile requires a fresh scan of that ledger. Unchanged profile projections can be reused. Interactive evidence resolution still checks the source inventory.

The optional seekable pack CLI works on separate files. Keep originals and use new output paths. It has no automatic migration or deletion step.

```sh
node --import tsx scripts/seekable-pack.ts benchmark INPUT
node --import tsx scripts/seekable-pack.ts pack INPUT NEW_PACK
node --import tsx scripts/seekable-pack.ts verify NEW_PACK INPUT
node --import tsx scripts/seekable-pack.ts extract NEW_PACK NEW_OUTPUT
node --import tsx scripts/seekable-pack.ts extract NEW_PACK NEW_SLICE 1048576 4096
```

The pack uses independent 256 KiB gzip blocks and SHA-256 checksums. Extracting a range checks the index and touched blocks. Run full verification against the source before relying on an export. Packs contain sensitive data and compression does not encrypt them. Logical compression ratios cannot predict physical savings on cloned volumes.

## Transcript mining

Open [Transcript mining](http://127.0.0.1:3000/mining) in the local app. Mining uses its own local measurement database. Replay and excerpt search can have different coverage. Nothing is uploaded. Indexing is explicit so the app can avoid a multi-gigabyte import during startup.

Run these in the project directory with your usual data root. The two numbers are the total changed JSONL budget per pass and the largest individual file, in MiB.

```sh
npm run mine:history -- 5000 1400
npm run mine:hermes
npm run mine:prepare
```

The first command defaults to 512 and 64. Newest files are considered first. Unchanged files reuse their previous measurements. A failed replacement leaves the prior transaction intact. An unfinished JSON line can be retried after the writer completes it. The scan excludes inherited events where the parser marks them. JSONL sessions can persist after a source disappears, so check evidence availability and scan timestamps before interpreting trends. Repeat the scan after refreshing Telemetry. The second command reads visible Hermes sessions through Collection's bounded projection and checks each projection hash. The last command precomputes the five default views. Filtered queries run on demand in a worker.

The index under `data/mining` stores session identifiers, tool names, timestamps, event classes, turn positions, lengths and derived flags. It does not store prompt or output bodies. Treat the index and locally cached reports as private. Evidence links carry the original source, session and revision. File changes can invalidate older links. Rerun the appropriate scan to update them.

- **Tool outcomes** groups flags by patterns in normalized previews. Explicit error statuses and inferred flags are separate. A same-tool follow-up needs a matched call starting after the flagged result with a result within 50 turn positions and the same recorded prompt boundary. Calls with no prompt can still match within that unscoped segment. An argument match compares nonempty previews and can miss differences beyond truncation. The unflagged category includes results without a recognized failure. It cannot establish a successful fix.
- **Workflow patterns** ranks error bursts in ten turn positions, switches to a different next tool under the same prompt, and the 50 positions leading into a compaction marker. Preview bytes do not measure context occupancy. A tool switch is a sequence, not evidence of causation.
- **Tool equivalence** groups allowlisted names by source and operation, retaining original labels. Timing percentiles use nearest ranks among timed results. Overlapping calls, idle periods and approval waits can affect duration.
- **Harness quality** compares timestamp, role, pairing and status coverage with denominators. Event order is source order. Do not use reversed timestamps to infer negative durations.
- **Inspect gaps** links to unmatched results and neighboring events where time moved backwards. Structured result shapes can suggest a likely action without creating a missing call. The inspector in the reader uses loaded turns only.

### Out-of-order tool evidence

A result can appear before its call in a serialized session. Mining checks the entire indexed track for a single result and a single later call with the same nonempty identifier. Conflicting known names, duplicate IDs and overflow leave the relation unresolved. The reverse check is bounded to 100,000 IDs of at most 1,024 characters per track. **Inspect gaps** groups these reverse links by the later tool name. Select a group to open the paged list and compare both positions. **Harness quality** still counts forward pairing separately. Neither a reverse link nor a shape hint supplies a duration or counts as a retry.

The JSONL and Hermes scans update the local SQLite database under the configured data root. Failed JSONL updates roll back per session and retain the last indexed revision. For an active file, retry after writes settle. The first uncached report can take several seconds. Filtered reports execute separately from the server's request thread. The prepared reports share the encrypted local cache, though the derived SQLite measurement index is not encrypted.
