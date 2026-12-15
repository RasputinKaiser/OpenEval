import { useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import clsx from "clsx";
import type { AllSourcesResult } from "@/lib/collection/aggregate";
import type { RollupReport } from "@/lib/collection/rollup";
import { DAYS, fmtNum, fmtNumFull, fmtRel, fmtUsd } from "@/lib/format";

export function StatusPill({
  status,
}: {
  status: "present" | "empty" | "absent";
}) {
  const tone =
    status === "present"
      ? "bg-ok/15 text-ok"
      : status === "empty"
        ? "bg-warn/15 text-warn"
        : "bg-bg-elev text-fg-dim";
  return (
    <span
      className={clsx(
        "rounded px-1.5 py-0.5 text-[11px] uppercase tracking-[0.065em]",
        tone,
      )}
    >
      {status}
    </span>
  );
}

/** One evidence-backed metric inside a group. Featured cells own the headline row. */
export function StatCell({
  label,
  value,
  sub,
  title,
  tone,
  featured,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  title?: string;
  tone?: string;
  featured?: boolean;
}) {
  return (
    <div
      className={clsx(
        "min-w-0 px-3 py-2.5",
        featured && "col-span-2 border-b border-bd-subtle bg-bg/35 px-4 py-3",
      )}
      title={title}
    >
      <div className="text-[11px] uppercase tracking-[0.065em] text-fg-muted">
        {label}
      </div>
      <div
        className={clsx(
          featured ? "mt-0.5 text-[22px]" : "mt-1 text-base",
          "font-semibold tabular-nums leading-tight",
          tone,
        )}
      >
        {value}
      </div>
      <div className="mt-1 text-xs text-fg-muted tabular-nums [overflow-wrap:anywhere]">
        {sub ?? " "}
      </div>
    </div>
  );
}

export function StatGroup({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="card min-w-0 overflow-hidden">
      <div className="flex items-center gap-2 border-b border-bd-subtle px-3 py-2 text-[11px] uppercase tracking-[0.065em] text-fg-dim">
        <span className="grid size-6 place-items-center rounded-md border border-bd-subtle bg-bg text-accent-soft">
          <Icon className="size-3.5" />
        </span>
        {label}
      </div>
      <div className="grid grid-cols-2 divide-x divide-bd-subtle">
        {children}
      </div>
    </div>
  );
}

/** Day-part / weekday split derived from the session-start heatmap. */
export function RhythmPanel({ heatmap }: { heatmap: number[][] }) {
  const [selectedPart, setSelectedPart] = useState<string | null>(null);
  const dayTotals = heatmap.map((row) => row.reduce((a, b) => a + b, 0));
  const total = dayTotals.reduce((a, b) => a + b, 0);
  if (!total)
    return (
      <div className="card p-4 text-sm text-fg-muted">
        No recorded start times for a daily pattern.
      </div>
    );
  const hourTotals = Array.from({ length: 24 }, (_, h) =>
    heatmap.reduce((a, row) => a + row[h], 0),
  );

  const parts = [
    {
      label: "Morning",
      range: "06–12",
      n: hourTotals.slice(6, 12).reduce((a, b) => a + b, 0),
      opacity: 48,
    },
    {
      label: "Afternoon",
      range: "12–18",
      n: hourTotals.slice(12, 18).reduce((a, b) => a + b, 0),
      opacity: 66,
    },
    {
      label: "Evening",
      range: "18–24",
      n: hourTotals.slice(18, 24).reduce((a, b) => a + b, 0),
      opacity: 88,
    },
    {
      label: "Night",
      range: "00–06",
      n: hourTotals.slice(0, 6).reduce((a, b) => a + b, 0),
      opacity: 34,
    },
  ];
  const maxPart = Math.max(1, ...parts.map((p) => p.n));
  const dominant = parts.reduce(
    (best, part) => (part.n > best.n ? part : best),
    parts[0],
  );
  const activePart =
    parts.find((part) => part.label === selectedPart) ?? dominant;
  const peakDay = dayTotals.indexOf(Math.max(...dayTotals));
  const peakHour = hourTotals.indexOf(Math.max(...hourTotals));
  const weekendPct = ((dayTotals[5] + dayTotals[6]) / total) * 100;

  return (
    <div className="card overflow-hidden">
      <div className="px-4 pt-4">
        <h3 className="text-[11px] uppercase tracking-[0.065em] text-fg-muted">
          Day parts
        </h3>
        <p className="mt-1 text-[11px] text-fg-dim">
          How session starts divide across the day.
        </p>
      </div>

      <div className="mx-4 mt-3 rounded-lg border border-bd-subtle bg-bg/40 p-3">
        <div
          className="flex flex-wrap items-end justify-between gap-3"
          aria-live="polite"
        >
          <div>
            <div className="text-[11px] uppercase tracking-[0.065em] text-fg-dim">
              {selectedPart ? "Selected" : "Dominant window"}
            </div>
            <div className="mt-0.5 text-base font-semibold">
              {activePart.label}{" "}
              <span className="text-[11px] font-normal text-fg-dim mono">
                {activePart.range}
              </span>
            </div>
          </div>
          <div className="text-right">
            <div className="text-xl font-semibold mono tabular-nums">
              {((activePart.n / total) * 100).toFixed(0)}%
            </div>
            <div className="text-[11px] text-fg-dim mono">
              {fmtNum(activePart.n)} starts
            </div>
          </div>
        </div>
        <div
          className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-bg-elev"
          role="group"
          aria-label="Session starts by day part"
        >
          {parts.map((part) => (
            <button
              key={part.label}
              type="button"
              aria-label={`${part.label}: ${fmtNumFull(part.n)} starts, ${((part.n / total) * 100).toFixed(0)}%`}
              aria-pressed={activePart.label === part.label}
              onClick={() => setSelectedPart(part.label)}
              className="h-full min-w-[4px] outline-none transition-[filter,box-shadow] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent motion-reduce:transition-none"
              style={{
                width: `${(part.n / total) * 100}%`,
                background: `color-mix(in srgb, var(--color-accent) ${part.opacity}%, transparent)`,
                boxShadow:
                  activePart.label === part.label
                    ? "inset 0 0 0 1px var(--color-accent-soft)"
                    : undefined,
              }}
              title={`${part.label} ${part.range}: ${fmtNumFull(part.n)} starts`}
            />
          ))}
        </div>
      </div>

      <div className="space-y-1 px-3 py-3">
        {parts.map((p) => (
          <button
            key={p.label}
            type="button"
            aria-pressed={activePart.label === p.label}
            onClick={() => setSelectedPart(p.label)}
            className={clsx(
              "block min-h-11 w-full rounded-lg px-2 py-1.5 text-left outline-none transition-[background-color,box-shadow] focus-visible:ring-2 focus-visible:ring-accent",
              activePart.label === p.label
                ? "bg-bg-elev shadow-sm"
                : "hover:bg-bg/60",
            )}
            title={`${fmtNumFull(p.n)} sessions started ${p.range}`}
          >
            <div className="flex items-baseline justify-between gap-2 text-[12px]">
              <span
                className={
                  activePart.label === p.label ? "text-fg" : "text-fg-muted"
                }
              >
                {p.label}{" "}
                <span className="text-fg-dim text-[11px] mono">{p.range}</span>
              </span>
              <span className="mono tabular-nums text-[11px]">
                {fmtNum(p.n)}{" "}
                <span className="text-fg-dim">
                  · {((p.n / total) * 100).toFixed(0)}%
                </span>
              </span>
            </div>
            <div
              className="h-[3px] rounded-full mt-1 transition-[width] duration-500 motion-reduce:transition-none"
              style={{
                width: `${p.n > 0 ? Math.max(2, (p.n / maxPart) * 100) : 0}%`,
                background: `color-mix(in srgb, var(--color-accent) ${p.opacity}%, transparent)`,
              }}
            />
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 border-t border-bd-subtle bg-bg/25 px-4 py-3 text-[11px]">
        <div>
          <div className="text-fg-dim">Busiest day</div>
          <div className="mt-1 mono tabular-nums">
            {DAYS[peakDay]} · {((dayTotals[peakDay] / total) * 100).toFixed(0)}%
          </div>
        </div>
        <div className="text-center">
          <div className="text-fg-dim">Peak hour</div>
          <div className="mt-1 mono tabular-nums">
            {String(peakHour).padStart(2, "0")}:00
          </div>
        </div>
        <div className="text-right">
          <div className="text-fg-dim">Weekend</div>
          <div className="mt-1 mono tabular-nums">{weekendPct.toFixed(0)}%</div>
        </div>
      </div>
    </div>
  );
}

export function ProjectRanking({
  projects,
  generatedAtMs,
  formatProject,
}: {
  projects: RollupReport["byProject"];
  generatedAtMs: number;
  formatProject: (project: string) => string;
}) {
  const [selected, setSelected] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const active = projects[Math.min(selected, Math.max(0, projects.length - 1))];
  const maxCost = Math.max(1e-9, ...projects.map((project) => project.costUsd));
  const totalCost = projects.reduce((sum, project) => sum + project.costUsd, 0);
  const visibleProjects = showAll ? projects : projects.slice(0, 4);

  return (
    <div className="card overflow-hidden">
      <div className="px-4 pt-4">
        <h3 className="text-[11px] uppercase tracking-[0.065em] text-fg-muted">
          Top projects · all-time API equivalent
        </h3>
        <p className="mt-1 text-[11px] text-fg-dim">
          Select a project to inspect volume and recency.
        </p>
      </div>
      {active && (
        <div className="mx-4 mt-3 rounded-lg border border-bd-subtle bg-bg/40 p-3">
          <div
            className="truncate text-sm font-medium"
            title={formatProject(active.project)}
          >
            {formatProject(active.project)}
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2">
            <div>
              <div className="text-[11px] uppercase tracking-[0.065em] text-fg-dim">
                API equiv.
              </div>
              <div className="mt-0.5 mono text-sm font-semibold tabular-nums">
                {(active.estimatedCostSessions > 0 ? "~" : "") +
                  fmtUsd(active.costUsd)}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-[0.065em] text-fg-dim">
                Sessions
              </div>
              <div className="mt-0.5 mono text-sm font-semibold tabular-nums">
                {fmtNum(active.sessions)}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-[0.065em] text-fg-dim">
                I/O tokens
              </div>
              <div className="mt-0.5 mono text-sm font-semibold tabular-nums">
                {fmtNum(active.tokens)}
              </div>
            </div>
          </div>
          <div className="mt-2 text-[11px] text-fg-dim mono">
            active {fmtRel(active.lastActiveMs, generatedAtMs)} ·{" "}
            {totalCost > 0
              ? ((active.costUsd / totalCost) * 100).toFixed(0)
              : 0}
            % of top-project value
          </div>
        </div>
      )}
      <div className="space-y-0.5 px-3 py-3">
        {visibleProjects.map((project, index) => {
          const isActive = index === selected;
          return (
            <button
              key={project.project}
              type="button"
              aria-pressed={isActive}
              onClick={() => setSelected(index)}
              className={clsx(
                "relative block min-h-11 w-full overflow-hidden rounded-lg px-2 py-1.5 text-left outline-none transition-[background-color,box-shadow] focus-visible:ring-2 focus-visible:ring-accent",
                isActive ? "bg-bg-elev shadow-sm" : "hover:bg-bg/60",
              )}
              title={`${formatProject(project.project)} · ${fmtNumFull(project.sessions)} sessions · ${fmtNumFull(project.tokens)} input + output tokens`}
            >
              <span
                className="pointer-events-none absolute inset-y-0 left-0 opacity-50"
                style={{
                  width: `${project.costUsd > 0 ? Math.max(2, (project.costUsd / maxCost) * 100) : 0}%`,
                  background:
                    "color-mix(in srgb, var(--color-accent) 9%, transparent)",
                }}
              />
              <span className="relative flex items-center gap-2">
                <span
                  className={clsx(
                    "w-5 shrink-0 text-[11px] mono",
                    isActive ? "text-accent-soft" : "text-fg-dim",
                  )}
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={clsx(
                      "block truncate text-[11px]",
                      isActive ? "text-fg" : "text-fg-muted",
                    )}
                  >
                    {formatProject(project.project)
                      .split("/")
                      .slice(-2)
                      .join("/")}
                  </span>
                  <span className="block text-[11px] text-fg-dim mono">
                    {fmtNum(project.sessions)} sessions
                  </span>
                </span>
                <span className="shrink-0 text-[11px] mono tabular-nums">
                  {(project.estimatedCostSessions > 0 ? "~" : "") +
                    fmtUsd(project.costUsd)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {projects.length > 4 && (
        <button
          type="button"
          onClick={() => setShowAll((value) => !value)}
          className="flex min-h-10 w-full items-center justify-center border-t border-bd-subtle px-3 text-[11px] text-fg-muted hover:bg-bg/50 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
          aria-expanded={showAll}
        >
          {showAll ? "Show top 4" : `Show all ${projects.length} projects`}
        </button>
      )}
    </div>
  );
}

/** Thin share bar + percentage, right-aligned — for table share columns. */
export function ShareBar({ frac, color }: { frac: number; color: string }) {
  const pct = Math.max(0, Math.min(100, frac * 100));
  return (
    <div className="flex items-center gap-1.5 justify-end">
      <div
        className="h-1.5 w-20 rounded-full bg-bg-elev overflow-hidden shrink-0"
        role="img"
        aria-label={`${pct.toFixed(0)} percent share`}
      >
        <div
          className="h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none"
          style={{
            width: `${Math.max(pct > 0 ? 2 : 0, pct)}%`,
            background: color,
          }}
        />
      </div>
      <span className="text-fg-dim text-[11px] tabular-nums w-8 text-right">
        {pct < 1 && pct > 0 ? "<1" : pct.toFixed(0)}%
      </span>
    </div>
  );
}

export function PricingEvidence({
  model,
}: {
  model: AllSourcesResult["byModel"][number];
}) {
  const kinds = [
    model.measuredCostSessions > 0 ? "recorded" : null,
    model.allocatedCostSessions > 0 ? "allocated" : null,
    model.listedRateSessions > 0 ? "listed rate" : null,
    model.familyRateSessions > 0 ? "family map" : null,
    model.fallbackRateSessions > 0 ? "fallback" : null,
  ].filter(Boolean) as string[];
  const label =
    kinds.length === 0
      ? "unpriced"
      : kinds.length === 1
        ? kinds[0]
        : "mixed rates";
  const tone =
    model.fallbackRateSessions > 0
      ? "text-err"
      : model.familyRateSessions > 0
        ? "text-warn"
        : model.pricedSessions > 0
          ? "text-ok"
          : "text-fg-dim";
  const title = [
    `${fmtNumFull(model.pricedSessions)}/${fmtNumFull(model.sessions)} sessions have a dollar estimate`,
    `${fmtNumFull(model.measuredCostSessions)} recorded costs`,
    `${fmtNumFull(model.allocatedCostSessions)} mixed-model shares allocated from recorded session totals`,
    `${fmtNumFull(model.listedRateSessions)} listed-rate estimates`,
    `${fmtNumFull(model.familyRateSessions)} family-mapped estimates`,
    `${fmtNumFull(model.fallbackRateSessions)} fallback estimates`,
    `${fmtNumFull(model.inferredModelSessions)} sessions have an inferred model id`,
  ].join(" · ");
  return (
    <span
      className={clsx("text-[11px] uppercase tracking-[0.065em]", tone)}
      title={title}
    >
      {label}
    </span>
  );
}

/** Compact labeled <select> pill — mirrors the LiveClient sort/filter pills. */
export function SelectPill({
  label,
  icon: Icon,
  value,
  onChange,
  options,
}: {
  label: string;
  icon: LucideIcon;
  value: string;
  onChange: (value: string) => void;
  options: Array<[string, string]>;
}) {
  return (
    <label className="inline-flex min-h-10 max-w-full items-center gap-2 rounded-md border border-bd bg-bg-elev px-2.5 py-2 text-xs text-fg-muted">
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 max-w-[12rem] bg-transparent text-xs text-fg outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {options.map(([optionValue, label]) => (
          <option key={optionValue} value={optionValue}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
