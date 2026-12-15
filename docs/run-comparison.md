# Compare runs

Open **Evaluate → Compare** or choose **Compare this run** on a run detail page. The latter sets the selected run as B. If you open Compare without selecting either side, B is the latest run. OpenEval suggests the other side from the recent 50 runs by counting shared case IDs and sample indices with pass or fail statuses. The most recent run wins ties. This suggestion can include changed tasks, which undergo stricter checks below.

Use **Swap** to reverse the comparison. All changes are B minus A. The URL preserves the run IDs, search, category, outcome and selected check. Use **Refresh** for a new snapshot while evaluations are running.

## Reading the results

The headline reports the percentage of matched samples that passed on each side. For example, five passes in A and four in B out of seven matched samples give 71.4% → 57.1%, a change of −14.3 percentage points. You could see this result with two regressions and one improvement.

A matched pair needs one record per side with the same case ID and zero-based sample index. Both records must have a pass or fail status. OpenEval checks the saved prompt, setup, runner settings in the case, visual contract, budget, ordered graders and pass threshold. The default threshold is 1. Self-test oracle metadata and descriptive edits do not affect matching.

Each side needs a recorded result for each grader in the expected order. Rubric graders require matching judge source, model and reasoning effort. A pass followed by a failure is a regression. A budget breach can cause a failure even when the graders passed. **Excluded** keeps unmatched, ambiguous, unfinished, skipped, errored, changed and unverifiable samples available for inspection. No matched samples means the pass rate is unavailable.

Sample indices identify attempts within each run. They do not establish a common random seed, identical external fixture contents or the cause of a difference. A case with several matched samples contributes once per matched sample. **Whole-run profile** shows the original summaries and sampling budgets separately.

Cost changes use the subset with measured or inferred cost on both sides. A tilde identifies estimates. Unknown costs stay unavailable. Output rate uses recorded output tokens per runner wall-clock second and requires evidence of token usage. A dash indicates an unavailable or excluded delta.

## Investigate a regression

1. Narrow by case name, ID or category. The headline and outcome counts follow these filters.
2. Choose **Regressions**. Select a newly failing check to see every affected sample. Multiple failures of the same check type count once per sample. A sample can appear under several types.
3. Expand a row for recorded grader outcomes, judge identity when available, budget breaches and cost. Select a status for the exact attempt, including its transcript and grader output when present.
4. **Export JSON** downloads the entire filtered list, including rows beyond the first 50. The export includes local run and case IDs, relative evidence links, statuses, check types and metrics. It omits names, prompts, tool output, grader text and artifact paths. Review IDs before sharing.
5. **Plan rerun** opens New Run with distinct case IDs from the filtered list and B’s harness and model when recorded together. Review current case definitions, missing cases, settings, judge and sample count before launching. Opening the plan starts no provider work.

## Local API

`GET /api/runs/compare?a=<baseline-id>&b=<comparison-id>` reads both runs in one SQLite snapshot and returns a compact projection with private, no-store caching. Explicit links can reference runs outside the picker’s recent history. Missing IDs or equal IDs return HTTP 400. Unknown runs return HTTP 404.

Run the focused checks with `OPENEVAL_DATA_ROOT=.test-data node --import tsx --test tests/run-comparison.test.ts tests/api-routes.test.ts`.
