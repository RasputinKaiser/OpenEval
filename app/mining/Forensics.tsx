import type { ReactNode } from "react";
import type { forensics } from "@/lib/mining/forensics";
import { evidenceHref } from "@/lib/mining/report";

type Report = ReturnType<typeof forensics>;
type Ref = Report["hotspots"][number] | Report["motifs"][number] | Report["pressure"][number];

const count = (n: number) => n.toLocaleString("en-US");

function Jump({ row, turn, label }: { row: Ref; turn: number | null; label: string }) {
  if (turn == null) return null;
  return (
    <a
      className="inline-flex min-h-11 items-center rounded px-1 text-accent-soft underline underline-offset-4 hover:bg-bg-elev focus-visible:outline focus-visible:outline-2"
      aria-label={label + " at turn " + turn + " in " + row.source + " session " + row.session}
      href={evidenceHref(row, turn)}
    >
      {label} #{count(turn)}
    </a>
  );
}

function Row({
  row,
  title,
  value,
  maximum,
  metric,
  children,
}: {
  row: Ref;
  title: string;
  value: number;
  maximum: number;
  metric: string;
  children: ReactNode;
}) {
  return (
    <details className="border-t border-bd">
      <summary className="cursor-pointer rounded py-3 text-sm marker:text-fg-muted hover:bg-bg-elev focus-visible:outline focus-visible:outline-2">
        <span className="font-medium [overflow-wrap:anywhere]">{title}</span>
        <span className="mt-1 flex items-center gap-3">
          <span aria-hidden="true" className="h-1.5 min-w-0 flex-1 overflow-hidden rounded bg-bd">
            <span
              className="block h-full rounded bg-accent-soft"
              style={{ width: maximum ? (100 * value) / maximum + "%" : "0%" }}
            />
          </span>
          <span className="text-xs tabular-nums">
            {count(value)} {metric}
          </span>
        </span>
      </summary>
      <div className="space-y-2 pb-2 text-xs leading-5 text-fg-muted [overflow-wrap:anywhere]">
        <p>
          {row.source} · <span className="font-mono">{row.session}</span>
        </p>
        {children}
      </div>
    </details>
  );
}

function Panel({
  title,
  caption,
  rows,
  empty,
}: {
  title: string;
  caption: string;
  rows: ReactNode[];
  empty: string;
}) {
  return (
    <section className="min-w-0 rounded-lg border border-bd bg-bg-subtle px-4 py-3">
      <h3 className="font-semibold">{title}</h3>
      <p className="mb-3 mt-1 text-xs leading-5 text-fg-muted">{caption}</p>
      {rows.length ? rows.slice(0, 3) : <p className="border-t border-bd py-3 text-sm">{empty}</p>}
      {rows.length > 3 && (
        <details className="border-t border-bd">
          <summary className="cursor-pointer rounded py-3 text-sm text-accent-soft focus-visible:outline focus-visible:outline-2">
            More examples ({rows.length - 3})
          </summary>
          {rows.slice(3)}
        </details>
      )}
    </section>
  );
}

export default function Forensics({ report }: { report: Report }) {
  const { prompts, hotspots, motifs, compactions, pressure } = report;
  const mostErrors = Math.max(0, ...hotspots.map((row) => row.failures));
  const mostTransitions = Math.max(0, ...motifs.map((row) => row.n));
  const mostBytes = Math.max(0, ...pressure.map((row) => row.bytes));
  return (
    <section aria-labelledby="mining-sequences" className="space-y-3">
      <h2 id="mining-sequences" className="text-lg font-semibold">
        Prompt and tool sequences
      </h2>
      <p className="text-sm leading-6 text-fg-muted">
        Only the source filter applies. Expand a row to inspect the original turns. Bars compare up to 12
        entries within each group.
      </p>
      <div className="grid items-start gap-3 xl:grid-cols-3">
        <Panel
          title="Errors by prompt"
          caption={
            count(prompts) +
            " prompts ranked by peak errors in 10 consecutive turn numbers. Bars show total errors per prompt."
          }
          empty="No indexed prompts in this selection."
          rows={hotspots.map((row) => (
            <Row
              key={JSON.stringify([row.source, row.session, row.turn])}
              row={row}
              title={row.source + " · Prompt #" + count(row.turn) + " · Peak " + count(row.burst)}
              value={row.failures}
              maximum={mostErrors}
              metric={row.failures === 1 ? "error" : "errors"}
            >
              <p>
                {count(row.calls)} calls · {count(row.recorded)} errors with recorded status ·{" "}
                {count(row.repeats)} repeat calls with the same tool and preview within 50 turns of failure
              </p>
              <p>
                {row.beforeAssistant == null
                  ? "No first assistant turn identified."
                  : count(row.beforeAssistant) + " intervening turns before the first assistant turn."}
              </p>
              <div className="flex flex-wrap gap-x-2">
                <Jump row={row} turn={row.turn} label="Prompt" />
                <Jump row={row} turn={row.assistant} label="Assistant" />
              </div>
            </Row>
          ))}
        />
        <Panel
          title="Tool changes after errors"
          caption="The next call used a different named tool within 50 turns under the same prompt. Sequence alone cannot establish recovery."
          empty="No qualifying tool changes in this selection."
          rows={motifs.map((row) => (
            <Row
              key={JSON.stringify([row.fromTool, row.toTool])}
              row={row}
              title={row.fromTool + " → " + row.toTool}
              value={row.n}
              maximum={mostTransitions}
              metric={row.n === 1 ? "change" : "changes"}
            >
              <p>
                {count(row.sessions)} sessions · {count(row.recorded)} preceding errors with recorded status
              </p>
              <p>Example pair</p>
              <div className="flex flex-wrap gap-x-2">
                <Jump row={row} turn={row.turn} label="Error" />
                <Jump row={row} turn={row.nextTurn} label="Next call" />
              </div>
            </Row>
          ))}
        />
        <Panel
          title="Before compaction"
          caption={
            count(compactions) +
            " compactions. Preview bytes cover up to 50 preceding turns since the last compaction. They do not measure context tokens."
          }
          empty="No compaction windows in this selection."
          rows={pressure.map((row) => (
            <Row
              key={JSON.stringify([row.source, row.session, row.turn])}
              row={row}
              title={row.source + " · Compaction #" + count(row.turn)}
              value={row.bytes}
              maximum={mostBytes}
              metric="bytes"
            >
              <p>
                {count(row.calls)} calls · {count(row.failures)} flagged errors
              </p>
              <div className="flex flex-wrap gap-x-2">
                <Jump row={row} turn={row.prior} label="Prior compaction" />
                <Jump row={row} turn={row.prompt} label="Prompt" />
                <Jump row={row} turn={row.turn} label="Compaction" />
              </div>
            </Row>
          ))}
        />
      </div>
    </section>
  );
}
