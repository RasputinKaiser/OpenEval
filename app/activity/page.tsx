import Patterns from "./Patterns";
import { indexedActivity } from "@/lib/activity";
import { resolutions, type Resolution } from "@/lib/activity/report";

export const dynamic = "force-dynamic";

const number = (n: number | null) =>
  n == null ? "—" : n.toLocaleString("en-US");
const time = (at: number, length = 16) =>
  new Date(at).toISOString().replace("T", " ").slice(0, length);
const link = "text-accent-soft hover:underline";
const button = "rounded-md border border-bd bg-bg-elev px-3 py-2 text-sm";
export default async function Activity({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const unit: Resolution =
    params.unit === "minute" || params.unit === "day" ? params.unit : "hour";
  const source = typeof params.source === "string" ? params.source : "";
  const {
    report: r,
    choices,
    tracks,
    partial,
    limited,
  } = indexedActivity(unit, source);
  const size = 40;
  const page = Math.min(
    Math.max(0, Math.floor(Number(params.page)) || 0),
    Math.max(0, Math.ceil(r.bins.length / size) - 1),
  );
  const href = (p: number) =>
    "/activity?" + new URLSearchParams({ unit, source, page: String(p) });
  const peak = Math.max(1, ...r.bins.map((b) => b.events));
  const metrics = [
    [
      "Timed events",
      number(r.timed),
      number(tracks) + " sessions · " + number(partial) + " partial",
    ],
    [
      "Active time",
      r.intervals ? (r.activeMs / 3600000).toFixed(2) + " h" : "—",
      number(r.intervals) + " merged intervals",
    ],
    [
      "Tool errors",
      number(r.recorded) + " recorded",
      number(r.inferred) + " other flags · " + number(r.results) + " results",
    ],
    [
      "Token change",
      number(r.tokens),
      number(r.deltas) + " deltas / " + number(r.readings) + " usage events",
    ],
  ];
  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 text-sm sm:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Activity</h1>
          <p className="mt-1 text-fg-muted">
            Recorded events from the local Replay index · UTC
          </p>
        </div>
        <form className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-xs">
            Source
            <select className={button} name="source" defaultValue={source}>
              <option value="">All indexed sources</option>
              {choices.map((id) => (
                <option key={id}>{id}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs">
            Group by
            <select className={button} name="unit" defaultValue={unit}>
              {Object.keys(resolutions).map((key) => (
                <option key={key}>{key}</option>
              ))}
            </select>
          </label>
          <button className="rounded-md bg-accent px-4 py-2 font-medium text-white">
            Apply
          </button>
        </form>
      </header>
      <section className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-px overflow-hidden rounded-xl border border-bd bg-bd [overflow-wrap:anywhere]">
        {metrics.map(([label, value, note]) => (
          <div key={label} className="min-w-0 bg-bg-subtle p-4">
            <div className="text-fg-muted">{label}</div>
            <strong className="my-1 block text-xl tabular-nums">{value}</strong>
            <div className="text-xs text-fg-muted">{note}</div>
          </div>
        ))}
      </section>
      <div className="space-y-2 text-xs leading-5 text-fg-muted">
        <p>
          {limited && <strong className="text-warn">Limited sample. </strong>}
          {number(r.scanned)} indexed events reviewed · {number(r.inherited)}{" "}
          inherited excluded · {number(r.scanned - r.inherited - r.timed)}{" "}
          without recorded time. Up to 30,000 events from the 100 most recently
          indexed sessions across registered sources. Changed generations
          excluded. Open a session in{" "}
          <a className={link} href="/collection">
            Collection → Replay
          </a>{" "}
          to add or refresh evidence.
        </p>
        <details>
          <summary className="cursor-pointer text-fg">
            How activity and usage are measured
          </summary>
          <p>
            Active time joins consecutive events up to five minutes apart within
            each session and counts overlapping time once. It estimates
            activity, including metadata. Isolated events contribute no
            duration.
          </p>
          <p>
            Tool errors use the result timestamp. Other flags include inferred
            errors and unknown status origins. Counts of calls and results can
            differ.
          </p>
          <p>
            Token changes use consecutive cumulative Codex readings in source
            order, assigned to the later event. First readings and counter
            resets establish baselines. A dash means no measurable delta. Model
            labels require readable turn context.
          </p>
        </details>
        {[...r.models].map(([model, m]) => (
          <a key={model} className={link + " mr-4 inline-block"} href={m.href}>
            {model} · {number(m.tokens)} tokens ↗
          </a>
        ))}
      </div>
      {r.timed > 0 && <Patterns r={r} />}
      {!r.bins.length ? (
        <p className="rounded-lg border border-bd p-6">
          No timed events in this selection.{" "}
          <a href="/collection" className={link}>
            Choose a session to replay ↗
          </a>
        </p>
      ) : (
        <section>
          <div className="mb-3 flex flex-wrap justify-between gap-2">
            <h2 className="font-semibold">Event volume by {unit}</h2>
            <span className="text-xs text-fg-muted">
              Only populated periods · newest first · select a count for
              evidence
            </span>
          </div>
          <div className="overflow-x-auto rounded-lg border border-bd">
            <table className="w-full whitespace-nowrap text-right text-xs tabular-nums">
              <thead className="bg-bg-subtle text-fg-muted">
                <tr>
                  {[
                    "Start (UTC)",
                    "Events",
                    "Sessions",
                    "Calls",
                    "Results",
                    "Recorded errors",
                    "Other flags",
                    "Δ tokens",
                  ].map((h) => (
                    <th
                      className="px-3 py-3 font-medium first:text-left"
                      key={h}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.bins.slice(page * size, (page + 1) * size).map((b) => (
                  <tr
                    className="border-t border-bd hover:bg-bg-subtle"
                    key={b.at}
                  >
                    <td className="p-3 text-left font-mono">
                      {time(b.at, unit === "day" ? 10 : 16)}
                    </td>
                    <td className="min-w-32 p-3">
                      <a
                        href={b.first}
                        className={
                          link + " flex items-center justify-between gap-2"
                        }
                      >
                        <span className="h-2 flex-1 rounded bg-bg-elev">
                          <span
                            className="block h-full min-w-px rounded bg-accent"
                            style={{ width: (100 * b.events) / peak + "%" }}
                          />
                        </span>
                        {number(b.events)}
                      </a>
                    </td>
                    <td className="p-3">{b.sessions.size}</td>
                    <td className="p-3">{number(b.calls)}</td>
                    <td className="p-3">{number(b.results)}</td>
                    {[true, false].map((direct) => {
                      const errors = b.errors.filter(
                        (e) => e.recorded === direct,
                      );
                      return (
                        <td key={String(direct)} className="p-3 align-top">
                          {errors.length ? (
                            <details>
                              <summary
                                className={
                                  direct
                                    ? "cursor-pointer text-err"
                                    : "cursor-pointer text-warn"
                                }
                              >
                                {number(errors.length)}
                              </summary>
                              <div className="max-h-48 overflow-auto">
                                {errors.map((e) => (
                                  <a
                                    className={link + " block py-1 whitespace-normal [overflow-wrap:anywhere]"}
                                    key={e.href}
                                    href={e.href}
                                  >
                                    {time(e.at, 19).slice(11)} {e.name} ↗
                                  </a>
                                ))}
                              </div>
                            </details>
                          ) : (
                            0
                          )}
                        </td>
                      );
                    })}
                    <td className="p-3">
                      {b.usage ? (
                        <a className={link} href={b.usage}>
                          {number(b.tokens)}
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <nav
            className="mt-3 flex justify-end gap-4"
            aria-label="Activity periods"
          >
            {page > 0 && (
              <a className={link} href={href(page - 1)}>
                ← Newer
              </a>
            )}
            {page * size + 1}–{Math.min((page + 1) * size, r.bins.length)} of{" "}
            {number(r.bins.length)}
            {(page + 1) * size < r.bins.length && (
              <a className={link} href={href(page + 1)}>
                Older →
              </a>
            )}
          </nav>
        </section>
      )}
    </main>
  );
}
