# Contributing to OpenEval

OpenEval helps people inspect local agent history and compare evaluation runs. A useful report tells us what someone tried to do, where it broke and how to tell whether the fix worked.

## Development Setup

```bash
nvm use
npm run setup -- --no-build
npm run dev
```

Open http://localhost:3000 (or the port printed by Next.js) to use the dashboard.
If `better-sqlite3` fails to load after changing Node versions, run
`npm rebuild better-sqlite3` after switching back to Node 22.

Before sending a change, run the canonical CI checks:

```bash
npm run verify:ci
```

`npm test` runs the full suite (`tests/*.test.ts`), not just the live-trace subset — a change that only passes `test:live` can still be CI-red.

For changes touching cases or graders, `verify:ci` already includes the strict
accuracy gate. To run the broader non-strict audit while iterating:

```bash
npm run selftest
npm run audit:accuracy
```

Before a release, stop the dev server and run the production gate from a clean
candidate checkout:

```bash
npm ci
npm run verify:release
npm start
```

Do not run `npm run build` while `npm run dev` is active; both commands write
`.next`, and the dev server must be restarted after a production build.

`npm run selftest` grades a no-op baseline for every case, executes each `oracle.known_bad` script, and fails if the graders pass a known-bad answer.

## Turn a report into a regression test

Start with one user goal. Mark invented reports **synthetic** and keep them separate from feedback received from people. A reproducible failure is stronger evidence than several variations of the same complaint.

| Synthetic report | Smallest useful fixture | Observable result |
| --- | --- | --- |
| “I found my chat, but the log is gone.” | One indexed conversation with no source file | Read both saved sides. Replacing the document invalidates the old reference. |
| “I jumped to another turn and lost my search.” | A source, a session and a query containing `C++ & UI` | Return to the exact query. A different session must not inherit that route. |
| “The heading disappears when I enlarge the text.” | A report with a two-line navigation bar | The heading clears the bar after a direct link and a tab switch. |

Run the [Collection journeys](tests/collection-journeys.test.ts) with `node --import tsx --test tests/collection-journeys.test.ts`. Use disposable fixtures or an in-memory database. [The test directory helper](tests/temp-directory.ts) also removes files after an assertion fails.

For browser reports, reproduce the steps on a fictional archive. Run **Diagnostics → Layout audit** at normal and doubled text sizes. Use **Preview** on a flagged sample to open it at the measured width and text size. The preview is a fresh rendering, so a changed page can differ from the report. Group affected pages by shared cause and keep the smallest test that would catch a recurrence. A synthetic journey goes into product tests and does not increase the evaluation case count.

Include a harness with a long version string and at least one flagged tool result. Empty views skip the controls most likely to overflow. At doubled text size, check the following cases.

- On **Live** at 820 px and 360 px, open the harness picker. Filter, move to a result with the arrow keys and dismiss it with Escape. The options must remain reachable and focus should return to the picker. With redaction on, check the binary path and tooltip.
- At 360 px, check all six navigation labels, open **More** and confirm you can reach the last item on the page above the bar.
- On **Transcript mining** at 360 px, check that each error family shows its count and a visible bar. Follow one family link and confirm the selection survives navigation.

## Contribution Areas

Good first areas:

- Add or strengthen deterministic graders.
- Add small, focused evaluation cases under `cases/`.
- Improve descriptor harness support under `harnesses/`.
- Improve live trace provenance without treating missing values as zero.
- Improve dashboard clarity for runs, cases, harnesses, and accuracy audits.
- Add known-bad oracle coverage for existing cases.

Larger areas:

- New custom harness adapters in `lib/adapters/`.
- New grader types in `lib/grader/index.ts`.
- More robust trace intelligence in `lib/live.ts`.
- Better public-readiness and privacy checks in `scripts/public-upload-audit.sh`.

## Case Quality Expectations

Cases should be tiny, reproducible, and clear. Prefer a deterministic proof surface over an LLM-only judgment whenever possible.

For a new case:

1. Add a fixture under `fixtures/<name>/` only when the case needs files.
2. Add a `.case.json` file under the appropriate `cases/<category>/` folder.
3. Include at least one deterministic grader when possible.
4. Add a known-bad oracle script when it meaningfully improves confidence. `npm run selftest` executes every `known_bad` script and fails if the graders accept its output.
5. Run the case locally and inspect the transcript.
6. Run `npm run selftest` and `npm run audit:accuracy`.

Avoid committing generated run output, local transcripts, workdirs, SQLite files, `.codex/`, `.ncode/`, or `state.yaml`.

## Privacy and Local Data

OpenEval intentionally stores run history and local stats under `data/`, which is ignored by Git. Do not include real local transcripts, private paths, secrets, API keys, personal account data, or model-provider tokens in issues, pull requests, screenshots, or fixtures.

Some fixtures intentionally contain fake secret-like strings so the suite can test whether an agent preserves protected files. Keep those strings fake and documented in the case description.

Run this before publishing or opening a pull request:

```bash
bash scripts/public-upload-audit.sh
```

## Pull Request Checklist

- The change is scoped to one topic.
- Local-only generated files are not included.
- New cases include enough proof to be useful.
- Missing telemetry remains marked as missing, not zero.
- Public docs use `RasputinKaiser` for GitHub-facing identity when an owner name is needed.
- Verification commands and their results are listed in the pull request.
