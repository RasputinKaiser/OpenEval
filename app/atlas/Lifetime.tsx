"use client";
import { Collect } from "@/app/research/Notebook";
import { useState, useRef } from "react";
import type { AtlasReport } from "@/lib/atlas/query";
import { identityColor } from "@/lib/identity-color";
import s from "../museum/museum.module.css";
type Life = NonNullable<NonNullable<AtlasReport["tree"]>["lifetime"]>;
const when = (n: number) => new Date(n).toISOString().slice(0, 10);
export default function Lifetime({
  life,
  feature,
  group,
}: {
  life: Life;
  feature: string;
  group: string;
}) {
  const [index, set] = useState(0),
    [anchor, pin] = useState(0),
    [stage, filter] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const events = life.events,
    lanes = life.lanes;
  if (!events.length) return <p>No literal mentions in this selection.</p>;
  const x = (i: number) => 200 + 174 * i;
  const y = (i: number) =>
    90 + 108 * lanes.findIndex((l) => l.name === events[i].source);
  const width = x(events.length - 1) + 84,
    height = 108 * lanes.length + 54;
  const t = events[index] ?? events[0],
    a = events[anchor] ?? events[0];
  function jump(i: number) {
    set(i);
    if (box.current)
      box.current.scrollLeft = Math.max(
        0,
        x(i) - box.current.clientWidth / 2 - 50,
      );
  }
  const next = events.findIndex(
    (e, i) => i > index && (!stage || e.stage === stage),
  );
  const previous = events
    .map((e, i) => (i < index && (!stage || e.stage === stage) ? i : -1))
    .filter((n) => n >= 0)
    .at(-1);
  const returns = events
    .map((e, i) => (e.gap >= 14 ? i : -1))
    .filter((i) => i >= 0);
  return (
    <div className={s.life}>
      <div className={s.links}>
        <h3>Feature lifetime</h3>
        <Collect
          title={"Feature history · " + feature}
          href={"/atlas#lifetime?" + new URLSearchParams({ feature, group })}
        />
        <a href="/museum">Project museum ↗</a>
      </div>
      <small>
        {when(events[0].at)} — {when(events.at(-1)!.at)} · {life.total} literal
        mentions · {lanes.length} harnesses
      </small>
      <p>
        Follow the recorded sequence across harnesses. Each step is one mention.
        Labels describe wording. Dotted branches pair alternatives with the
        preceding proposal or alternative in the project.
        {life.sampled
          ? " Showing up to 160 examples, prioritizing changes, long gaps and reported outcomes. Gap lengths use the full match sequence."
          : ""}
      </p>
      <div className={s.links}>
        <select
          value={stage}
          aria-label="Jump by event type"
          onChange={(e) => {
            const v = e.target.value;
            filter(v);
            jump(v ? events.findIndex((t) => t.stage === v) : 0);
          }}
        >
          <option value="">All mentions</option>
          {life.stages.map((k) => (
            <option key={k.name} value={k.name}>
              {k.name} · {k.n}
            </option>
          ))}
        </select>
        <button disabled={previous == null} onClick={() => jump(previous!)}>
          Previous
        </button>
        <button disabled={next < 0} onClick={() => jump(next)}>
          Next
        </button>
        {returns.length > 0 && (
          <button
            onClick={() => {
              filter("");
              jump(returns.find((i) => i > index) ?? returns[0]);
            }}
          >
            Jump to return · {returns.length}
          </button>
        )}
      </div>
      <div ref={box} className={s.plot}>
        <div style={{ width, height }}>
          <svg width={width} height={height} aria-hidden="true">
            {lanes.map((l, i) => (
              <path
                key={l.name}
                d={"M112 " + (90 + 108 * i) + "H" + width}
                stroke="currentColor"
                opacity=".13"
              />
            ))}
            {events.map(
              (e, i) =>
                e.fork >= 0 && (
                  <path
                    key={"fork" + i}
                    d={`M${x(e.fork)} ${y(e.fork)} V28 H${x(i)} V${y(i)}`}
                    stroke="var(--color-accent-soft)"
                    strokeDasharray="3 4"
                    fill="none"
                  />
                ),
            )}
            {events.slice(1).map((e, i) => (
              <path
                key={i}
                d={`M${x(i)} ${y(i)} C${x(i) + 98} ${y(i)} ${x(i + 1) - 98} ${y(i + 1)} ${x(i + 1)} ${y(i + 1)}`}
                fill="none"
                strokeWidth={2}
                stroke={identityColor(e.source)}
                strokeDasharray={e.gap >= 14 ? "5 4" : undefined}
              />
            ))}
          </svg>
          <strong
            style={{
              gridTemplateRows: "repeat(" + lanes.length + ",108px)",
              paddingTop: 36,
            }}
          >
            {lanes.map((l) => (
              <span key={l.name}>
                {l.name} · {l.n}
              </span>
            ))}
          </strong>
          {events.map((e, i) => (
            <div key={e.href}>
              {e.skipped > 0 && e.gap < 14 && (
                <em style={{ left: x(i) - 55, top: 4 }}>{e.skipped} omitted</em>
              )}
              {e.gap >= 14 && (
                <em style={{ left: x(i) - 55, top: 4 }}>+ {e.gap} days</em>
              )}
              <button
                aria-pressed={t === e}
                className={s.event}
                style={{
                  left: x(i),
                  top: y(i) - 43,
                  borderTop: "3px solid " + identityColor(e.source),
                  color:
                    stage && e.stage !== stage
                      ? "var(--ink)"
                      : "var(--color-fg)",
                }}
                onClick={() => set(i)}
              >
                <span>{when(e.at)}</span>
                <b>{e.stage}</b>
                <span>
                  {e.role} · {e.turn}
                </span>
              </button>
            </div>
          ))}
        </div>
      </div>
      <div
        className={s.detail}
        style={{ borderColor: identityColor(t.source) }}
      >
        <small>
          Mention {t.ordinal} / {life.total} · {t.project} · {t.source} ·{" "}
          {when(t.at)}
        </small>
        {t.fork >= 0 && (
          <div className={s.fork}>
            <small>Earlier proposal or alternative in the same project</small>
            <blockquote>{events[t.fork].text}</blockquote>
            <a
              href={
                "/studio#compare?" +
                new URLSearchParams({ a: events[t.fork].href, b: t.href })
              }
            >
              Compare approaches ↗
            </a>
          </div>
        )}
        <blockquote>{t.text}</blockquote>
        <div className={s.links}>
          <a href={t.href}>Open turn {t.turn} ↗</a>
          <button onClick={() => pin(index)} aria-pressed={a === t}>
            {a === t ? "Comparison start" : "Set comparison start"}
          </button>
          {a !== t && (
            <a
              href={
                "/studio#compare?" +
                new URLSearchParams({ a: a.href, b: t.href })
              }
            >
              Compare with {when(a.at)} ↗
            </a>
          )}
        </div>
        {!!t.actions.length && (
          <>
            <small>
              Tool results under this prompt may concern other work.
            </small>
            <div className={s.links}>
              {t.actions.map((act) => (
                <a key={act.turn} href={act.href}>
                  {act.issue ?? act.event} · {act.turn} ↗
                </a>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
