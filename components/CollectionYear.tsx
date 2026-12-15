import { memo, useEffect, useMemo, useRef, useState } from "react";
import { monthWindows } from "@/lib/collection/month-windows";
import type { WindowSelection } from "./Observatory";
import s from "./observatory.module.css";

const monthLabel = new Intl.DateTimeFormat("en-US", {
  month: "short",
  timeZone: "UTC",
});
const dayLabel = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export default memo(function CollectionYear({
  days,
  disabled,
  inspect,
  rediscover,
}: {
  rediscover?: (key: string) => void;
  days: { date: string; count: number }[];
  disabled: boolean;
  inspect: (range: WindowSelection) => void;
}) {
  const [focus, set] = useState("");
  const timeline = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = timeline.current;
    if (row) row.scrollLeft = row.scrollWidth;
  }, []);
  const { months, peak, active, total } = useMemo(
    () => ({
      months: monthWindows(days),
      peak: Math.max(1, ...days.map((d) => d.count)),
      active: days.filter((d) => d.count > 0).length,
      total: days.reduce((n, d) => n + d.count, 0),
    }),
    [days],
  );
  const [picks, pick] = useState<string[] | null>(null);
  const selected = (picks ?? [])
    .map((key) => months.find((m) => m.key === key))
    .filter((m) => !!m);
  const comparisonPeak = Math.max(1, ...selected.flatMap((v) => v.counts));
  const current = months.find((m) => m.key === focus);
  if (!months.length) return null;
  return (
    <div className={s.year} role="group" aria-label="Inspect sessions by month">
      <div className={s.caption}>
        <strong>Last {days.length} days</strong>
        <span>
          {current
            ? dayLabel.format(current.fromMs) +
              " – " +
              dayLabel.format(current.toMs - 1)
            : "All harnesses"}{" "}
          · {(current?.sessions ?? total).toLocaleString()} sessions ·{" "}
          {current?.active ?? active} active days
        </span>
        <button
          className={s.compare}
          onClick={() => pick(picks ? null : [])}
          aria-pressed={!!picks}
        >
          {picks ? "Done comparing" : "Compare months"}
        </button>
        <small title="Daily bar heights use a square root scale so quieter days stay visible.">
          Daily starts · UTC
        </small>
      </div>
      <div ref={timeline} className={s.months} onMouseLeave={() => set("")}>
        {months.map((m, i) => {
          const range =
            dayLabel.format(m.fromMs) + " – " + dayLabel.format(m.toMs - 1);
          const label = monthLabel.format(m.fromMs);
          const choice=selected.indexOf(m);
          const mark=choice<0?"":choice===0?"A":"B";

          return (
            <button
              key={m.key}
              data-pick={mark||undefined}
              aria-pressed={picks ? picks.includes(m.key) : undefined}
              aria-label={
                (mark?mark+" · ":picks ? "Choose " : "Inspect ") +
                range +
                " UTC · " +
                m.sessions +
                " sessions"
              }
              disabled={disabled}
              title={range + " · " + m.sessions + " sessions"}
              onMouseEnter={() => set(m.key)}
              onFocus={() => set(m.key)}
              onBlur={() => set("")}
              onClick={() => {
                if (!picks) {
                  inspect({ fromMs: m.fromMs, toMs: m.toMs });
                  return;
                }
                pick(
                  picks.includes(m.key)
                    ? picks.filter((k) => k !== m.key)
                    : [...picks.slice(-1), m.key],
                );
              }}
            >
              <svg
                viewBox="0 0 62 38"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path
                  d={m.counts
                    .map((n, j) =>
                      n
                        ? "M" +
                          (1 + j * 2) +
                          " 38v-" +
                          Math.max(2, Math.round(37 * Math.sqrt(n / peak)))
                        : "",
                    )
                    .join("")}
                  stroke="currentColor"
                  strokeWidth="1.55"
                  transform={
                    "translate(" +
                    (i === 0 ? (31 - m.counts.length) * 2 : 0) +
                    " 0)"
                  }
                />
              </svg>
              <span>
                {mark&&<b>{mark} </b>}{label}
                {!mark&&(i === 0 || label === "Jan") ? " ’" + m.key.slice(2, 4) : ""}
              </span>
            </button>
          );
        })}
      </div>
      {picks && (
        <div className={s.comparison} aria-live="polite">
          <div className={s.compareTitle}>
            <strong>
              {selected.length === 2
                ? "Session starts by day"
                : selected.length
                  ? "Choose a second month"
                  : "Choose two months above"}
            </strong>
            {selected.length === 2 && (
              <span>
                {new Intl.NumberFormat("en-US", {
                  signDisplay: "exceptZero",
                }).format(selected[1].sessions - selected[0].sessions)}{" "}
                sessions · B − A
              </span>
            )}
          </div>
          <div className={s.windows}>
            {selected.map((m, i) => {
              const max = Math.max(...m.counts),
                day = m.counts.indexOf(max),
                fromMs = m.fromMs + day * 86400000;
              return (
                <div className={s.period} key={m.key} data-pick={i?"B":"A"}>
                  <h3>
                    <b>{i?"B":"A"}</b> {dayLabel.format(m.fromMs)} – {dayLabel.format(m.toMs - 1)}
                  </h3>
                  <p>
                    <b>{m.sessions.toLocaleString()}</b> sessions · {m.active}{" "}
                    active days · {(m.sessions / m.counts.length).toFixed(1)}{" "}
                    per day · {m.counts.length} days{m.partial?" (partial month)":""}
                  </p>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 310 43"
                    preserveAspectRatio="none"
                  >
                    <path
                      d={m.counts
                        .map((n, j) =>
                          n
                            ? "M" +
                              (j * 10 + 5) +
                              " 43v-" +
                              Math.max(1, (42 * n) / comparisonPeak)
                            : "",
                        )
                        .join("")}
                      stroke={i ? "var(--color-accent-soft)" : "currentColor"}
                      strokeWidth="7"
                    />
                  </svg>
                  <div>
                    <button
                      disabled={disabled}
                      onClick={() =>
                        inspect({ fromMs: m.fromMs, toMs: m.toMs })
                      }
                    >
                      Inspect month
                    </button>
                    {max > 0 && (
                      <button
                        disabled={disabled}
                        onClick={() =>
                          inspect({ fromMs, toMs: fromMs + 86400000 })
                        }
                      >
                        Peak · {dayLabel.format(fromMs).split(",")[0]} UTC · {max}
                      </button>
                    )}
                    {rediscover && max > 0 && (
                      <button
                        disabled={disabled}
                        onClick={() => rediscover(m.key)}
                      >
                        Rediscover ↗
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});
