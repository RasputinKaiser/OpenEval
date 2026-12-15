"use client";
import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { originLabel, readerReturn, returnedResult } from "./history-destinations";
import { CornerUpLeft } from "lucide-react";
const key = "openeval.transcript-origin.v1";
// Arm the return only after a matching reader opened in this tab. It lives
// through client navigation, and won't hijack a later visit or a new tab.
let pendingResult: unknown;
export function takeReturnedResult(links: string[]) {
  const saved = pendingResult;
  pendingResult = undefined;
  return returnedResult(saved, location.pathname + location.search + location.hash, links);
}

// Tab-scoped. Never persist an excerpt, and never use an external return URL.
export function RememberRoute() {
  const path = usePathname();
  useEffect(() => {
    if (path !== "/collection/session" && path !== "/collection") pendingResult = undefined;
  }, [path]);
  useEffect(() => {
    function record(e: MouseEvent) {
      if (
        e.button ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        !(e.target instanceof Element)
      )
        return;
      const a = e.target.closest("a");
      if (
        !a ||
        a.target === "_blank" ||
        a.origin !== location.origin ||
        a.pathname !== "/collection/session"
      )
        return;
      const from = location.pathname + location.search + location.hash;
      if (!originLabel(from)) return;
      try {
        sessionStorage.setItem(
          key,
          JSON.stringify({ from, to: a.pathname + a.search, at: Date.now() }),
        );
      } catch {}
    }
    document.addEventListener("click", record, true);
    return () => document.removeEventListener("click", record, true);
  }, []);
  return null;
}
export default function TranscriptReturn({resolvedSessionId}: {resolvedSessionId?: string}) {
  const params = useSearchParams();
  const [link, set] = useState<ReturnType<typeof readerReturn>>();
  useEffect(() => {
    try {
      const route = JSON.parse(sessionStorage.getItem(key) ?? "null");
      const current = location.pathname + location.search;
      const origin = readerReturn(route, current);
      set(origin);
      pendingResult = origin?.label === "search results" ? route : undefined;
      // Old indexes often know the file but not the id. Bind the return
      // link to the resolved session so a later jump still knows its origin.
      if (origin && resolvedSessionId && route.to === current && !params.has("sessionId")) {
        sessionStorage.setItem(key, JSON.stringify({...route, resolvedSessionId}));
      }
    } catch {
      pendingResult = undefined;
      set(undefined);
    }
  }, [params, resolvedSessionId]);
  return <Link prefetch={false} href={link?.href ?? "/collection"} className="reader-return">
    <CornerUpLeft size={15} aria-hidden />
    Back to {link?.label ?? "Collection"}
  </Link>;
}
