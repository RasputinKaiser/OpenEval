"use client";
import { useState } from "react";
import type { historyMap } from "@/lib/collection/history-map";
import s from "./compare.module.css";

type History = ReturnType<typeof historyMap>;
export default function ProjectCompare({
  history: h,
  legacy,
  format,
}: {
  history: History;
  legacy: boolean;
  format: (p: string) => string;
}) {
  const [first, start] = useState(0),
    [last, end] = useState(364);
  const [left, a] = useState(""),
    [right, b] = useState("");
  const one = h.projects.find((r) => r.id === left) ?? h.projects[0];
  const two =
    h.projects.find((r) => r.id === right && r !== one) ??
    h.projects.find((r) => r !== one);
  if (!two) return null;
  const rows = [one, two],
    len = last - first + 1,
    step = Math.ceil(len / 52);
  const series = rows.map((r) =>
    Array.from({ length: Math.ceil(len / step) }, (_, i) =>
      r.daily
        .slice(first + i * step, Math.min(last + 1, first + (i + 1) * step))
        .reduce((n, v) => n + v, 0),
    ),
  );
  const peak = Math.max(1, ...series.flat()),
    from = h.days[first].date,
    to = h.days[last].date;
  return (
    <details className={s.wrap}>
      <summary>
        Compare projects{" "}
        <span>
          {format(one.name)} · {format(two.name)} · {len} days
        </span>
      </summary>
      <p>
        Select a bar to zoom in. Choose a total to browse those sessions. Each
        bar covers up to {step} {step === 1 ? "day" : "days"} in UTC.
      </p>
      <div className={s.pickers}>
        {rows.map((r, i) => (
          <label key={i}>
            <i />{" "}
            <select
              aria-label={i ? "Second project" : "First project"}
              value={r.id}
              onChange={(e) => (i ? b : a)(e.target.value)}
            >
              {h.projects.map((x) => (
                <option key={x.id} disabled={x === rows[1 - i]} value={x.id}>
                  {format(x.name)}
                </option>
              ))}
            </select>
            <a
              href={
                "/collection?" +
                new URLSearchParams({
                  view: "library",
                  project: r.id,
                  from,
                  to,
                  legacy: legacy ? "1" : "0",
                })
              }
            >
              {series[i].reduce((n, v) => n + v, 0).toLocaleString()} starts ↗
            </a>
          </label>
        ))}
      </div>
      <div className={s.plot}>
        {series[0].map((_, i) => {
          const begin = h.days[first + i * step].date,
            finish = h.days[Math.min(last, first + (i + 1) * step - 1)].date;
          const label =
            begin +
            " to " +
            finish +
            " · " +
            series[0][i] +
            " vs " +
            series[1][i] +
            " starts";
          return (
            <button
              key={i}
              title={label}
              aria-label={label}
              onClick={() => {
                start(first + i * step);
                end(Math.min(last, first + (i + 1) * step - 1));
              }}
            >
              {series.map((values, j) => (
                <i key={j} style={{ height: (values[i] * 100) / peak + "%" }} />
              ))}
            </button>
          );
        })}
      </div>
      <div className={s.axis}>
        {[...new Set([first, Math.floor((first + last) / 2), last])].map(
          (index) => (
            <time key={index}>{h.days[index].date}</time>
          ),
        )}
      </div>
      <div className={s.controls}>
        <label>
          From{" "}
          <input
            type="range"
            aria-label="First day"
            min={0}
            max={364}
            value={first}
            aria-valuetext={from}
            onChange={(e) => start(Math.min(+e.target.value, last))}
          />
        </label>
        <label>
          Through{" "}
          <input
            type="range"
            aria-label="Last day"
            min={0}
            max={364}
            value={last}
            aria-valuetext={to}
            onChange={(e) => end(Math.max(+e.target.value, first))}
          />
        </label>
        {[30, 90, 365].map((n) => (
          <button
            key={n}
            onClick={() => {
              start(365 - n);
              end(364);
            }}
          >
            {n}d
          </button>
        ))}
      </div>
    </details>
  );
}
