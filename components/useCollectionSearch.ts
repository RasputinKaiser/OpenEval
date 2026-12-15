import { useCallback, useEffect, useRef, useState } from "react";
import type { FtsHit } from "@/lib/live-cache";

const SEARCH_DEBOUNCE_MS = 300;
export const SEARCH_LIMIT = 50;

// The URL owns the submitted query, including after Next restores a cached
// page. Local keystrokes only re-render the search field and its results.
function syncQueryUrl(query: string) {
  const url = new URL(window.location.href);
  if (query) url.searchParams.set("q", query);
  else url.searchParams.delete("q");
  if (url.href !== location.href) window.history.replaceState(null, "", url);
}

interface SearchResponse {
  query: string;
  hits?: FtsHit[];
  error?: string;
}

interface IndexState {
  status: string;
  progress?: { total: number; remaining: number };
  error?: string;
}

export function useCollectionSearch(query: string, legacy: boolean, active: boolean) {
  const [draft, setDraft] = useState(query);
  const [result, setResult] = useState<SearchResponse>();
  const [retry, refresh] = useState(0);
  const [index, setIndex] = useState<IndexState>({status: "idle"});
  const request = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => setDraft(query), [query]);
  useEffect(() => {
    if (!active || query === draft.trim()) return;
    const t = window.setTimeout(() => syncQueryUrl(draft.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [draft, active, query]);

  useEffect(() => {
    setResult(undefined);
    if (!query || !active) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      q: query, limit: String(SEARCH_LIMIT + 1), coverage: "skip", legacy: legacy ? "1" : "0",
    });
    fetch("/api/collection/search?" + params, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error();
        const { hits } = await response.json();
        if (!Array.isArray(hits)) throw Error();
        if (!controller.signal.aborted) setResult({query, hits});
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({query, error: "Couldn’t search the saved excerpts."});
      });
    return () => controller.abort();
  }, [active, query, legacy, retry]);

  const monitorIndex = useCallback(async function monitorIndex(action?: "start" | "stop", following = false) {
    clearTimeout(timer.current);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    if (action) setIndex({status: action === "stop" ? "stopping" : "running"});
    try {
      const res = await fetch("/api/collection/search/background", {
        signal: controller.signal, cache: "no-store",
        ...(action && { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({action}) }),
      });
      if (!res.ok) throw Error();
      const { status, progress } = await res.json();
      if (controller.signal.aborted) return;
      setIndex({status, progress});
      if (status === "running" || status === "stopping") {
        timer.current = setTimeout(() => void monitorIndex(undefined, true), 1000);
      } else if (following || action) {
        // Recheck the CURRENT query even after a stopped or partial pass.
        refresh(n => n + 1);
      }
    } catch {
      if (!controller.signal.aborted) setIndex({status: "unknown", error: "Index status unavailable."});
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void monitorIndex();
    return () => {
      clearTimeout(timer.current);
      request.current?.abort();
    };
  }, [active, monitorIndex]);

  function submit(value: string) {
    const term = value.trim();
    setDraft(term);
    if (term === query && term) refresh(n => n + 1);
    syncQueryUrl(term);
  }
  const current = draft.trim() === query && result?.query === query ? result : undefined;
  return { draft, setDraft, submit, hits: current?.hits, error: current?.error, index, monitorIndex };
}
