"use client";
import {identityColor} from "@/lib/identity-color";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRedactedShow } from "@/lib/use-redaction";
import { compactDisplayPath } from "@/lib/redaction";
import clsx from "clsx";
import { Check, ChevronDown, Loader2, Search, Terminal, RefreshCw, AlertCircle, CheckCircle2 } from "lucide-react";
import type { DiscoveredHarness } from "@/lib/adapters/discover";
import { describeHarnessFailure } from "@/lib/adapters/diagnostics";
import { cachedFetch, invalidateCache } from "@/lib/cached-fetch";
import { useSearchablePicker } from "./useSearchablePicker";

interface Props {
  id?: string;
  label?: string;
  value?: string;
  onChange: (harness: string | undefined) => void;
  /** Fires on every successful discovery load (initial and re-probe) so the
   *  parent can validate against the same data the picker shows, instead of
   *  holding its own copy that goes stale after a re-probe. */
  onDiscovered?: (data: { harnesses: DiscoveredHarness[]; defaultHarness: string }) => void;
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  available: { label: "installed", cls: "bg-ok/10 text-ok" },
  not_found: { label: "missing", cls: "bg-fg-dim/10 text-fg-dim" },
  error: { label: "error", cls: "bg-err/10 text-err" },
};

export default function HarnessPicker({ id, label, value, onChange, onDiscovered }: Props) {
  const [harnesses, setHarnesses] = useState<DiscoveredHarness[]>([]);
  const [defaultHarness, setDefaultHarness] = useState<string>("");
  const { open, query, setQuery, close, toggle, onKeyDown, listId, triggerRef, searchRef, listRef, placement } = useSearchablePicker(id, 384);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  function load(refresh = false) {
    const request = ++requestId.current;
    setLoading(true);
    setError(null);
    const url = `/api/harnesses${refresh ? "?refresh=1" : ""}`;
    if (refresh) invalidateCache(url);
    cachedFetch<{ harnesses: DiscoveredHarness[]; defaultHarness?: string }>(url)
      .then((d) => {
        if (request !== requestId.current) return;
        setHarnesses(d.harnesses || []);
        setDefaultHarness(d.defaultHarness || "");
        onDiscovered?.({ harnesses: d.harnesses || [], defaultHarness: d.defaultHarness || "" });
      })
      .catch(() => {
        if (request !== requestId.current) return;
        setHarnesses([]);
        setDefaultHarness("");
        setError("Harness discovery failed. Refresh the probe before launching a run.");
        // The parent must not treat an unresolved discovery request as a safe
        // default. An empty successful-shaped result makes that state explicit
        // and keeps the Start button blocked until a retry succeeds.
        onDiscovered?.({ harnesses: [], defaultHarness: "" });
      })
      .finally(() => { if (request === requestId.current) setLoading(false); });
  }

  // Mount-only initial probe; re-probe is user-driven via the refresh button.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(false); }, []);

  const filtered = harnesses.filter((h) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return h.id.toLowerCase().includes(q) || h.label.toLowerCase().includes(q);
  });

  const selected = harnesses.find((h) => h.id === value);
  const usingDefault = !value;
  const paths = useMemo(() => harnesses.flatMap(h => [h.bin, h.detail, h.version]), [harnesses]);
  const { show, redact } = useRedactedShow(paths);
  const version = show(selected?.version);

  return (
    <div className="relative min-w-0 max-w-full" onKeyDown={onKeyDown}>
      <button
        id={id}
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        className="min-h-11 w-full flex items-center justify-between gap-2 rounded-md border border-bd bg-bg px-3 py-2 text-sm outline-none hover:bg-bg-elev focus:border-accent focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-left">
          <span className="flex min-w-0 items-center gap-2">
            <Terminal className="size-4 text-fg-muted shrink-0" />
            {loading && <Loader2 className="size-3.5 animate-spin text-fg-dim" />}
            <span className={clsx("min-w-0 [overflow-wrap:anywhere]", usingDefault && "text-fg-muted")}>
              {selected && <i className="inline-block size-2.5 mr-2 rounded-sm" style={{background:identityColor(selected.id)}}/>}
              {selected ? selected.label : value || `Default${defaultHarness ? ` (${defaultHarness})` : ""}`}
            </span>
          </span>
          {version && (
            <span title={version} className="hidden min-w-0 max-w-[min(9rem,100%)] truncate text-[10px] text-fg-dim mono px-1.5 py-0.5 rounded bg-bg-elev sm:inline">{version}</span>
          )}
          {selected && STATUS_BADGE[selected.status] && (
            <span className={clsx("text-[9px] uppercase tracking-[0.12em] mono px-1.5 py-0.5 rounded shrink-0", STATUS_BADGE[selected.status].cls)}>
              {STATUS_BADGE[selected.status].label}
            </span>
          )}
        </span>
        <ChevronDown className="size-3.5 text-fg-dim shrink-0" />
      </button>

      {open && (
        <>
          <div aria-hidden="true" className="fixed inset-0 z-10" onClick={close} />
          <div className={clsx("absolute z-20 w-full bg-bg-subtle border border-bd rounded-md shadow-xl overflow-y-auto overscroll-contain", !placement.scrollTogether && "flex flex-col", placement.above ? "bottom-full mb-1" : "top-full mt-1")} style={{ maxHeight: placement.maxHeight }}>
            <div className="p-[6px] border-b border-bd-subtle flex items-center gap-2">
              <div className="flex min-w-0 items-center gap-2 px-2 py-0.5 rounded-md bg-bg border border-bd-subtle flex-1">
                <Search className="size-3 text-fg-dim" />
                <input
                  autoFocus
                  ref={searchRef}
                  aria-label="Search harnesses"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search harnesses…"
                  className="min-h-[44px] min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-fg-dim focus-visible:ring-2 focus-visible:ring-accent"
                />
              </div>
              <button
                type="button"
                aria-label="Refresh harness discovery"
                title="Re-probe PATH"
                onClick={() => load(true)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md hover:bg-bg-elev text-fg-muted"
              >
                <RefreshCw className={clsx("size-3.5", loading && "animate-spin")} />
              </button>
            </div>
            <div ref={listRef} id={listId} role="listbox" aria-label={label ? `${label} options` : "Harness options"} className="overflow-y-auto flex-1">
              <button
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={usingDefault}
                onClick={() => { onChange(undefined); close(); }}
                className={clsx(
                      "min-h-10 w-full flex items-center justify-between px-3 py-2 text-left hover:bg-bg-elev focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent",
                  usingDefault && "bg-accent/10"
                )}
              >
                <div>
                  <div className="text-sm">Default{defaultHarness ? ` (${defaultHarness})` : ""}</div>
                  <div className="text-[10px] text-fg-dim">Use the default harness adapter</div>
                </div>
                {usingDefault && <Check className="size-3.5 text-accent-soft" />}
              </button>
              {filtered.map((h) => {
                const disabled = h.status === "not_found";
                const badge = STATUS_BADGE[h.status];
                const diagnostic = h.status !== "available" ? describeHarnessFailure(h) : null;
                return (
                  <button
                    key={h.id}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={value === h.id}
                    disabled={disabled}
                    title={disabled ? (show(h.detail) || "Binary not found on PATH — install it or set the env override.") : undefined}
                    onClick={() => { if (!disabled) { onChange(h.id); close(); } }}
                    className={clsx(
                      "min-h-10 w-full flex items-center flex-wrap justify-between gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent",
                      disabled ? "opacity-50 cursor-not-allowed" : "hover:bg-bg-elev",
                      value === h.id && "bg-accent/10"
                    )}
                  >
                    <div className="min-w-0 flex-[1_1_9rem] [overflow-wrap:anywhere]">
                      <div className="text-sm flex items-center gap-1.5">
                        {h.status === "available" ? <CheckCircle2 className="size-3 text-ok shrink-0" /> : null}
                        {h.status === "error" ? <AlertCircle className="size-3 text-err shrink-0" /> : null}
                        <i className="size-2.5 shrink-0 rounded-sm" style={{background:identityColor(h.id)}}/><span>{h.label}</span>
                      </div>
                      <div className="text-[10px] text-fg-dim mono truncate">
                        {h.id} · {h.bin ? show(compactDisplayPath(h.bin, redact)) : "not on PATH"}
                        {h.version ? ` · ${show(h.version)}` : ""}
                      </div>
                      {diagnostic && (
                        <div className={clsx("text-[10px] mt-0.5", diagnostic.level === "error" ? "text-err" : "text-fg-dim")}>
                          {show(diagnostic.title)}: {show(diagnostic.message)}
                        </div>
                      )}
                    </div>
                    {badge && (
                      <span className={clsx("text-[9px] uppercase tracking-[0.12em] mono px-1.5 py-0.5 rounded shrink-0", badge.cls)}>
                        {badge.label}
                      </span>
                    )}
                    {value === h.id && <Check className="size-3.5 text-accent-soft shrink-0" />}
                  </button>
                );
              })}
              {filtered.length === 0 && (
                <div className="px-3 py-6 text-center text-xs text-fg-muted">No harnesses found.</div>
              )}
            </div>
            <div className="p-2 border-t border-bd-subtle">
              <input
                aria-label="Custom harness id"
                value={value || ""}
                onChange={(e) => onChange(e.target.value || undefined)}
                placeholder="Custom harness id…"
                className="min-h-10 w-full rounded border border-bd-subtle bg-bg px-2 py-1.5 text-xs mono outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent"
              />
            </div>
          </div>
        </>
      )}
      {error && <div role="alert" className="mt-1.5 text-[10px] leading-4 text-err">{error}</div>}
    </div>
  );
}
