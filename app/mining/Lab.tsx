import { anchors, steps, type lab } from "@/lib/mining/lab";
import { evidenceHref } from "@/lib/mining/report";
const control =
  "min-h-11 min-w-0 max-w-full rounded-md border border-bd bg-bg px-3 hover:bg-bg-elev focus-visible:outline-2";
const link = "text-accent-soft underline underline-offset-4";
const num = (n: number) => n.toLocaleString("en-US");
const presets = [
  ["Tool switch", "failure", "switch", "paired"],
  ["Repeated failure", "failure", "again", "again"],
  ["Retry with matching preview", "failure", "retry", "paired"],
  ["Compaction after error", "failure", "compaction", "none"],
  ["Busy prompts", "user", "none", "none"],
];
export default function Lab({ report: r, legacy=false }: { legacy?:boolean; report: ReturnType<typeof lab> }) {
  const f = r.filters;
  const href = (page: number, source = f.source) =>
    "/mining?" +
    new URLSearchParams({
      view: "lab", ...(legacy?{legacy:"1"}:{}),
      ...Object.fromEntries(
        Object.entries(f).map(([key, value]) => [key, String(value)]),
      ),
      page: String(page),
      source,
    });
  return (
    <>
      <section className="space-y-4">
        <h2 className="text-lg font-semibold">Sequence lab</h2>
        <nav aria-label="Sequence examples" className="flex flex-wrap gap-2">
          {presets.map(([label, first, second, third]) => (
            <a
              key={label}
              className={control + " inline-flex items-center text-xs"}
              href={
                "/mining?" +
                new URLSearchParams({
                  view: "lab", ...(legacy?{legacy:"1"}:{}),
                  source: f.source,
                  first,
                  second,
                  third,
                  minCalls: first === "user" ? "20" : "0",
                })
              }
            >
              {label}
            </a>
          ))}
        </nav>
        <form
          action="/mining"
          key={href(1)}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {legacy && <input type="hidden" name="legacy" value="1"/>}<input type="hidden" name="view" value="lab" />
          {(["first", "second", "third"] as const).map((key, i) => (
            <label key={key} className="grid gap-1 min-w-0">
              {i + 1} · {i ? "Then" : "Start at"}
              <select name={key} className={control} defaultValue={f[key]}>
                {Object.entries(i ? steps : anchors)
                  .filter(([id]) => !i || id !== "user")
                  .map(([id, text]) => (
                    <option key={id} value={id}>
                      {text}
                    </option>
                  ))}
              </select>
            </label>
          ))}
          <label className="grid gap-1 min-w-0">
            Harness
            <select className={control} name="source" defaultValue={f.source}>
              <option value="">All indexed</option>
              {Array.from(new Set([...r.sources, f.source]))
                .filter(Boolean)
                .map((s) => (
                  <option key={s}>{s}</option>
                ))}
            </select>
          </label>
          <label className="grid gap-1 min-w-0">
            Starting tool
            <select className={control} name="tool" defaultValue={f.tool}>
              <option value="">Any</option>
              {Array.from(new Set([...r.tools, f.tool]))
                .filter(Boolean)
                .map((t) => (
                  <option key={t}>{t}</option>
                ))}
            </select>
          </label>
          {(
            [
              ["span", "Maximum turn distance"],
              ["minCalls", "Minimum calls"],
              ["minErrors", "Minimum error flags"],
              ["minCompactions", "Minimum compactions"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="grid gap-1 min-w-0">
              {label}
              <input
                className={control}
                name={key}
                type="number"
                required
                min={key === "span" ? 1 : 0}
                max={key === "span" ? 200 : 10000}
                defaultValue={f[key]}
              />
            </label>
          ))}
          <div className="flex items-center gap-4">
            <button className="min-h-11 rounded-md bg-accent text-white px-4">
              Run query
            </button>
            <a className={link} href={legacy?"/mining?view=lab&legacy=1":"/mining?view=lab"}>
              Reset
            </a>
          </div>
        </form>
        <details className="text-xs leading-6 text-fg-muted">
          <summary className="cursor-pointer text-fg">
            How sequences match
          </summary>
          <p>
            Each start takes the first qualifying later step, then repeats once
            without backtracking. Intervening events are allowed. Distance runs
            from the first to the last turn. Stop here ignores later steps.
            Thresholds cover the whole attributed prompt. Starts can overlap.
          </p>
          <p>
            Switches compare named tools. A repeated failure requires a previous
            error on the same named tool. A retry uses matching argument
            previews. Paired result requires the previous step to be its call.
            Later results require calls starting at or after the previous step.
            Use Any starting tool for prompts and compactions.
          </p>
          <p>
            Matches describe order only. Unflagged results do not establish
            recovery. Compaction markers and pairing coverage vary by harness.
          </p>
        </details>
      </section>
      <section className="space-y-3 border-t border-bd pt-4" id="matches">
        <h2 className="font-semibold">
          {num(r.total)} sequences · {num(r.matchedPrompts)} matching prompts ·{" "}
          {num(r.sessions)} sessions
        </h2>
        <p className="text-fg-muted">
          {num(r.eligible)} of {num(r.prompts)} indexed user prompts meet the
          thresholds. Evidence is ordered by harness, session and prompt.
        </p>
        <div className="flex gap-4 flex-wrap">
          {r.breakdown.map((b) => (
            <a className={link} key={b.source} href={href(1, b.source)}>
              {b.source} · {num(b.matched)} / {num(b.eligible)} prompts
            </a>
          ))}
        </div>
        {!r.rows.length && (
          <p>
            No sequences on this page. Check that consecutive steps can match
            and the starting tool applies.
          </p>
        )}
        {r.rows.map((row) => (
          <article
            key={JSON.stringify([row.source, row.session, row.events[0].turn])}
            className="border-t border-bd-subtle py-3 space-y-2"
          >
            <h3 className="break-words">
              {row.source} ·{" "}
              <a className={link} href={evidenceHref(row, row.prompt)}>
                Prompt #{row.prompt}
              </a>{" "}
              · {num(row.calls)} calls · {num(row.errors)} flags ·{" "}
              {num(row.compactions)} compactions
            </h3>
            <ol className="grid gap-2 md:grid-cols-3">
              {row.events.map((e, i) => (
                <li key={e.turn} className="min-w-0">
                  <a
                    className="block rounded-md bg-bg-subtle p-3 hover:bg-bg-elev [overflow-wrap:anywhere]"
                    href={evidenceHref(row, e.turn)}
                  >
                    <span className={link}>
                      {i + 1} · {e.tool} {e.kind} #{e.turn}
                    </span>
                    <span className="block text-xs text-fg-muted mt-1">
                      {e.family || (e.kind === "result" ? "Unflagged" : "")}{" "}
                      {e.origin}{" "}
                      {i > 0
                        ? " · +" + (e.turn - row.events[0].turn) + " from start"
                        : ""}
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          </article>
        ))}
        <nav className="flex items-center gap-4" aria-label="Sequence pages">
          {r.page > 1 && (
            <a className={link} href={href(r.page - 1) + "#matches"}>
              Previous
            </a>
          )}
          Page {num(r.page)}
          {r.page * r.size < r.total && (
            <a className={link} href={href(r.page + 1) + "#matches"}>
              Next
            </a>
          )}
        </nav>
      </section>
    </>
  );
}
