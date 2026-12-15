import { useSyncExternalStore } from "react";

// One validated snapshot per mounted list. Explicit reads before mutations
// still consult storage so a pending cross-tab notification can't hide edits.
export function browserList<T, Index = undefined>(
  key: string,
  validate: (value: unknown) => T[],
  event: string,
  index?: (rows: T[]) => Index,
) {
  const empty = {
    rows: [] as T[],
    ready: false,
    error: false,
    index: undefined as Index | undefined,
  };
  let current = empty;
  const listeners = new Set<() => void>();
  const read = () => validate(JSON.parse(localStorage.getItem(key) ?? "[]"));
  function refresh() {
    try {
      const rows = read();
      current = { rows, ready: true, error: false, index: index?.(rows) };
    } catch {
      current = { ...empty, ready: true, error: true };
    }
    listeners.forEach((notify) => notify());
  }
  function changed(e: StorageEvent) {
    if (e.key === key || e.key === null) refresh();
  }
  function subscribe(notify: () => void) {
    if (!listeners.size) {
      window.addEventListener("storage", changed);
      window.addEventListener(event, refresh);
      refresh();
    }
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
      if (listeners.size === 0) {
        window.removeEventListener("storage", changed);
        window.removeEventListener(event, refresh);
        current = empty;
      }
    };
  }
  function write(input: T[]) {
    const rows = validate(input);
    localStorage.setItem(key, JSON.stringify(rows));
    if (typeof window !== "undefined") window.dispatchEvent(new Event(event));
    return rows;
  }
  const getSnapshot = () => current;
  function useRows() {
    return useSyncExternalStore(subscribe, getSnapshot, () => empty);
  }
  return { read, write, useRows, subscribe, getSnapshot };
}
