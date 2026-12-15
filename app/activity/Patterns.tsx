import type { activityReport } from "@/lib/activity/report";

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const stamp = (at: number) =>
  new Date(at).toISOString().replace("T", " ").slice(0, 19);
export default function Patterns({
  r,
}: {
  r: ReturnType<typeof activityReport>;
}) {
  const max = Math.max(1, ...r.heat.map((c) => c.count));
  return (
    <section className="space-y-4 rounded-xl border border-bd p-4 text-xs">
      <h2 className="text-sm font-semibold">
        Events by weekday and hour · UTC
      </h2>
      <div className="overflow-x-auto" role="region" tabIndex={0} aria-label="Hourly activity grid">
        <div
          className="grid min-w-[max(540px,52em)] gap-1 text-center text-fg-muted"
          style={{ gridTemplateColumns: "3em repeat(24,1fr)" }}
        >
          <span />
          {Array.from({ length: 24 }, (_, i) => (
            <span key={i}>{i}</span>
          ))}
          {days.map((day, i) => (
            <div key={day} className="contents">
              <span>{day}</span>
              {r.heat.slice(i * 24, i * 24 + 24).map((cell, h) => {
                const label =
                  day + " " + h + ":00 UTC · " + cell.count + " events";
                return cell.count ? (
                  <a
                    key={h}
                    aria-label={label}
                    title={label}
                    href={cell.href}
                    className="h-4 rounded-sm bg-accent hover:outline"
                    style={{
                      opacity: 0.18 + 0.82 * Math.sqrt(cell.count / max),
                    }}
                  />
                ) : (
                  <span
                    key={h}
                    className="h-4 rounded-sm bg-bg-elev"
                    title={label}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <p className="text-fg-muted">
        Across indexed weeks · brighter cells indicate more events, up to{" "}
        {max.toLocaleString("en-US")}. Select a cell for a sample event.
      </p>
      <details>
        <summary className="cursor-pointer font-medium">
          Concurrent sessions · {r.peak} peak ·{" "}
          {(r.overlapMs / 60000).toFixed(2)} min overlapping
        </summary>
        <p className="my-2 text-fg-muted">
          Overlap uses the five-minute activity estimate. Sessions can overlap
          without agents executing simultaneously.{" "}
          {r.peak > 1 &&
            r.peakAt != null &&
            "First peak at " +
              stamp(r.peakAt) +
              " UTC. Links show preceding evidence for up to ten sessions."}
        </p>
        {r.peak > 1 &&
          r.witnesses.map((href, i) => (
            <a
              className="mr-4 text-accent-soft hover:underline"
              key={href}
              href={href}
            >
              Session {i + 1} ↗
            </a>
          ))}
      </details>
      <details>
        <summary className="cursor-pointer font-medium">
          Context inspector · {r.compactions} compaction markers ·{" "}
          {r.markers.length - r.compactions} turn contexts
        </summary>
        <p className="my-2 text-fg-muted">
          Explicit timed record types only. Missing markers cannot rule out
          compaction. Context occupancy is unavailable from cumulative token
          counts.
        </p>
        <div className="max-h-60 overflow-auto">
          {r.markers.map((m) => (
            <a
              className="block py-1 text-accent-soft hover:underline"
              key={m.href}
              href={m.href}
            >
              {stamp(m.at)} · {m.tag} · {m.model} ↗
            </a>
          ))}
        </div>
      </details>
    </section>
  );
}
