# Spektis (formerly OpenEval)

[![CI](https://github.com/RasputinKaiser/OpenEval/actions/workflows/ci.yml/badge.svg)](https://github.com/RasputinKaiser/OpenEval/actions/workflows/ci.yml)
[![GitHub release](https://img.shields.io/github/v/release/RasputinKaiser/OpenEval?display_name=tag)](https://github.com/RasputinKaiser/OpenEval/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-7c5cff.svg)](LICENSE)

**Find the chat where you fixed it.** Spektis is a free, open-source, local-first dashboard for AI agent analytics, coding-agent transcripts and repeatable evaluations. Formerly OpenEval, it keeps your existing local data and commands. Pick a spike in usage, trace it to a conversation and read what happened around a tool call. Then run the same task across agents to see which fixes hold up.

[Try Collection](https://rasputinkaiser.github.io/OpenEval/#explore) · [Read a saved note](https://rasputinkaiser.github.io/OpenEval/?week=dec-14&read=notes#explore) · [Watch the 52-second tour](https://rasputinkaiser.github.io/OpenEval/#film) · [Install](#install-and-start) · [Docs](#documentation)

## Install and start

Use **Node 22 and npm 10**. The current stable release retains the OpenEval name. These commands install [v0.3.0](docs/releases/v0.3.0.md). For the latest work on `main`, including saved search excerpts and the simplified reader, omit `--branch v0.3.0`.

```sh
git clone --branch v0.3.0 --depth 1 https://github.com/RasputinKaiser/OpenEval.git
cd OpenEval
npm run open
```

Open **[127.0.0.1:3000](http://127.0.0.1:3000)** once the terminal says it’s ready. The first launch installs dependencies, checks the native SQLite binding and builds the app. Later launches reuse prepared files. Choose another port with `npm run open -- --port 3177`.

Already have OpenEval? Spektis is the same project. [Update an existing checkout](docs/getting-started.md#next-time-and-updates) and keep your local data.

## What did I actually build?

[![Watch Glass, a 52-second OpenEval tour from Collection to a failed route planner test](site/OpenEval-Glass.jpg)](https://rasputinkaiser.github.io/OpenEval/#film)

Why does a trail map still work when the signal drops? Follow the decision through Collection, Telemetry, Project Museum, the transcript reader and Replay. Then [inspect a failed route](https://rasputinkaiser.github.io/OpenEval/#compare) and [try three playable examples](https://rasputinkaiser.github.io/OpenEval/#playground).

[**Watch Glass with chapters**](https://rasputinkaiser.github.io/OpenEval/#film) · [Download the MP4](https://rasputinkaiser.github.io/OpenEval/OpenEval-Glass.mp4) · [Film credits and usage breakdown](docs/collection-investigations.md#reading-the-film)

The opening **6,668 sessions** and **475,325 tool calls** come from one personal snapshot. The 130.28B total includes 127.97B repeated cache reads. The Nightjar project and example evaluations are fictional.

## Choose your starting point

| You remember… | Start here | Follow the evidence |
| --- | --- | --- |
| A week with unusually high usage | **Collection** | Pick the week, filter by source or model and open the sessions behind the chart. |
| A sudden run of tool failures | **Telemetry** | Select tool errors, rank sessions and inspect the events around a failure. |
| A few words from the conversation | **Collection** | Search saved excerpts. When the original is available, follow the match into the reader. Use **Deep search** for related passages. |
| A project you worked on months ago | **Projects** | Browse old prompts, follow a project across agents and check candidate file and commit links. |
| A decision you want to keep | **Reading library** | Save the reference, add a note and return to the passage later. |
| A tricky sequence of edits | **Investigate** | Step through recorded events, paired calls and results without executing tools again. |
| A result you want to reproduce | **Evaluations** | Choose cases, run the same tasks with two setups and inspect grading evidence for each regression. |

<a name="inside-openeval"></a>

## Inside Spektis

These [four screenshots](https://rasputinkaiser.github.io/OpenEval/#screenshots) use the v0.3.0 production build and a fictional archive of 681 sessions. Select an image to open it at full resolution.

[![Collection shows a selected week with 28 sessions across Claude Code, Codex and Hemlock](media/screenshots/Collection.jpg)](media/screenshots/Collection.jpg)

| Telemetry | Transcript reader | Replay |
| --- | --- | --- |
| [![Token activity by day and project](media/screenshots/Telemetry.jpg)](media/screenshots/Telemetry.jpg) | [![The decision to store map tiles offline](media/screenshots/Transcript.jpg)](media/screenshots/Transcript.jpg) | [![Event 13 and its recorded content](media/screenshots/Replay.jpg)](media/screenshots/Replay.jpg) |

[Capture notes and earlier model analytics](media/screenshots/README.md)

## What’s new on main

- Search once in **Collection**. A match opens the reader or the [saved text](docs/collection-investigations.md#when-the-original-file-is-gone) that survived a missing file. Step through matches in the saved text or return to the result you opened, even if its position changed.
- Take the same phrase from an event preview into **Search full text** or **Search notes**. When words appear in separate messages, the reader can show the individual matches.
- Reopen **Collection** or **Telemetry** from a saved view while OpenEval checks for changes. **Rescan** keeps the rows you’ve loaded. [Measure startup and refresh times locally](docs/session-telemetry.md#local-performance-and-archive-checks).
- **Diagnostics → Layout audit** checks the report navigation and Sessions view at four widths. Repeat with enlarged text to find labels and headings that disappear when the layout changes.

### What’s new in v0.3.0

The [stable release](docs/releases/v0.3.0.md) introduced saved Collection and Museum views, deeper local search, direct transcript seeking and project histories. Compare evaluation runs by case and grader, export a filtered comparison or prepare a new run from affected cases. The library includes **40 cases** and five interactive reference demos.

<a name="using-openeval-from-an-agent-or-script"></a>

## Using Spektis from an agent or script

Start the app, then run these commands from the checkout in another terminal.

```sh
npm run --silent history -- help
npm run --silent history -- saved
npm run --silent history -- projects --query OpenEval
npm run --silent history -- search --query "offline map" --literal
```

Each command emits one JSON object using `openeval.history.v1`. The default output omits conversation text. [Follow a returned reference](docs/collection-investigations.md#local-history-for-agents) to inspect a specific turn. Treat IDs, links and excerpts as private.

## Source support and evaluation runners

Spektis reads supported local formats from tools including Claude Code, Codex, Hemlock, Hermes, Pi, Kimi, OpenCode and ZCode. Coverage varies by version. See [source formats](docs/interactive-analytics-transcripts.md#source-coverage) and [replay limits](docs/session-replay.md#source-capabilities-and-limits). A discovered database may only have a summary. Encrypted reasoning remains unavailable unless the source also recorded readable text.

To evaluate an agent, check **Harnesses**, authenticate through its own CLI and choose a small case set in **New Run**. Runner support depends on the [harness descriptor](docs/harness-authoring.md). Installing a reader alone does not enable a runner. Older formats are available through **Include legacy**.

## Privacy and measurement

- History inspection runs locally and requires no model key. Evaluations run tools, and optional provider reviews can send selected evidence to a provider and incur charges.
- Spektis writes history under `data/` in the checkout. Set `OPENEVAL_DATA_ROOT` to use the `data/` directory under another root. Protect it like your original transcripts. Review excerpts, screenshots and exports before sharing.
- A saved summary can outlive the underlying file. Keep your original transcripts and back them up before upgrading. [Archive and verify source files](docs/transcript-archive.md) when you need byte-level preservation on macOS with APFS.
- A missing value means the source could not establish it. API-equivalent cost is an estimate. Cache reads can count the same context many times.

## Documentation

| Guide | What you’ll find |
| --- | --- |
| [Getting started](docs/getting-started.md) | Setup, updates and troubleshooting |
| [Collection and project history](docs/collection-investigations.md) | Rediscovery, indexing, the local CLI and film provenance |
| [Telemetry](docs/session-telemetry.md) | Activity charts, tool timings and search scope |
| [Replay](docs/session-replay.md) | Source windows, live follow and coverage |
| [Compare runs](docs/run-comparison.md) | Regressions, exports and reruns |
| [Write a case](docs/case-authoring.md) · [Graders](docs/graders.md) | Fixtures, scoring and what each check proves |
| [Operating reference](docs/project-reference.md) · [Architecture](docs/architecture.md) | CLI commands, implementation and storage |
| [GitHub Pages](docs/github-pages.md) · [Changelog](CHANGELOG.md) | Public site and release history |

## Contact

For Spektis inquiries, email [rasputinkaiser@artificiallexicon.com](mailto:rasputinkaiser@artificiallexicon.com).

## Contributing

Use the default branch for development. Run `npm run setup -- --no-build`, then `npm run dev`. Run `npm run verify:ci` before submitting a change. Stop the dev server before a production build.

[Turn a report into a regression test](CONTRIBUTING.md#turn-a-report-into-a-regression-test) · [Contribution guide](CONTRIBUTING.md) · [Script reference](docs/project-reference.md#npm-scripts)

[Report a bug](https://github.com/RasputinKaiser/OpenEval/issues/new/choose) · [Discuss an idea](https://github.com/RasputinKaiser/OpenEval/discussions) · [Support the project](https://ko-fi.com/rasputinkaiser)

[Earlier release highlights](docs/release-history.md) · [One damn chat · v0.3.0](https://github.com/RasputinKaiser/OpenEval/releases/download/v0.3.0/OpenEval-One.mp4) · [September preview](docs/media/openeval-preview-2026-09.mp4)

## Build credits

**OpenAI Codex (GPT-6)** worked with [RasputinKaiser](https://github.com/RasputinKaiser) on the Collection and reader consolidation, layout checks, regression tests and the public tour featuring *Glass*.

[RasputinKaiser](https://github.com/RasputinKaiser) directed [v0.3.0](https://github.com/RasputinKaiser/OpenEval/releases/tag/v0.3.0). **OpenAI Codex running GPT-6.3 Astra** led the implementation, testing and release.

Claude Opus 5.5 (High) reviewed the interface, typography and transcript reader. Astra produced *One damn chat*. GPT-6.3 Astra (Medium) and Claude Opus 5.5 (High) reviewed early cuts. GPT-6.3 Astra (Low) reviewed the final cut.

<details>
<summary>Earlier build credits</summary>

- Earlier versions of OpenEval were developed with Noumena Code, Claude Code (including Fable 5 and Sonnet 5) and OpenAI Codex. Fable 5 made substantial contributions to the app.
- For v0.1.6, GLM 5.3 Flash and Qwen 3.8 Flash in Hermes Desktop worked on dashboard charts, outcome evidence, judge v3 and model classification.
- GPT-5.6 Sol (High) led editing and visual review for the [original launch film](https://github.com/RasputinKaiser/OpenEval/releases/download/v0.1.1/openeval-launch-v0.1.1.mp4), with additional passes by GPT-5.6 Luna (xhigh).

</details>

## License

[MIT](LICENSE).
