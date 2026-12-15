import { useEffect, useRef } from "react";

export function useVisibilityPoll(
  callback: (signal: AbortSignal) => void | Promise<void>,
  intervalMs: number,
  deps: unknown[] = [],
  enabled: boolean = true,
) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;
  const previousRef = useRef<{ enabled: boolean; deps: unknown[] }>({ enabled: false, deps: [] });

  useEffect(() => {
    // Cancellation belongs to this effect, not a ref that a replacement
    // effect can reset while the previous request is still settling.
    const controller = new AbortController();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    const previous = previousRef.current;
    const immediate = !previous.enabled || previous.deps.length !== deps.length || deps.some((value, index) => !Object.is(value, previous.deps[index]));
    previousRef.current = { enabled, deps: [...deps] };

    function scheduleNext() {
      if (cancelled || !enabled) return;
      timer = setTimeout(poll, intervalMs);
    }

    async function poll() {
      if (cancelled || !enabled) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (inFlight) return;
      inFlight = true;
      try {
        await callbackRef.current(controller.signal);
      } catch {
        // swallow — poller errors are non-fatal
      } finally {
        inFlight = false;
        if (!cancelled && enabled) scheduleNext();
      }
    }

    // Changing only the interval (including retry backoff) schedules a wait;
    // it must not immediately make another failed request.
    if (enabled) { if (immediate) void poll(); else scheduleNext(); }

    function onVisibilityChange() {
      if (document.visibilityState === "visible" && !cancelled && enabled) {
        if (timer) clearTimeout(timer);
        poll();
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      controller.abort();
      if (inFlight) previousRef.current.enabled = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, enabled, ...deps]);
}
