import { notFound } from "next/navigation";
import { getRunCaseByCaseId } from "@/lib/db";
import CaseDetailClient from "@/components/CaseDetailClient";
import EvaluateNav from "@/components/EvaluateNav";

export const dynamic = "force-dynamic";

export default async function Page(props: { params: Promise<{ id: string; caseId: string }> }) {
  const params = await props.params;
  const rc = getRunCaseByCaseId(params.id, params.caseId);
  if (!rc) notFound();
  return (
    <main className="p-8 max-w-5xl mx-auto">
      <EvaluateNav />
      <CaseDetailClient runId={params.id} caseId={params.caseId} initial={rc} />
    </main>
  );
}
