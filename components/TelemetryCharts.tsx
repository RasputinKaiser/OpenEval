import { ChartFrame } from "./charts/ChartFrame";
import { useState } from "react";
import { fmtInt, fmtNum, fmtUsd } from "@/lib/format";
import type { TelemetryReport } from "@/lib/collection/session-telemetry";
import styles from "./telemetry.module.css";
export const labels = {
  tokens: "Tokens",
  cost: "Cost",
  sessions: "Sessions",
  calls: "Tool calls",
  errors: "Tool errors",
};
export type Metric = keyof typeof labels;
type Bucket = TelemetryReport["current"];
export const count = (value: number | null) =>
  value == null ? "—" : fmtNum(value);
export function format(t: Bucket, key: Metric) {
  if (key === "cost")
    return t.cost == null ? "—" : (t.estimated ? "~" : "") + fmtUsd(t.cost);
  return count(t[key]);
}

export function change(current: Bucket, prior: Bucket | null, key: Metric) {
  const a = current[key],
    b = prior?.[key];
  if (a == null || b == null) return "—";
  if (b === 0) return a === 0 ? "0%" : "from 0";
  const delta = ((a - b) / b) * 100;
  return (
    (key === "cost" && (current.estimated || prior?.estimated) ? "~" : "") +
    (delta > 0 ? "+" : "") +
    delta.toFixed(1) +
    "%"
  );
}

export function ComparisonSignal({ a, b }: { a: Bucket; b: Bucket }) {
  const difference =
    a.tokens != null && b.tokens != null && a.withTokens && b.withTokens
      ? a.tokens / a.withTokens - b.tokens / b.withTokens
      : null;
  return (
    <p className="text-sm mt-2">
      {difference == null ? (
        "Both groups need token evidence to compare averages."
      ) : (
        <>
          Average token difference per session with evidence (A − B) ·{" "}
          {difference === 0
            ? "0"
            : (difference > 0 ? "+" : "−") +
              (Math.abs(difference) < 1 ? "<1" : fmtNum(Math.abs(difference)))}
          . Sample sizes · A {fmtInt(a.withTokens)} of {fmtInt(a.sessions)}, B{" "}
          {fmtInt(b.withTokens)} of {fmtInt(b.sessions)}.
        </>
      )}
    </p>
  );
}

// Pointer and keyboard inspection stay local to the chart. Moving between
// days should never re-render the session list or reconstruct its URLs.
export function DailyChart({
  series,
  interval,
  requested,
  switchInterval,
  day,
  metric,
  basis,
  select,
}: {
  series: TelemetryReport["series"];
  interval: string;
  requested: string;
  switchInterval: (value: string) => void;
  day: string | null;
  metric: Metric;
  basis: string;
  select: (day: string, through?: string) => void;
}) {
  const period = (d: TelemetryReport["series"][number]) =>
    d.day === d.through ? d.day : d.day + " – " + d.through;
  const [range, setRange] = useState<number | null>(null);
  const [hover, setHover] = useState("");
  const [sqrt, setSqrt] = useState(false);
  const hasSelection = series.some((d) => d.day === day);
  const hovered = series.find((d) => d.day === (hover || day));
  const max = Math.max(0, ...series.map((d) => d[metric] ?? 0));
  return (
    <ChartFrame title={labels[metric]+" by "+(basis==="active"?"last activity":"session start")+" · UTC"}
      details="Each row covers the selected UTC interval. A dash means unavailable. Estimated costs are marked with ~."
      table={{headers:["UTC period",labels[metric]],rows:series.map(d=>({id:d.day,cells:[<button key={d.day} className="analysis-control" onClick={()=>select(d.day,d.through)}>{period(d)}</button>,format(d,metric)]}))}}>
      <div className="flex justify-between items-center flex-wrap gap-1 mt-3">
        <div className="flex gap-2 flex-wrap max-w-full">
          <button
            type="button"
            aria-pressed={range != null}
            onClick={() => setRange(range == null ? -1 : null)}
          >
            {range == null ? "Select range" : "Cancel range"}
          </button>
          <select
            aria-label="Chart interval"
            value={requested}
            onChange={(e) => switchInterval(e.target.value)}
          >
            <option value="auto">Auto</option>
            <option value="day">Daily</option>
            <option value="week">Weekly</option>
            <option value="month">Monthly</option>
          </select>
          <select
            aria-label="Chart scale"
            value={sqrt ? "sqrt" : "linear"}
            onChange={(e) => setSqrt(e.target.value === "sqrt")}
          >
            <option value="linear">Linear</option>
            <option value="sqrt">Square root</option>
          </select>
          <select
            aria-label="Focus day"
            value={day || ""}
            onChange={(e) =>
              select(
                e.target.value,
                series.find((d) => d.day === e.target.value)?.through,
              )
            }
          >
            <option value="">All days</option>
            {day && !hasSelection && <option value={day}>{day}</option>}
            {series
              .slice()
              .reverse()
              .map((d) => (
                <option key={d.day} value={d.day}>
                  {period(d)}
                </option>
              ))}
          </select>
        </div>
      </div>
      <div className="text-xs text-fg-muted mt-2 tabular-nums">
        {range != null && (
          <strong className="text-fg">
            {range < 0
              ? "Choose the first bar. "
              : "Choose the other end of the range. "}
          </strong>
        )}
        {hovered
          ? period(hovered) +
            " · " +
            (hovered.sessions ? format(hovered, metric) : "No sessions")
          : max
            ? "Peak " +
              format(
                series.find((d) => d[metric] === max)!,
                metric,
              ) +
              " · " +
              period(series.find((d) => d[metric] === max)!) +
              " · Select a bar to inspect"
            : "No positive values in this range"}
      </div>
      <div
        className={styles.chart}
        style={{ overflowX: "auto" }}
        role="group"
        aria-label="Period values. Use arrow keys to explore and Enter to filter."
        onMouseLeave={() => setHover("")}
      >
        {series.map((bucket, index) => {
          const v = bucket[metric];
          const label =
            period(bucket) +
            " · " +
            (bucket.sessions
              ? labels[metric] + " " + format(bucket, metric)
              : "No sessions");
          return (
            <button
              type="button"
              key={bucket.day}
              style={{ minWidth: 4 }}
              aria-label={label}
              title={label}
              aria-pressed={
                day === bucket.day ||
                (range != null && range >= 0 && index === range)
              }
              tabIndex={
                day === bucket.day ||
                (!hasSelection && index === series.length - 1)
                  ? 0
                  : -1
              }
              onKeyDown={(event) => {
                if (
                  !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                    event.key,
                  )
                )
                  return;
                event.preventDefault();
                const el = event.currentTarget;
                const next =
                  event.key === "Home"
                    ? el.parentElement?.firstElementChild
                    : event.key === "End"
                      ? el.parentElement?.lastElementChild
                      : event.key === "ArrowRight"
                        ? el.nextElementSibling
                        : el.previousElementSibling;
                if (next instanceof HTMLElement) next.focus();
              }}
              onFocus={() => setHover(bucket.day)}
              onBlur={() => setHover("")}
              onMouseEnter={() => setHover(bucket.day)}
              onClick={() => {
                if (range == null)
                  return day === bucket.day
                    ? select("")
                    : select(bucket.day, bucket.through);
                if (range < 0 || !series[range]) return setRange(index);
                setRange(null);
                select(
                  series[Math.min(range, index)].day,
                  series[Math.max(range, index)].through,
                );
              }}
            >
              <span
                style={{
                  height:
                    v != null && v > 0 && max > 0
                      ? Math.max(1, (sqrt ? Math.sqrt(v / max) : v / max) * 116)
                      : v === 0
                        ? 0
                        : 2,
                  opacity: !bucket.sessions || v == null ? 0.15 : 1,
                }}
              />
            </button>
          );
        })}
      </div>
      <div className="flex justify-between text-xs text-fg-muted">
        <span>{series[0]?.day}</span>
        <span>{interval === "years" ? "Year groups" : "By " + interval}</span>
        <span>{series.at(-1)?.through}</span>
      </div>
    </ChartFrame>
  );
}
