import { useEffect, useRef, useState } from "react";
import type { FtsHit } from "@/lib/live-cache";

const SEARCH_DEBOUNCE_MS = 400;
export const SEARCH_LIMIT = 50;

/** Keep `?q=` in the address bar so a search survives reload/share — without a Next re-render. */
function syncQueryUrl(query: string) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (query) url.searchParams.set("q", query);
  else url.searchParams.delete("q");
  window.history.replaceState(null, "", url);
}

export function useCollectionSearch(
  initialQuery: string | undefined,
  legacy: boolean,
  setErr: (error: string | undefined) => void,
) {
  const [q, setQ] = useState(initialQuery ?? "");
  const [hits, setHits] = useState<FtsHit[] | null>(null);
  const ranInitial = useRef(false);
  // Last query actually sent — the debounce effect only fires on real changes.
  const lastSearched = useRef(initialQuery?.trim() ?? "");
  // Monotonic request id: responses that lost the race are dropped, so hits
  // always match the newest query (and a cleared box can't resurrect results).
  const searchSeq = useRef(0);
  const searchRequest = useRef<AbortController | null>(null);
  const indexRequest = useRef<AbortController | null>(null);
  const [hitQuery, setHitQuery] = useState("");
  const currentQuery = useRef(q);
  currentQuery.current = q;
  useEffect(
    () => () => {
      ranInitial.current = false;
      searchRequest.current?.abort();
      indexRequest.current?.abort();
    },
    [],
  );

  // A ?q= handoff (e.g. from the dashboard search box) runs immediately.
  useEffect(() => {
    if (
      initialQuery &&
      (!ranInitial.current || initialQuery !== lastSearched.current)
    ) {
      setQ(initialQuery);
      ranInitial.current = true;
      void runSearch(initialQuery);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);
  const [searching, setSearching] = useState(false);

  // Debounced search-as-you-type: no submit needed; the query is mirrored into
  // `?q=` so a found search survives reload and can be shared. The guard is
  // re-checked when the timer fires so a manual submit inside the debounce
  // window doesn't double-fire the same search.
  useEffect(() => {
    const query = q.trim();
    if (query === lastSearched.current) return;
    const t = setTimeout(() => {
      if (query !== lastSearched.current) void runSearch(query);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const [indexInfo, setIndexInfo] = useState<{
    indexedFiles: number;
    totalFiles: number;
  } | null>(null);
  const [indexStatus, setIndexStatus] = useState("idle");
  const indexing = indexStatus === "running" || indexStatus === "stopping";

  async function runSearch(rawQuery: string) {
    const query = rawQuery.trim();
    searchRequest.current?.abort();
    const seq = ++searchSeq.current; // also invalidates any in-flight response
    if (!query) {
      lastSearched.current = "";
      syncQueryUrl("");
      setHits(null);
      setSearching(false);
      return;
    }
    lastSearched.current = query;
    syncQueryUrl(query);
    setSearching(true);
    const controller = new AbortController();
    searchRequest.current = controller;
    try {
      const res = await fetch(
        `/api/collection/search?q=${encodeURIComponent(query)}&limit=${SEARCH_LIMIT}&coverage=skip&legacy=${legacy ? 1 : 0}`,
        { signal: controller.signal },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      if (seq !== searchSeq.current || controller.signal.aborted) return; // a newer search superseded this one
      setHits(d.hits);
      setHitQuery(query);
      setErr(undefined);
    } catch (e) {
      if (seq !== searchSeq.current || controller.signal.aborted) return;
      lastSearched.current = ""; // failed — let the debounce retry the same query
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      if (seq === searchSeq.current) setSearching(false);
    }
  }

  const indexTimer = useRef<ReturnType<typeof setTimeout>>();
  const observedJob = useRef(false);
  async function monitorIndex(action?: "start" | "stop") {
    clearTimeout(indexTimer.current);
    indexRequest.current?.abort();
    const controller = new AbortController();
    indexRequest.current = controller;
    if (action) {
      setErr(undefined);
      setIndexStatus(action === "stop" ? "stopping" : "running");
    }
    try {
      const res = await fetch("/api/collection/search/background", {
        signal: controller.signal,
        cache: "no-store",
        ...(action
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action }),
            }
          : {}),
      });
      if (!res.ok) throw new Error("Cannot read background indexing progress.");
      const { status, progress } = await res.json();
      if (controller.signal.aborted) return;
      setIndexStatus(status);
      if (progress)
        setIndexInfo({
          indexedFiles: progress.total - progress.remaining,
          totalFiles: progress.total,
        });
      if (status === "running" || status === "stopping") {
        observedJob.current = true;
        indexTimer.current = setTimeout(() => void monitorIndex(), 1000);
      } else if (status === "low-space") {
        setErr(
          "Indexing paused below 2 GiB free. Check Settings for storage usage and resume when space is available.",
        );
      } else if (status === "failed" || status === "partial") {
        setErr(
          "Some files could not be indexed. Retry to resume from the saved index.",
        );
      } else if (
        status === "complete" &&
        observedJob.current &&
        currentQuery.current.trim()
      ) {
        await runSearch(currentQuery.current);
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setIndexStatus("failed");
        setErr(e instanceof Error ? e.message : String(e));
      }
    }
  }
  useEffect(() => {
    void monitorIndex();
    return () => {
      clearTimeout(indexTimer.current);
      indexRequest.current?.abort();
    };
    // One observer per mounted page. The worker continues when navigating away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    q,
    setQ,
    hits,
    hitQuery,
    searching,
    indexInfo,
    indexStatus,
    indexing,
    runSearch,
    monitorIndex,
  };
}
