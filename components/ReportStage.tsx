"use client";
import {
  useEffect,
  useRef,
  useState,
  startTransition,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

// Keep section anchors and titles addressable. Expand nearby charts and lists
// before they reach the viewport, or synchronously for keyboard and print.
export default function ReportStage({
  children,
  label,
  height,
}: {
  children: ReactNode;
  label: string;
  height: number;
}) {
  const [ready, set] = useState(false),
    anchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ready) return;
    const el = anchor.current;
    if (!el || !("IntersectionObserver" in window)) {
      set(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((x) => x.isIntersecting)) {
          observer.disconnect();
          startTransition(() => set(true));
        }
      },
      { rootMargin: "750px 0px" },
    );
    observer.observe(el);
    const print = () => flushSync(() => set(true));
    window.addEventListener("beforeprint", print);
    return () => {
      observer.disconnect();
      window.removeEventListener("beforeprint", print);
    };
  }, [ready]);
  if (ready) return <>{children}</>;
  return (
    <div ref={anchor} className="report-stage" style={{ minHeight: height }}>
      <button type="button" onFocus={() => set(true)} onClick={() => set(true)}>
        Show {label} ↓
      </button>
    </div>
  );
}

export function useReportRows(initial: number) {
  const state = useState(initial);
  const expand = state[1];
  useEffect(() => {
    const reveal = () => startTransition(() => expand(Infinity));
    const id = window.setTimeout(reveal, 180);
    const print = () => flushSync(() => expand(Infinity));
    window.addEventListener("beforeprint", print);
    return () => {
      clearTimeout(id);
      window.removeEventListener("beforeprint", print);
    };
  }, [expand]);
  return state;
}
