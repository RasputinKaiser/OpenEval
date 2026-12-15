// A saved report can paint immediately. Once it's visible, join the server
// job once instead of downloading another full report on every timer tick.
export async function readHistory<T extends { refreshing?: boolean }>(
  endpoint: "/api/collection" | "/api/telemetry",
  params: URLSearchParams,
  signal: AbortSignal,
  mode: "saved" | "wait" | "rescan",
  publish: (report: T) => void,
  send = fetch,
): Promise<T> {
  const request = new URLSearchParams(params);
  request.delete("wait");
  request.delete("refresh");
  if (mode !== "saved") request.set("wait", "1");
  if (mode === "rescan") request.set("refresh", "1");

  async function read() {
    signal.throwIfAborted();
    const response = await send(endpoint + "?" + request, { signal, cache: "no-store" });
    const report = await response.json();
    signal.throwIfAborted();
    if (!response.ok) throw Error(report?.error || "Could not load history. Try again.");
    if (report.refreshing && request.has("wait"))
      throw Error("The scan is still running. Try Rescan again in a moment.");
    publish(report);
    return report as T;
  }

  const first = await read();
  if (!first.refreshing) return first;
  request.set("wait", "1");
  return read();
}
