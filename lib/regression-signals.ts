import type {ComparisonRow} from "./comparison";

export function regressionSignals(rows:ComparisonRow[]) {
  let slower=0, timed=0, higher=0, priced=0, moreTurns=0, counted=0;
  const cases=new Map<string,[Set<string>,Set<string>]>();
  const matched=rows.filter(row=>row.outcome!=="excluded" && !row.exclusion && row.a.length===1 && row.b.length===1);
  for (const row of matched) {
    const a=row.a[0], b=row.b[0];
    if (a.durationMs!=null && b.durationMs!=null) {timed++; if (b.durationMs>a.durationMs) slower++;}
    if (a.cost!=null && b.cost!=null && a.costSource && a.costSource===b.costSource) {priced++; if (b.cost>a.cost) higher++;}
    if (a.turns!=null && b.turns!=null) {counted++; if (b.turns>a.turns) moreTurns++;}
    const outcomes=cases.get(row.caseId) ?? [new Set<string>(),new Set<string>()];
    outcomes[0].add(a.status);
    outcomes[1].add(b.status);
    cases.set(row.caseId,outcomes);
  }
  const mixed=[...cases].filter(([,pair])=>pair.some(statuses=>statuses.has("passed") && statuses.has("failed"))).map(([id])=>id);
  return {slower,timed,higher,priced,moreTurns,counted,mixed,matched:matched.length};
}
