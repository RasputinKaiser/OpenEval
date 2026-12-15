"use client";
import { useEffect, useState } from "react";
import type { lab } from "@/lib/atlas/lab";
import {
  parseResearch,
  researchUrl,
  type ResearchSelection,
} from "./research-routes";
import { investigate } from "./reading-library";
import { PanelsTopLeft } from "lucide-react";

export function useResearchRoute<M extends string>(
  modes: Record<M, unknown>,
  fallback: M,
) {
  const [p, set] = useState<ResearchSelection & { lens: M }>();
  useEffect(() => {
    const load = () => {
      if (location.hash !== "#main")
        set(parseResearch(location.hash, modes, fallback));
    };
    set(parseResearch(location.hash, modes, fallback));
    window.addEventListener("hashchange", load);
    return () => window.removeEventListener("hashchange", load);
  }, [modes, fallback]);
  return p;
}

// A null result means loading. A failed request is undefined. The key guard
// prevents stale evidence rendering while a new project selection loads.
export function useEvidence<T=ReturnType<typeof lab>>(query: string, attempt = 0) {
  const [result, put] = useState<{
    key: string;
    data?: T;
  }>();
  const key = attempt + "/" + query;
  useEffect(() => {
    if (!query) return;
    const ctrl = new AbortController();
    fetch("/api/atlas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: query,
      signal: ctrl.signal,
    })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data) => {
        if (!ctrl.signal.aborted) put({ key, data });
      })
      .catch(() => {
        if (!ctrl.signal.aborted) put({ key });
      });
    return () => ctrl.abort();
  }, [query, key]);
  return result?.key === key ? result.data : null;
}
export function useResearch(p: ResearchSelection) {
  const [attempt, set] = useState(0);
  const data = useEvidence(
    JSON.stringify({ ...p, peerFile: undefined, view: "lab" }),
    attempt,
  );
  return { data, retry: () => set((n) => n + 1) };
}
export function ResearchError({
  retry,
  reset,
}: {
  retry: () => void;
  reset: string;
}) {
  return (
    <p className="history-problem" role="alert">
      Couldn’t load the selected evidence. <button onClick={retry}>Retry</button>{" "}
      <a href={reset}>Reset selection</a>
    </p>
  );
}
export function ResearchViews({
  selection: p = {},
  current,
}: {
  selection?: ResearchSelection;
  current: string;
}) {
  const { group, repoId, feature, fileRef, symbol, asOf, instant } = p;
  const views = [
    [
      "investigate",
      "Investigate",
      investigate(
        "",
        feature || symbol || fileRef?.split("/").at(-1),
        group,
        repoId,
      ),
    ],
    [
      "inventions",
      "Feature history",
      researchUrl(
        { lens: "rebuild", asOf, instant, group, repoId, feature, fileRef },
        "inventions",
      ),
    ],
    [
      "chronicle",
      "Development replay",
      researchUrl(
        {
          lens: "replay", asOf, instant,
          group,
          repoId,
          fileRef,
          feature,
          symbol,
          fileQuery:
            p.fileQuery ||
            (fileRef && fileRef.length <= 160 ? fileRef : undefined),
        },
        "chronicle",
      ),
    ],
    [
      "lab",
      "Source history",
      researchUrl(
        {
          lens: fileRef ? "git" : "find", asOf, instant,
          group,
          repoId,
          fileRef,
          symbol,
          feature,
          fileQuery: p.fileQuery,
          rev: fileRef ? p.rev : undefined,
          line: fileRef ? p.line : undefined,
        },
        "lab",
      ),
    ],
  ];
  return (
    <div
      className="research-views history-links"
      role="navigation"
      aria-label="Related research views"
    >
      {views.map(([id, label, href]) => (
        <a
          key={id}
          href={
            current === id ? (p.lens ? researchUrl(p, id) : undefined) : href
          }
          aria-current={current === id ? "page" : undefined}
        >
          {id === "investigate" && <PanelsTopLeft size={14} />}
          {current === id && id === "inventions" ? "Invention atlas" : label}
        </a>
      ))}
    </div>
  );
}
