import TelemetryClient from "@/components/TelemetryClient";
import { startupReport } from "@/lib/collection/saved-telemetry";
import { telemetryQuery } from "@/lib/collection/session-telemetry";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<Record<string,string | string[] | undefined>> }) {
  const params = await searchParams;
  const query = telemetryQuery.safeParse(params);
  return <TelemetryClient initial={query.success && !params.generation ? startupReport(query.data) : null} />;
}
