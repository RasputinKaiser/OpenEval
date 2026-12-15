"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
export default function ObservationRefresh({ at }: { at: number }) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setFailed(false);
    fetch("/api/history/observation", { cache: "no-store", signal: c.signal })
      .then(async (r) => {
        if (!r.ok || !(await r.json()).generatedAtMs) throw Error();
        if (!c.signal.aborted) router.refresh();
      })
      .catch(() => {
        if (!c.signal.aborted) setFailed(true);
      });
    return () => c.abort();
  }, [router, attempt]);
  const date = new Date(at).toISOString();
  return (
    <div className="mb-5 flex flex-wrap gap-2 items-center text-sm text-fg-muted">
      <time dateTime={date}>
        Saved {date.slice(0, 16).replace("T", " ")} UTC
      </time>
      <span role="status">
        {failed ? "Refresh incomplete." : "Checking for changes…"}
      </span>
      {failed && (
        <button
          className="min-h-11 text-accent-soft underline"
          onClick={() => setAttempt((n) => n + 1)}
        >
          Retry
        </button>
      )}
    </div>
  );
}
