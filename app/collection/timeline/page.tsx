import TimelineClient from "@/components/TimelineClient";
import { observationLanding } from "@/lib/collection/observation-service";

export const dynamic = "force-dynamic";
export default async function TimelinePage() {
  const { timeline, saved, timelineError } = await observationLanding();
  if (!timeline)
    return (
      <section className="p-6">
        <h1 className="text-2xl font-semibold">Timeline</h1>
        <p role="alert" className="my-4">
          {timelineError || "No report is available."}
        </p>
        <a className="underline" href="/collection/timeline">
          Retry Timeline
        </a>
      </section>
    );
  const snapshot = { ...timeline, stale: timeline.stale || saved };
  return (
    <TimelineClient
      data={{
        ...timeline,
        generatedAtMs: snapshot.generatedAtMs,
        stale: snapshot.stale,
        refreshing: snapshot.refreshing,
        refreshError: snapshot.refreshError,
      }}
    />
  );
}
