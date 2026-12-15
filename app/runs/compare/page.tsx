import { getRun, listRuns, suggestComparisonRun } from "@/lib/db";
import { comparisonRun } from "@/lib/compare-runs";
import CompareClient from "@/components/CompareClient";

export const dynamic = "force-dynamic";

export default async function Page(props: { searchParams: Promise<{ a?: string; b?: string }> }) {
  const params = await props.searchParams;
  const runs = listRuns(50).map(comparisonRun);
  const a = typeof params.a === "string" ? params.a : undefined;
  const b = typeof params.b === "string" ? params.b : undefined;
  // An evidence link can outlive the latest 50 runs. Preserve both explicit
  // IDs, including unavailable ones, instead of silently substituting a run.
  for (const id of [a, b]) {
    if (!id || runs.some((r) => r.id === id)) continue;
    const run = getRun(id);
    if (run) runs.push(comparisonRun(run));
  }
  const target = a || b || runs[0]?.id;
  const candidates = runs.map((run) => run.id).filter((id) => id !== target);
  const suggestion = target && !(a && b) ? suggestComparisonRun(target, candidates) : undefined;
  return <CompareClient runs={runs} initialA={a || suggestion} initialB={b || (a ? suggestion : target)} />;
}
