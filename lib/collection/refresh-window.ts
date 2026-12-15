// The first reader starts reconciliation. Other readers of the same projection
// share it, including a user clicking Rescan while a refresh is underway.
export class RefreshWindow<T> {
  private entries = new Map<
    string,
    {
      pending?: Promise<T>;
      value?: T;
      landing?: T;
      until: number;
      failed?: boolean;
    }
  >();
  constructor(
    private ttl: number,
    private limit = 8,
    private metrics?: ReturnType<typeof import("./engine-status").counters>,
  ) {}
  async get(
    key: string,
    load: () => Promise<T>,
    saved: () => T | undefined,
    force = false,
    shareLanding = false,
    waitForFresh = false,
  ) {
    const m = this.metrics;
    if (m) m.reads++;
    let entry = this.entries.get(key);
    while (!entry) {
      if (this.entries.size >= Math.max(1, this.limit)) {
        const slots = [...this.entries];
        const evict = slots.find(([, v]) => !v.pending);
        if (!evict) {
          // Wait for a slot, then check the key again. Another subscriber
          // may have claimed the slot for precisely this filter.
          await Promise.race(slots.map(([, v]) => v.pending)).catch(() => {});
          entry = this.entries.get(key);
          continue;
        }
        this.entries.delete(evict[0]);
      }
      entry = { until: 0 };
      this.entries.set(key, entry);
    }
    if (!entry.pending && (force || Date.now() >= entry.until)) {
      const slot = entry;
      const start = performance.now();
      if (m) m.started++;
      slot.pending = Promise.resolve()
        .then(load)
        .then(
          (value) => {
            if (m) {
              m.completed++;
              m.lastMs = Math.round(performance.now() - start);
              m.lastAt = Date.now();
            }
            slot.landing = undefined;
            slot.value = value;
            slot.until = Date.now() + this.ttl;
            slot.failed = false;
            return value;
          },
          (err) => {
            if (m) m.failed++;
            slot.failed = true;
            slot.until = Date.now() + 5000;
            throw err;
          },
        )
        .finally(() => {
          slot.pending = undefined;
        });
      // A caller with a saved result need not await the detached job.
      void slot.pending.catch(() => {});
    } else if (m && entry.pending) m.joined++;
    if (waitForFresh && entry.pending) {
      try {
        return { value: await entry.pending, refreshing: false, failed: false };
      } catch (error) {
        // A rescan can fail after the browser has already displayed a saved
        // snapshot. Preserve that evidence and expose the failure for retry.
        const value = entry.value ?? (shareLanding ? (entry.landing ??= saved()) : saved());
        if (value === undefined) throw error;
        if (m) m.served++;
        return { value, refreshing: false, failed: true };
      }
    }
    // Concurrent readers share a single decrypted landing view.
    const value =
      entry.value ?? (shareLanding ? (entry.landing ??= saved()) : saved());
    if (m && value !== undefined) m.served++;
    if (value !== undefined)
      return {
        value,
        refreshing: !!entry.pending,
        failed: !!entry.failed && !entry.pending,
      };
    if (!entry.pending) throw Error("Refresh failed");
    return { value: await entry.pending, refreshing: false, failed: false };
  }
}
