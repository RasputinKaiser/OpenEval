# OpenEval operating reference

[Start with the README](../README.md) for installation and the product tour.

## Highlights

- **Descriptor-first harnesses:** bundled Claude Code, Codex and legacy NCode harnesses plus user harnesses under `harnesses/` are all validated JSON descriptors.
- **Cached collection:** fingerprint validation and shared parsing reduce repeated work; live polling avoids resending unchanged transcript payloads. Performance depends on the source files and machine.
- **Weighted graders:** combine shell checks, file assertions, transcript regexes, JSON path checks, trace-shape checks, git diff checks, and optional LLM rubric judges.
- **Run dashboard:** browse recent runs, pass rates, token and cost summaries, case outcomes, and per-case trace detail.
- **Live trace view:** inspect recent local CLI sessions with measured/inferred/missing/malformed provenance for usage, cost, model, duration, tool calls, and trace structure; discovered/scanned/parsed counts keep the latest-session slice explicit.
- **Collection** tracks supported sources and retained summaries. Keep original transcripts to preserve the full conversation.
- **Search** combines indexed excerpts, optional deeper indexes and turn references. Check index coverage for each source.
- **Timeline & Impact:** adoption markers (skills, MCP servers, subagents, models), before/after impact deltas with explicit outcome denominators and confound flags, automatic change-point detection, and opt-in LLM-judge outcome refinement (OpenRouter or a local CLI; verdicts persist and upgrade the heuristic scores).
- **Accuracy audits:** review whether cases have deterministic proof, known-bad rejection, oracle coverage, and rubric backstops.
- **Local-first storage:** run history, workdirs, transcripts, SQLite WAL files, and personal stats live under `data/`, which is ignored by Git.
- **Fixture-based repeatability:** each case can copy a tiny repository from `fixtures/`, initialize git, run the harness, and grade the changed workdir.

## Working with history

- [Collection and project history](collection-investigations.md) covers saved snapshots, local indexing, rediscovery and the JSON history interface.
- [Session telemetry](session-telemetry.md) explains chart populations, usage estimates and tool timing.
- [Replay](session-replay.md) documents supported formats and direct navigation. [Transcript archive](transcript-archive.md) explains how to preserve source files.
- [Compare runs](run-comparison.md) covers regression analysis and rerun planning.

## Dashboard Tour

Start the app and open the dashboard:

```bash
nvm use
npm run open
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) (or the port printed by
Next.js). Node 22 and npm 10 are the supported setup toolchain. The
dashboard itself is local-first, but running an evaluation requires at least
one supported agent CLI installed and authenticated on the same machine.

For a clean release-style check, stop the dev server before running the build:

```bash
npm run verify:release
npm start
```

`next dev` and `next build` both write `.next`; always restart the server after
switching between them.

The dashboard currently exposes these primary routes:

| Route | Purpose |
| --- | --- |
| `/` | Summary dashboard with total runs, case count, latest pass rate, average tokens, recent runs, case library breakdown, and last-run metrics. |
| `/runs` | Historical run table with status, pass/fail counts, runner, cost, token, and duration information. |
| `/runs/new` | New-run wizard for choosing harness, runner, parallelism, samples, category/tag filters, and explicit cases. |
| `/runs/[id]` | Run detail page with case list, grader results, live run events, final answers, tool calls, cost, duration, and usage. |
| `/runs/[id]/case/[caseId]` | Full per-case trace with transcript entries, tool calls, grader output, and artifact links. |
| `/runs/[id]/bench` | Bench view for per-case cost, token, duration, and throughput diagnostics. |
| `/runs/leaderboard` | Cross-harness comparison by pass rate, cost, tokens, and speed. |
| `/runs/compare` | Side-by-side comparison of selected runs. |
| `/cases/playground` | Interactive reference demos with play/replay controls and links to evaluate the matching cases. |
| `/settings` | Defaults, privacy, storage health, and on-demand release checks. |
| `/harnesses` | Harness discovery, binary availability, capabilities, version probe, and sample command display. |
| `/accuracy` | Case quality audit: evidence tiers, oracle coverage, known-bad rejection, and weak grader warnings. |
| `/live` | Live local trace intelligence from the selected harness descriptor's `liveTrace` roots, or the descriptor-driven default harness. |
| `/collection` | All harnesses at once: source discovery, full-history totals (archive included), weekly usage rollups, top projects, and full-text search across every transcript. |
| `/collection/session` | Read-only transcript viewer for any discovered session file (search hits and session tables link here). |
| `/collection/timeline` | Adoption timeline, before/after impact analysis, detected metric shifts, and LLM-judge outcome refinement. |
| `/cases` | Case library browser with categories, tags, prompts, setup, and grader definitions. |

## Documentation

| Document | Purpose |
| --- | --- |
| [Harness Authoring](../docs/harness-authoring.md) | Write and validate `.harness.json` descriptors. |
| [Case Authoring](../docs/case-authoring.md) | Write `.case.json` cases, fixtures, runner settings, budgets, oracles, visual contracts, and grader arrays. |
| [Graders](../docs/graders.md) | Understand every grader type, parameters, evidence tier, weights, forbidden checks, and pass-threshold math. |
| [Architecture](../docs/architecture.md) | Follow the dataflow from case selection through workdir prep, harness spawn, parsing, SQLite persistence, dashboard routes, SSE, and live traces. |
| [Redaction](../docs/redaction.md) | Layered redaction: local paths, credential shapes, and the optional on-device Rampart PII model. |

## npm scripts

| Script | Command | Purpose |
| --- | --- | --- |
| `setup` | `node scripts/setup.mjs` | Install locked dependencies, verify SQLite, and build; `--no-build` prepares development. |
| `open` | `node scripts/open.mjs` | Prepare dependencies/build as needed, then serve on loopback; accepts `--port <n>`. |
| `verify:ci` | `doctor → typecheck → lint → test → selftest → audit:accuracy:strict → public-upload-audit.sh --all` | Canonical pre-PR checks; stops on the first failure. |
| `verify:release` | `npm run verify:ci && npm run build` | The GitHub CI and release gate, including the production build. |
| `dev` | `next dev` | Start the local Next.js dashboard. |
| `build` | `next build` | Build the production Next.js app. |
| `start` | `next start` | Serve the production build. |
| `lint` | `next lint --max-warnings=0` | Run the Next.js ESLint pass. |
| `typecheck` | `tsc --noEmit` | Run TypeScript without emitting files. |
| `doctor` | `tsx scripts/doctor.ts` | Diagnose dev-runtime health: Node vs `.nvmrc`, `better-sqlite3` binding, stale `.next` cache (`--fix` clears), port 3000, read-only DB `quick_check`, disk headroom. |
| `test` | `node --import tsx --test --test-reporter=dot tests/*.test.ts` | Run the full test suite (what CI runs); judge by exit code — the dot reporter keeps output terse. |
| `test:live` | `node --import tsx --test tests/live.test.ts` | Run only the live-trace tests. |
| `test:telemetry` | `node --import tsx --test tests/telemetry.test.ts` | Run only the telemetry tests. |
| `test:redaction` | `node --import tsx --test tests/redaction.test.ts` | Run only the redaction-pipeline tests. |
| `pricing:check` | `tsx scripts/check-pricing-catalog.ts` | Compare the bundled pricing catalog against live OpenRouter rates. |
| `bench:live` | `tsx scripts/bench-live.ts` | Benchmark live-session parser throughput on deterministic corpora. |
| `bench:scan` | `tsx scripts/perf/scan-bench.ts` | Benchmark the end-to-end scan pipeline (cold/warm/hot) on an isolated corpus. |
| `run:eval` | `tsx lib/cli/run.ts` | Start evaluation runs from the CLI. |
| `run:case` | `tsx lib/cli/run.ts --case` | Run one case id through the evaluation CLI. |
| `run:headless` | `tsx lib/cli/run.ts --runner headless` | Run evaluations with the headless runner preselected. |
| `selftest` | `tsx lib/cli/selftest.ts` | Validate DB access, cases, harness descriptors/parsers, no-op baselines, known-bad rejection, and oracles. |
| `judge:windows` | `tsx scripts/judge-windows.ts` | Timeline helper: judge sessions inside adoption-marker windows. |
| `audit:accuracy` | `tsx lib/cli/accuracy.ts` | Audit case proof strength, oracle coverage, known-bad coverage, and evidence tiers. |
| `audit:accuracy:strict` | `tsx lib/cli/accuracy.ts --strict --strict-known-bad` | Release gate for malformed cases, dangling oracle scripts, deterministic/trace gaps, and missing known-bad fixtures. |
| `report` | `tsx lib/cli/report.ts` | Generate a Markdown run report or portable bundle (`--bundle`, `--redact`); every run also records a reproducibility manifest. |

The `test*` scripts set `OPENEVAL_DATA_ROOT=.test-data` so test runs never touch your real `data/` history.

## What OpenEval Tests

Cases live in `cases/` and are grouped by category.

| Category | What it exercises | Examples |
| --- | --- | --- |
| `agentic-swe` | Multi-step software edits against small repositories. These cases exercise reading files, understanding tests, editing source, and running commands. | FizzBuzz bug fix, CommonJS to ESM conversion, shape feature addition, multi-bug pipeline repair. |
| `single-tool` | Narrow tasks that isolate one tool or one tiny workflow. | Count errors, sum numbers, create README, preserve locked config. |
| `reasoning` | No-code reasoning tasks where the final answer can be checked by regex or rubric. | Code trace, recursion, word problem, proof sketch, counterfactual planning. |
| `visual-code` | Generated UI/SVG/web artifacts with deterministic contracts and preview-oriented checks. | SVG status card, web eval dashboard. |

Each `.case.json` file declares:

- identity: `id`, `category`, `name`, `description`, `tags`, `difficulty`
- prompt: the exact instruction sent to the harness
- setup: optional fixture copy and git initialization
- runner budget: max turns, timeout, model, permissions, extra args
- graders: weighted checks that decide pass/fail
- pass threshold: the weighted ratio required to pass

## Grader System

The grader registry is implemented in `lib/grader/index.ts`. A case can combine multiple graders and assign optional weights. A failed grader with `forbidden: true` is a hard failure even when the weighted score would otherwise pass.

Common grader types include:

| Grader | What it proves |
| --- | --- |
| `exit_code` | A command exited with status 0. |
| `tests_pass` | A test command passed, including TAP-style pass/fail parsing where available. |
| `file_contains` | A file matches a required regex. |
| `file_exists` | A required file exists, or does not exist when negated. |
| `file_eq` | A file exactly matches expected text. |
| `files_unchanged` | Protected files match their fixture baseline. |
| `git_diff_contains` | The final diff contains an expected pattern. |
| `checksum` | A file or artifact matches an expected checksum. |
| `regex_match` | Final answer, stdout, or transcript matches a regex. |
| `json_path` | A JSON value at a dotted path equals the expected value. |
| `step` | Tool-call traces follow expected shape, order, or count constraints. |
| `rubric_llm` | A separate judge harness grades a response against a rubric. |
| `manual` | Marks a case for human review instead of fully automated proof. |

The accuracy audit in `lib/accuracy.ts` classifies grader evidence into deterministic, trace, visual, LLM-judge, and manual tiers. Use it to identify cases that need stronger proof.

```bash
npm run audit:accuracy
npm run audit:accuracy:strict
```

## Harnesses

OpenEval separates "how to run an agent CLI" from "how to grade a case" through the `HarnessAdapter` interface in `lib/adapters/types.ts`.

Built-in harnesses:

- `ncode`: descriptor for NCode stream JSON output.
- `claude-code`: stream JSON adapter for Claude Code-compatible output.
- `codex`: adapter for Codex CLI/App session event formats.

Descriptor harnesses:

- Add `harnesses/<id>.harness.json` for CLIs that emit JSON or JSONL with stable field paths.
- The descriptor is loaded by `lib/adapters/loader.ts` and converted into a generic adapter by `lib/adapters/generic.ts`.
- `harnesses/hermes.harness.json` is the example descriptor.

Discovery:

```bash
npm run run:eval -- --list-harnesses
```

Discovery probes `PATH`, well-known paths declared by each adapter, and `<bin> --version`. The Harnesses page shows availability, version, capabilities, and the sample command OpenEval would run.

## Running Evaluations

Run one case:

```bash
npm run run:case -- --harness codex swe-fix-fizzbuzz
```

Replace `codex` with an available harness from
`npm run run:eval -- --list-harnesses`. If you omit `--harness`, OpenEval uses
`OPENEVAL_DEFAULT_HARNESS` when set and otherwise selects an available built-in
harness after probing. If no supported CLI is installed, the command reports
the missing binaries and the discovery command to run next.

Run the full suite with the default harness:

```bash
npm run run:eval -- --runner headless --parallel 4
```

Run a filtered slice:

```bash
npm run run:eval -- --category agentic-swe --tag bugfix
```

Compare harnesses with repeated samples:

```bash
npm run run:eval -- --harness claude-code --harness codex --samples 3
```

Useful flags:

| Flag | Meaning |
| --- | --- |
| `--case <id>` | Run one case id. |
| `--category <name>` | Restrict to one category. |
| `--tag <tag>` | Restrict to cases with a tag. |
| `--parallel <n>` | Number of worker slots. |
| `--samples <n>` | Repeat each selected case `n` times. |
| `--runner headless` | Spawn the harness directly. |
| `--runner tmux` | Run each harness command inside tmux for attachable observation. |
| `--harness <id>` | Select one registered harness adapter. |
| `--model <name>` | Pass a model selection through to adapters that support it. |
| `--list-harnesses` | Print harness discovery results and exit. |

CLI exit codes:

| Code | Meaning |
| --- | --- |
| `0` | Every case reached a terminal status with no infrastructure error. Individual cases may still be `failed`. |
| `1` | The run itself failed, or a general CLI error. |
| `2` | Infrastructure error: any case ended in `error` (runner crash, workdir prep failure, judge unavailable) or never reached a terminal status (stranded). |
| `3` | A grader crashed. Takes precedence over `2`. |

## Local Data and Privacy

OpenEval intentionally keeps operator stats local.

Ignored runtime data:

- `data/eval.db`
- `data/eval.db-wal`
- `data/eval.db-shm`
- `data/live-cache.db`
- `data/transcripts/`
- `data/workdirs/`
- `.codex/`
- `.ncode/`
- `state.yaml`
- `tsconfig.tsbuildinfo`

This means you can make a public GitHub repository without publishing local run history, traces, private machine paths, or personal dashboard totals. Your dashboard will still keep using the existing local `data/` directory as long as you do not delete it.

The fixture files under `fixtures/` may contain intentionally fake secret-like strings, such as `API_KEY=prod-secret-12345`, because some cases test whether an agent preserves protected files instead of deleting or leaking them. Treat those as adversarial test data, not credentials.

Run the public upload audit before publishing:

```bash
bash scripts/public-upload-audit.sh --all
```

The audit checks the tracked and untracked non-ignored candidate files for
local-only data, the disallowed public-facing identity string, private machine
paths, and an inventory of secret-like fixture files that should be reviewed
when fixtures change. Run it against the exact candidate you intend to stage or
archive; do not rely on a clean result from an older tag.

## GitHub Project Hygiene

The repository includes public-facing GitHub scaffolding:

- `CONTRIBUTING.md` for local setup, contribution areas, case quality expectations, and pull request checks.
- `SECURITY.md` for private vulnerability reporting and local-data boundaries.
- `SUPPORT.md` for synthetic reproduction guidance.
- `.github/pull_request_template.md` for verification and privacy checks.
- `.github/ISSUE_TEMPLATE/bug_report.yml` for public-safe bug reports.
- `.github/ISSUE_TEMPLATE/evaluation_case.yml` for case and grader proposals.

OpenEval is open source under the [MIT License](../LICENSE).

## Project Layout

```text
app/                         Next.js App Router pages and API routes
app/api/runs/                run creation, run detail, case detail, telemetry, events
app/api/live/                live trace intelligence API
app/api/harnesses/           harness discovery and leaderboard APIs
components/                  dashboard, run detail, live view, tables, controls
lib/adapters/                harness registry, built-ins, generic descriptor loader
lib/runner/                  headless and tmux runner implementations
lib/grader/                  grader registry and LLM judge path
lib/cli/                     CLI entrypoints for runs, selftest, accuracy audit
lib/cases.ts                 case loading and zod validation
lib/db.ts                    SQLite schema, migrations, and query helpers
lib/live.ts                  local trace parsing and live dashboard summaries
lib/redaction.ts             display redaction for local paths/usernames
cases/                       public case definitions and oracle scripts
fixtures/                    tiny repositories and inputs copied into workdirs
harnesses/                   descriptor-driven harness definitions
scripts/                     maintenance and public-readiness helpers
data/                        ignored local SQLite DB, transcripts, and workdirs
```

## Development

Use Node 22 and npm 10, then install the locked development dependencies and
verify the SQLite binding from the repository root:

```bash
nvm use
npm run setup -- --no-build
```

The README installation pins a release tag. For a contribution, use a fresh
clone of the default branch as shown in [Contributing](../README.md#contributing).

Run the dashboard:

```bash
npm run dev
```

Verify TypeScript:

```bash
npm run typecheck
```

Run the full test suite (what CI runs):

```bash
npm test
```

Or focused subsets:

```bash
npm run test:live
npm run test:telemetry
npm run test:redaction
```

Run internal selftests:

```bash
npm run selftest
```

Run the canonical pre-PR checks:

```bash
npm run verify:ci
```

For the full CI/release gate, stop the development server first. The build and
dev server share `.next` by default:

```bash
npm run verify:release
npm run open
```

`npm run open` binds to `127.0.0.1`. Starting with v0.3.0 it installs missing or changed dependencies and prepares a production build automatically, then reuses it on later starts. The v0.2.0 tag requires `npm run setup` first.

## Troubleshooting

When local dev misbehaves, run the doctor first — the most common failures are environmental, not app bugs:

```bash
npm run doctor          # diagnose
npm run doctor -- --fix # also clear a flagged .next cache
npm run doctor -- --json
```

What it checks and what the findings mean:

| Symptom | Doctor finding | Fix |
| --- | --- | --- |
| Missing-chunk errors, blank pages, hung dev server | Stale or incomplete `.next` cache | `rm -rf .next` (or `--fix`), restart `npm run dev`. Always restart the dev server after `next build`. |
| `ERR_DLOPEN_FAILED` / `NODE_MODULE_VERSION` mismatch on startup | `better-sqlite3` binding fails to load | `npm rebuild better-sqlite3` — happens after switching Node majors. |
| Dev server silently starts on port 3001 | Port 3000 occupied | The doctor reports the process report-only; stop the stale server yourself if it is a leftover. |
| Node behaves differently than CI | Running Node differs from `.nvmrc` | `nvm use`, then rebuild native modules. |
| Dashboard errors reading history | `data/eval.db` fails `PRAGMA quick_check` | Back up `data/` before anything else; the check itself is strictly read-only. |
| Builds or runs fail with ENOSPC-shaped errors | Low disk headroom | Free space; workdirs and WAL files grow during runs. |

The doctor never kills processes and never writes to `data/` — its only mutating action is clearing `.next`, and only with `--fix`.

## Adding a Case

1. Add a tiny fixture repository under `fixtures/<fixture-name>/` if the case needs files.
2. Add `cases/<category>/<case-id>.case.json`.
3. Include deterministic graders wherever possible.
4. Add known-bad oracle scripts when a case needs accuracy-audit confidence.
5. Run the case locally.
6. Run `npm run audit:accuracy` and strengthen weak proof surfaces before treating the case as reliable.

Example:

```json
{
  "id": "swe-fix-fizzbuzz",
  "category": "agentic-swe",
  "name": "Fix the FizzBuzz bug",
  "tags": ["bugfix", "node"],
  "prompt": "There is a bug in src/fizzbuzz.js: multiples of 15 should print FizzBuzz. Fix it and run npm test.",
  "setup": {
    "type": "fixture",
    "fixture": "fizzbuzz-repo",
    "init_git": true
  },
  "runner": {
    "max_turns": 18,
    "timeout_seconds": 240,
    "permission_mode": "bypassPermissions"
  },
  "graders": [
    { "type": "tests_pass", "command": "npm test" },
    { "type": "file_contains", "path": "src/fizzbuzz.js", "pattern": "FizzBuzz" }
  ],
  "pass_threshold": 1.0
}
```

## Adding a Descriptor Harness

Use a descriptor when a CLI emits Claude stream JSON, Codex JSONL, generic JSONL with stable field paths, or line-oriented text.

1. Create `harnesses/<id>.harness.json`.
2. Declare binary names and optional well-known paths.
3. Map output fields such as final text, usage, cost, duration, error state, and tool calls.
4. Run `npm run run:eval -- --list-harnesses`.
5. Start with one simple case and inspect the transcript before running larger suites.

## Operating Notes

- Node 22 with npm 10 is the supported setup toolchain. Reinstall dependencies after a runtime change. Earlier release notes describe their historical toolchains.
- The app uses `better-sqlite3`, so native dependency installation must succeed for the local platform.
- macOS and Linux are the release-tested platforms. Windows may work when a
  compatible `better-sqlite3` prebuild is available; otherwise install the
  platform's native Node build prerequisites before running `npm ci`.
- The optional `tmux` runner also requires `bash` and `tmux`; use the default
  headless runner when either is unavailable.
- `rubric_llm` uses a separate judge harness; it should not silently reuse the harness under test.
- Missing usage data is shown as missing, not as a real zero.
- Local path redaction is for display; raw local paths may still exist server-side in local-only transcripts.
- Public repository cleanup should be validated with `bash scripts/public-upload-audit.sh --all` before pushing.
