"use client";
import { useEffect, useState } from "react";
import { originLabel } from "./history-destinations";
import { CornerUpLeft } from "lucide-react";
const key = "openeval.transcript-origin.v1";
// Tab-scoped. Never persist an excerpt, and never use an external return URL.
export function RememberRoute() {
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
export default function TranscriptReturn() {
  const [link, set] = useState<{ label: string; href: string }>();
  useEffect(() => {
    try {
      const { from, to, at } =
        JSON.parse(sessionStorage.getItem(key) ?? "null") ?? {};
      if (
        typeof from !== "string" ||
        to !== location.pathname + location.search ||
        !Number.isFinite(at) ||
        Date.now() - at > 12 * 3600000
      )
        return;
      const label = originLabel(from);
      if (label && label !== "Collection") set({ label, href: from });
    } catch {}
  }, []);
  return link ? (
    <a href={link.href} className="reader-return">
      <CornerUpLeft size={15} />
      Back to {link.label}
    </a>
  ) : null;
}
