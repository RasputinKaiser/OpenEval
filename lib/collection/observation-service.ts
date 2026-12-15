import { dashboardKey } from "./dashboard";
import type { Observation } from "../dashboard-observation";
import { persistCheckpoint, restoreCheckpoint } from "../live/checkpoint-store";
import { projectionWorker } from "./projection-worker";
import { foreground } from "../history-scheduler";

const host = globalThis as typeof globalThis & {
  oeObservation?: { key: string; promise: Promise<Observation>; until: number };
};
const scope = () => "dashboard-timeline-v1:" + dashboardKey(true);
export function usableObservation(
  x: Observation | undefined,
  now = Date.now(),
) {
  return !!(
    x?.timeline &&
    x.collection &&
    !x.collection.partial &&
    !x.collection.coveragePartial &&
    !x.collection.inventoryPartial &&
    !x.collectionError &&
    !x.timelineError &&
    x.at <= now &&
    now - x.at < 86400000
  );
}
export function reconcileObservation() {
  const key = scope(),
    now = Date.now(),
    current = host.oeObservation;
  if (current?.key === key && current.until > now) return current.promise;
  const job = {
    key,
    until: Infinity,
    promise: foreground(() => projectionWorker<Observation>("observation"))
      .then((value) => {
        if (scope() !== key) throw Error("History scope changed");
        if (usableObservation(value))
          persistCheckpoint(key, value, "observation");
        job.until = Date.now() + 30000;
        const timer = setTimeout(() => {
          if (host.oeObservation === job) delete host.oeObservation;
        }, 30000);
        timer.unref();
        return value;
      })
      .catch((err) => {
        if (host.oeObservation === job) delete host.oeObservation;
        throw err;
      }),
  };
  host.oeObservation = job;
  return job.promise;
}
export async function observationLanding(): Promise<
  Observation & { saved: boolean }
> {
  try {
    const key = scope(),
      current = host.oeObservation;
    if (
      current?.key === key &&
      current.until !== Infinity &&
      current.until > Date.now()
    )
      return { ...(await current.promise), saved: false };
    const prior = restoreCheckpoint(key, "observation") as
      Observation | undefined;
    if (prior && usableObservation(prior)) return { ...prior, saved: true };
    return { ...(await reconcileObservation()), saved: false };
  } catch {
    return {
      at: 0,
      activity: [],
      collection: null,
      timeline: null,
      collectionError: "Collection scan unavailable.",
      timelineError: "Timeline unavailable.",
      saved: false,
    };
  }
}
