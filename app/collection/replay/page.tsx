import { redirect } from "next/navigation";
import Link from "next/link";
import ReplayClient from "@/components/replay/ReplayClient";
import { canonicalReplayReference } from "@/lib/replay/service";
export const dynamic = "force-dynamic";
export default async function ReplayPage({ searchParams }: { searchParams: Promise<{ sourceId?: string; sessionId?: string; file?: string; pathHint?: string }> }) {
  const p = await searchParams;
  if (!p.sourceId || !p.sessionId) {
    let ref;
    try { ref = canonicalReplayReference(p.sourceId ?? "", p.sessionId ?? "", p.file ?? p.pathHint); } catch { /* show recoverable entry state */ }
    if (ref) redirect(`/collection/replay?sourceId=${encodeURIComponent(ref.sourceId)}&sessionId=${encodeURIComponent(ref.sessionId)}`);
    return <div className="p-6"><h1 className="text-xl font-semibold">Session replay</h1><p className="my-4 text-fg-muted">Choose a discovered session from Collection or Live to replay its recorded evidence.</p><Link href="/collection" className="text-accent-soft underline">Open Collection</Link></div>;
  }
  return <ReplayClient sourceId={p.sourceId} sessionId={p.sessionId} />;
}
