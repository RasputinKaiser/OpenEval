import Link from "next/link";
import { Activity } from "lucide-react";
import { runHistory } from "@/lib/run-history";
import { countRuns, listRuns } from "@/lib/db";
import { loadCases } from "@/lib/cases";
import RunsClient from "@/components/RunsClient";
import PageHeader from "@/components/PageHeader";
import EvaluateNav from "@/components/EvaluateNav";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const history = runHistory(await searchParams);
  const filtered = history.q || history.status || history.caseId;
  // The ordinary landing page already has both its count and newest summary.
  const total = filtered ? countRuns() : history.total;
  const latest = !filtered && history.page === 1 && history.sort === "newest" ? history.runs[0] : listRuns(1)[0];
  const summary = latest?.summary;
  const cases = await loadCases();
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto">
      <PageHeader
        icon={Activity}
        title="Runs"
        subtitle={<>{total.toLocaleString("en-US")} {total === 1 ? "run" : "runs"} · {cases.length} cases in the library</>}
        actions={latest && <Link prefetch={false} href={"/runs/" + encodeURIComponent(latest.id)}
          className="flex min-h-11 min-w-0 flex-col justify-center text-sm text-accent-soft hover:underline [overflow-wrap:anywhere]">
          Latest · {latest.name?.trim() || "Open run"} →
          {summary && <span className="text-xs text-fg-muted tabular-nums">
            {summary.passed} passed · {summary.failed} failed · {summary.errored} errored
          </span>}
        </Link>}
      />
      <EvaluateNav />
      {total ? <RunsClient history={history}/> : (
        <section className="card px-4 py-8 text-center">
          <h2 className="font-semibold">No runs yet</h2>
          <p className="mt-2 text-sm text-fg-muted">Choose a case and a harness to record your first result.</p>
          <Link href="/runs/new" className="analysis-control mt-4">Set up a run →</Link>
        </section>
      )}
    </div>
  );
}
