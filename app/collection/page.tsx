import {refreshRates} from "@/lib/refresh-rates";
import { quickDashboard } from "@/lib/collection/quick-dashboard";
import CollectionLibrary from "./CollectionLibrary";
import CollectionClient from "@/components/CollectionClient";
import type { AllSourcesResult } from "@/lib/collection/aggregate";
import type { RollupReport } from "@/lib/collection/rollup";

export const dynamic = "force-dynamic";
const INITIAL_COLLECTION_SESSION_LIMIT = 80;

export default async function CollectionPage({ searchParams }: { searchParams?: Promise<{ q?: string; legacy?:string; view?:string }> }) {
  void refreshRates();
  const legacy=(await searchParams)?.legacy==="1";
  if((await searchParams)?.view==="library") return <CollectionLibrary key={String(legacy)} legacy={legacy}/>;
  const q = (await searchParams)?.q?.trim() || undefined;
  let data: AllSourcesResult;
  let error: string | undefined;
  let rollup: RollupReport | undefined;
  try {
    const {rollup:summary,...aggregate}=await quickDashboard(legacy);
    data={...aggregate,sessions:aggregate.sessions.slice(0, INITIAL_COLLECTION_SESSION_LIMIT)};
    error=aggregate.refreshError;
    rollup=summary;
  } catch {
    return (
      <main className="mx-auto max-w-6xl p-6">
        <h1 className="text-2xl font-semibold">Collection</h1>
        <p role="alert" className="my-4">The scan failed and no saved report is available. Session totals are unknown.</p>
        <a className="underline" href={legacy ? "/collection?legacy=1" : "/collection"}>Retry Collection</a>
      </main>
    );
  }
  return <CollectionClient legacy={legacy} key={String(legacy)} initialData={data} error={error} initialQuery={q} rollup={rollup} />;
}
