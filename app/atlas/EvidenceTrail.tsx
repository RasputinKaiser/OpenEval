"use client";
import { useState } from "react";
import { Columns2, ArrowUpRight } from "lucide-react";
import { identityColor } from "@/lib/identity-color";
import type { AtlasReport } from "@/lib/atlas/query";
import s from "./chronicle.module.css";
type Story = NonNullable<
  NonNullable<AtlasReport["tree"]>["book"]
>["threads"][number];
const format = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  year: "numeric",
});
const pair = (a: string, b: string) =>
  "/studio#compare?" + new URLSearchParams({ a, b });
export default function EvidenceTrail({ story }: { story: Story }) {
  const { events, inspected, total } = story.trail;
  const [selected, choose] = useState("");
  const focus =
    events.find((e) => e.href === selected) ??
    events.find((e) => e.reports.length) ??
    events[0];
  if (!focus)
    return (
      <p>
        No linked edit, shell result, error or topic-specific reply was found in
        the {inspected} prompts checked.
      </p>
    );
  const reports = events.flatMap((e) => e.reports);
  const edits = events.filter((e) =>
    e.actions.some(
      (a) => !a.issue && (a.event === "Edit file" || a.event === "Write file"),
    ),
  );
  const issues = events.filter((e) => e.actions.some((a) => a.issue));
  const checks = reports.filter((r) => r.stage === "Verification reported");
  const end = focus.reports.at(-1) ?? focus.actions.at(-1)!;
  return (
    <div className={s.trail}>
      <div className={s.kicker}>
        From the transcripts · {events.length} of {total} linked prompts
      </div>
      <h3>What followed the requests</h3>
      <p>
        Among the prompts shown,{" "}
        {edits.length
          ? edits.length + " had a file edit or write result."
          : "no file edits were recorded."}{" "}
        {issues.length ? issues.length + " had a flagged tool result." : ""}{" "}
        {checks.length
          ? "The assistant reported verification on " +
            format.format(checks[0].at) +
            "."
          : "The linked replies contain no explicit verification report for this term."}
      </p>
      <div
        className={s.runs}
        role="group"
        aria-label="Follow linked prompts in date order"
      >
        {events.map((e) => (
          <button
            key={e.href}
            aria-pressed={e === focus}
            onClick={() => choose(e.href)}
            style={{ borderTopColor: identityColor(e.source) }}
          >
            <span>{format.format(e.at)}</span>
            <strong>{e.source}</strong>
            <span className={s.signs}>
              {e.actions.map((a) => (
                <i
                  key={a.turn}
                  title={a.issue ?? a.event}
                  data-issue={!!a.issue}
                />
              ))}
              {e.reports.map((r) => (
                <b key={r.turn} title={r.stage}>
                  ◆
                </b>
              ))}
            </span>
          </button>
        ))}
      </div>
      <small>
        Bars represent tool results. Diamonds mark assistant reports.
      </small>
      <div className={s.record}>
        <div>
          <a href={focus.href} target="_blank" rel="noreferrer">
            Your prompt · {focus.turn} <ArrowUpRight size={14} />
          </a>
          <blockquote>{focus.text}</blockquote>
        </div>
        <div>
          {focus.actions.map((a) => (
            <a
              className={s.action}
              key={a.turn}
              href={a.href}
              target="_blank"
              rel="noreferrer"
            >
              <span>
                {a.issue ?? a.event} · {a.origin}
              </span>
              <span>#{a.turn} ↗</span>
            </a>
          ))}
          {focus.reports.map((r) => (
            <div key={r.turn}>
              <a href={r.href} target="_blank" rel="noreferrer">
                {r.stage} · {r.turn} ↗
              </a>
              <blockquote>{r.quote}</blockquote>
            </div>
          ))}
          {!focus.reports.length && (
            <p>No matching assistant report for this prompt.</p>
          )}
          <a href={pair(focus.href, end.href)}>
            <Columns2 size={15} /> Compare source turns
          </a>
        </div>
      </div>
      <small>
        Checked {inspected} of {story.n} mentions. Tool results share a prompt
        and can concern other work. A shell result alone cannot confirm a test
        passed.
      </small>
    </div>
  );
}
