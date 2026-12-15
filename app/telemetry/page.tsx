import TelemetryClient from "@/components/TelemetryClient";
import { startupReport } from "@/lib/collection/saved-telemetry";
import { telemetryQuery } from "@/lib/collection/session-telemetry";

export const dynamic = "force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<Record<string,string | string[] | undefined>> }) {
  const query = telemetryQuery.safeParse(await searchParams);
  return <TelemetryClient initial={query.success && !(await searchParams).generation ? startupReport(query.data) : null} />;
}
