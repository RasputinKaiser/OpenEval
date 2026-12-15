# OpenEval

[![CI](https://github.com/RasputinKaiser/OpenEval/actions/workflows/ci.yml/badge.svg)](https://github.com/RasputinKaiser/OpenEval/actions/workflows/ci.yml)
[![GitHub release](https://img.shields.io/github/v/release/RasputinKaiser/OpenEval?display_name=tag)](https://github.com/RasputinKaiser/OpenEval/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-7c5cff.svg)](LICENSE)

**Find the chat where you fixed it.** OpenEval brings your local coding-agent history, usage data and evaluations into one dashboard. Search across agents, open the exact turn, follow the tool calls and see what changed in the project.

[Try Collection and the reader](https://rasputinkaiser.github.io/OpenEval/#explore) · [Install](#install-and-start) · [Watch the film](https://rasputinkaiser.github.io/OpenEval/#film) · [Try the demos](https://rasputinkaiser.github.io/OpenEval/#playground) · [What’s new in v0.3.0](docs/releases/v0.3.0.md) · [Documentation](#documentation) · [Build credits](#build-credits)

## Install and start

Use **Node 22 and npm 10**. This installs the tagged release.

```sh
git clone --branch v0.3.0 --depth 1 https://github.com/RasputinKaiser/OpenEval.git
cd OpenEval
npm run open
```

Open **[127.0.0.1:3000](http://127.0.0.1:3000)** once the terminal says it’s ready. The first launch installs dependencies, checks the native SQLite binding and builds the app. Later launches reuse prepared files. Choose another port with `npm run open -- --port 3177`.

Already have OpenEval? [Update an existing checkout](docs/getting-started.md#next-time-and-updates) without losing your data. If you want the latest development changes, omit `--branch v0.3.0` when cloning.

## One damn chat

<a href="https://rasputinkaiser.github.io/OpenEval/#film"><img align="right" width="194" src="site/OpenEval-One.jpg" alt="Watch One damn chat, the 42-second OpenEval film"></a>

You remember a field test that failed when the network dropped. The project moved between agents. Which chat explains the decision to make the map work offline?

[**Watch the 42-second film**](https://rasputinkaiser.github.io/OpenEval/#film) or [download the MP4](https://github.com/RasputinKaiser/OpenEval/releases/download/v0.3.0/OpenEval-One.mp4). Follow the search from Collection through Project Museum, recorded notes and replay.

The **6,668 sessions** and **475,325 tool calls** are from one personal snapshot. The film’s 130.28B total counts input, output and repeated cache reads. Nightjar and its conversations are staged. [See the breakdown and film credits](docs/collection-investigations.md#reading-the-film).

<br clear="right">

## Choose your starting point

| You remember… | Start here | Follow the evidence |
| --- | --- | --- |
| A week with unusually high usage | **Collection** | Pick the week, filter by source or model and open the sessions behind the chart. |
| A sudden run of tool failures | **Telemetry** | Select tool errors, rank sessions and inspect the events around a failure. |
| A few words from the conversation | **Search** | Search indexed passages. Open the matching turn and read its surrounding messages. |
| A project you worked on months ago | **Projects** | Browse old prompts, follow a project across agents and check candidate file and commit links. |
| A decision you want to keep | **Reading library** | Save the reference, add a note and return to the passage later. |
| A tricky sequence of edits | **Investigate** | Step through recorded events, paired calls and results without executing tools again. |
| A result you want to reproduce | **Evaluations** | Choose cases, run the same tasks with two setups and inspect grading evidence for each regression. |

## Inside OpenEval

[**Try Collection and the reader in your browser**](https://rasputinkaiser.github.io/OpenEval/#explore) · [Browse all four screenshots](https://rasputinkaiser.github.io/OpenEval/#screenshots)

These captures use the v0.3.0 production build and a fictional archive of 681 sessions. Select an image to open it at full resolution.

[![Collection shows a selected week with 28 sessions across Claude Code, Codex and Hemlock](media/screenshots/Collection.jpg)](media/screenshots/Collection.jpg)

**Collection** links each week to the sessions behind it. Follow a project into Telemetry, open the original turn, then replay the decision in context.

| Telemetry | Transcript reader | Replay |
| --- | --- | --- |
| [![Token activity by day and project](media/screenshots/Telemetry.jpg)](media/screenshots/Telemetry.jpg) | [![The decision to store map tiles offline](media/screenshots/Transcript.jpg)](media/screenshots/Transcript.jpg) | [![Event 13 and its recorded content](media/screenshots/Replay.jpg)](media/screenshots/Replay.jpg) |

[Capture notes and earlier model analytics](media/screenshots/README.md)

## What’s new in v0.3.0

- Collection and Museum reuse saved views across restarts. Background workers reconcile changes and can resume eligible JSONL files at verified record boundaries.
- The reader can seek directly to a turn, follow an append, expand a long record and surface recorded notes. Project histories connect related prompts, local source and Git evidence.
- Search can use deeper local indexes and optional macOS language models. Ordinary word matching remains available without the native models.
- Compare runs by case and grader, export a filtered comparison, or prepare a new run from the affected cases. The library includes **40 cases** and five interactive reference demos.

Read the [release notes](docs/releases/v0.3.0.md) for upgrade instructions and limits. The [public website](https://rasputinkaiser.github.io/OpenEval/) has an interactive Collection tour and [three playable reference demos](https://rasputinkaiser.github.io/OpenEval/#playground). It has no access to your local sessions.

## Using OpenEval from an agent or script

Start the app, then run these commands from the checkout in another terminal.

```sh
npm run --silent history -- help
npm run --silent history -- saved
npm run --silent history -- projects --query OpenEval
npm run --silent history -- search --query "offline map" --literal
```

Each command emits one JSON object using `openeval.history.v1`. The default output omits conversation text. [Follow a returned reference](docs/collection-investigations.md#local-history-for-agents) to inspect a specific turn. Treat IDs, links and excerpts as private.

## Source support and evaluation runners

OpenEval reads supported local formats from tools including Claude Code, Codex, Hemlock, Hermes, Pi, Kimi, OpenCode and ZCode. Coverage varies by version. See [source formats](docs/interactive-analytics-transcripts.md#source-coverage) and [replay limits](docs/session-replay.md#source-capabilities-and-limits). A discovered database may only have a summary. Encrypted reasoning remains unavailable unless the source also recorded readable text.

To evaluate an agent, check **Harnesses**, authenticate through its own CLI and choose a small case set in **New Run**. Runner support depends on the [harness descriptor](docs/harness-authoring.md). Installing a reader alone does not enable a runner. NCode remains available for legacy history.

## Privacy and measurement

- History inspection runs locally and requires no model key. Evaluations run tools, and optional provider reviews can send selected evidence to a provider and incur charges.
- The default data root is `data/`. Set `OPENEVAL_DATA_ROOT` consistently to use a different location. Protect it like your original transcripts. Review excerpts, screenshots and exports before sharing.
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

For OpenEval inquiries, email [rasputinkaiser@artificiallexicon.com](mailto:rasputinkaiser@artificiallexicon.com).

## Contributing

For development, clone the default branch and install without the production build.

```bash
git clone https://github.com/RasputinKaiser/OpenEval.git
cd OpenEval
nvm use                    # Node 22; use npm 10
npm run setup -- --no-build
npm run dev
```

Before submitting a change, run `npm run verify:ci`. It checks runtime health,
types, lint, the full test suite, selftests, strict accuracy, and the public
upload audit. Focused tests are useful while iterating, but do not replace this
gate.

GitHub CI runs `npm ci` followed by `npm run verify:release`, which also builds
the production dashboard. Stop the development server before that build because both modes share `.next` by default. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the contribution workflow and
[the script reference](docs/project-reference.md#npm-scripts) for focused checks.

[Report a bug](https://github.com/RasputinKaiser/OpenEval/issues/new/choose) · [Discuss an idea](https://github.com/RasputinKaiser/OpenEval/discussions) · [Support the project](https://ko-fi.com/rasputinkaiser)

[Earlier release highlights](docs/release-history.md) · [Previous film](docs/media/openeval-preview-2026-09.mp4)

## Build credits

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
