"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { JudgeSelectionInput } from "@/lib/grader/selection";
import type { ModelInfo } from "@/lib/models";
import { CODEX_REASONING_EFFORTS, DEFAULT_JUDGE_INPUT } from "@/lib/model-catalog";
import ModelPicker from "./ModelPicker";

type JudgeChoice = {
  id: string;
  label: string;
  model: string;
  effort: string | null;
  selection: { readiness: string; readinessDetail?: string };
};
type JudgeReadiness = { readiness: "checking" | "ready" | "error" | "unavailable"; detail: string };
type PickerLoadState = "checking" | "ready" | "error";

const FALLBACK_CHOICE: JudgeChoice = {
  id: "codex",
  label: "Codex subscription",
  model: DEFAULT_JUDGE_INPUT.model,
  effort: DEFAULT_JUDGE_INPUT.reasoningEffort,
  selection: { readiness: "unknown" },
};

export default function JudgePicker({ value, onChange, onReadinessChange, error, idPrefix = "judge" }: { value: JudgeSelectionInput; onChange: (next: JudgeSelectionInput) => void; onReadinessChange?: (next: JudgeReadiness) => void; error?: string; idPrefix?: string }) {
  const [choices, setChoices] = useState<JudgeChoice[]>([]);
  const [loadState, setLoadState] = useState<PickerLoadState>("checking");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const handleModelsLoaded = useCallback((next: ModelInfo[]) => setModels(next), []);
  const [checkedSelection, setCheckedSelection] = useState<{ key: string; readiness: string; readinessDetail?: string } | null>(null);

  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    setLoadState("checking");
    setLoadError(null);
    fetch("/api/judges", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Judge sources could not be checked (HTTP ${res.status}).`);
        const body = await res.json() as { sources?: unknown };
        if (!Array.isArray(body.sources)) throw new Error("Judge sources returned an invalid readiness response.");
        return body.sources as JudgeChoice[];
      })
      .then((nextChoices) => {
        if (!live) return;
        setChoices(nextChoices);
        setLoadState("ready");
      })
      .catch((cause: unknown) => {
        if (!live || (cause instanceof DOMException && cause.name === "AbortError")) return;
        setChoices([]);
        setLoadState("error");
        setLoadError(cause instanceof Error ? cause.message : "Judge readiness could not be checked.");
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [reloadToken]);

  const sourceValue = value.source ?? FALLBACK_CHOICE.id;
  const selected = choices.find((choice) => choice.id === sourceValue);
  const unknownSelected: JudgeChoice | undefined = !selected && value.source
    ? {
      id: value.source,
      label: value.source,
      model: value.model ?? "",
      effort: null,
      selection: { readiness: "unavailable", readinessDetail: "This judge source is not in the current registry." },
    }
    : undefined;
  const optionChoices = choices.length
    ? unknownSelected ? [unknownSelected, ...choices] : choices
    : unknownSelected && unknownSelected.id !== FALLBACK_CHOICE.id ? [unknownSelected, FALLBACK_CHOICE] : [FALLBACK_CHOICE];
  const model = value.model ?? selected?.model ?? unknownSelected?.model ?? "";
  const effort = value.reasoningEffort ?? selected?.effort ?? FALLBACK_CHOICE.effort;
  const selectionKey = JSON.stringify([sourceValue, model, sourceValue === "codex" ? effort : null, reloadToken]);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ source: sourceValue, model });
    if (sourceValue === "codex" && effort) query.set("reasoningEffort", effort);
    // Custom IDs update as they are typed; only check the settled selection.
    const timer = setTimeout(() => {
      fetch(`/api/judges?${query}`, { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error(`Judge selection could not be checked (HTTP ${response.status}).`);
          const body = await response.json();
          if (!["ready", "unavailable", "forbidden", "unknown"].includes(body.selection?.readiness)) throw new Error("Judge selection returned an invalid readiness response.");
          if (!controller.signal.aborted) setCheckedSelection({ ...body.selection, key: selectionKey });
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted) setCheckedSelection({ key: selectionKey, readiness: "error", readinessDetail: cause instanceof Error ? cause.message : "Judge selection could not be checked." });
        });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [sourceValue, model, effort, selectionKey, reloadToken]);
  const currentCheck = checkedSelection?.key === selectionKey ? checkedSelection : null;
  const sourceReadiness = currentCheck?.readiness;
  const readiness: JudgeReadiness["readiness"] = loadState === "checking" || (loadState === "ready" && !currentCheck)
    ? "checking"
    : loadState === "error"
      ? "error"
      : sourceReadiness === "error" ? "error" : sourceReadiness === "ready"
        ? "ready"
        : "unavailable";
  const detail = readiness === "checking"
    ? "Checking judge readiness…"
    : loadState === "error"
      ? loadError ?? "Judge readiness could not be checked."
      : currentCheck?.readinessDetail ?? unknownSelected?.selection.readinessDetail ?? "This judge source is unavailable.";
  const statusLabel = readiness === "ready" ? "Ready" : readiness === "checking" ? "Checking" : readiness === "error" ? "Error" : "Unavailable";
  const statusTone = readiness === "ready" ? "text-ok" : readiness === "error" ? "text-err" : readiness === "unavailable" ? "text-warn" : "text-fg-dim";
  const reasoningOptions = models.find((entry) => entry.id === model)?.reasoningEfforts ?? CODEX_REASONING_EFFORTS;

  function selectModel(next?: string) {
    const nextModel = next ?? selected?.model ?? FALLBACK_CHOICE.model;
    const supported = models.find((entry) => entry.id === nextModel)?.reasoningEfforts;
    let nextEffort = effort;
    if (supported?.length && !supported.includes(nextEffort ?? "high")) nextEffort = supported.includes("high") ? "high" : supported[0];
    onChange({ ...value, source: sourceValue, model: nextModel, reasoningEffort: sourceValue === "codex" ? nextEffort : null });
  }

  useEffect(() => {
    onReadinessChange?.({ readiness, detail });
  }, [detail, onReadinessChange, readiness]);

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <label className="block min-w-0 text-[11px] uppercase tracking-[0.12em] text-fg-muted" htmlFor={`${idPrefix}-source`}>
          Judge source
          <select id={`${idPrefix}-source`} value={sourceValue} onChange={(event) => { const choice = choices.find((item) => item.id === event.target.value); onChange({ ...value, source: event.target.value, model: choice?.model ?? "", reasoningEffort: choice?.effort ?? null }); }} className="mt-1.5 min-h-11 min-w-0 w-full rounded-md border border-bd bg-bg px-3 text-sm outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent">
            {optionChoices.map((choice) => <option key={choice.id} value={choice.id}>{choice.label} · {choice.id}</option>)}
          </select>
        </label>
        <div className="min-w-0">
          <label className="block text-[11px] uppercase tracking-[0.12em] text-fg-muted" htmlFor={`${idPrefix}-model`}>Judge model</label>
          <div className="mt-1.5"><ModelPicker id={`${idPrefix}-model`} label="Judge model" value={model} harness={sourceValue} onModelsLoaded={handleModelsLoaded} defaultLabel="Source default" defaultDescription={`Use ${selected?.model ?? FALLBACK_CHOICE.model}`} onChange={selectModel} /></div>
        </div>
      </div>
      {sourceValue === "codex" && <label className="block w-full max-w-sm text-[11px] uppercase tracking-[0.12em] text-fg-muted" htmlFor={`${idPrefix}-effort`}>
        Reasoning effort
        <select id={`${idPrefix}-effort`} value={effort ?? "high"} onChange={(event) => onChange({ ...value, reasoningEffort: event.target.value })} className="mt-1.5 min-h-11 w-full rounded-md border border-bd bg-bg px-3 text-sm mono outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent">
          {Array.from(new Set([...reasoningOptions, ...(effort ? [effort] : [])])).map((level) => <option key={level} value={level}>{level}{!reasoningOptions.includes(level) ? " (unsupported)" : ""}</option>)}
        </select>
      </label>}
      <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] ${statusTone}`} role={readiness === "error" ? "alert" : "status"} aria-live="polite" data-judge-readiness={readiness}>
        <span className="font-medium">{statusLabel}</span>
        <span className="min-w-0 break-words">· {detail}</span>
        {(readiness === "error" || readiness === "unavailable") && (
          <button
            type="button"
            onClick={() => setReloadToken((token) => token + 1)}
            disabled={loadState === "checking"}
            aria-label="Retry judge readiness check"
            className="inline-flex min-h-9 items-center gap-1 rounded-md border border-current/30 px-2 py-1 font-medium hover:bg-bg-elev focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          >
            <RefreshCw className="size-3" /> Retry
          </button>
        )}
      </div>
      {error && <div role="alert" className="text-[11px] text-err">{error}</div>}
    </div>
  );
}
