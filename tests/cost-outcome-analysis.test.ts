import test from "node:test";
import assert from "node:assert/strict";
import { costOutcomeSummary, costLogDomain, readableCostOutcomePoints } from "../lib/cost-outcome-analysis";
const points = Array.from({ length: 12 }, (_, i) => ({ c: i + 1, o: i < 6 ? 0.2 : 0.8, p: "judged", methodKey: "one-method" }));
test("cost summary withholds pooled instruments, unknown methods, thin cohorts and tied costs", () => {
  assert.deepEqual(costOutcomeSummary(points), { low: 0.2, high: 0.8, lowN: 6, highN: 6 });
  assert.equal(costOutcomeSummary(points.map((p, i) => ({ ...p, methodKey: i % 2 ? "other" : p.methodKey }))), null);
  assert.equal(costOutcomeSummary(points.map((p) => ({ ...p, methodKey: undefined }))), null);
  assert.equal(costOutcomeSummary(points.map((p, i) => ({ ...p, p: i % 2 ? "heuristic" : "judged" }))), null);
  assert.equal(costOutcomeSummary(points.slice(0, 9)), null);
  assert.equal(costOutcomeSummary(points.map((p) => ({ ...p, c: 1 }))), null);
});
test("cost axis includes actual tiny and large costs and rejects invalid logarithmic points", () => {
  const p = [{ c: 0.0001, o: 0, p: "heuristic" }, { c: 25000, o: 1, p: "heuristic" }];
  const domain = costLogDomain(p);
  assert.ok(domain.min <= -4); assert.ok(domain.max >= Math.log10(25000));
  assert.equal(readableCostOutcomePoints([...p, { c: 0, o: 1, p: "judged" }, { c: NaN, o: 0, p: "judged" }, { c: 2, o: 8, p: "judged" }]).length, 2);
});
