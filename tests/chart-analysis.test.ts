import test from "node:test";
import assert from "node:assert/strict";
import { plotCoordinate, histogram, inRange, logDomain, parseChartSelection, sampleEvenly, selectionParams } from "../lib/chart-analysis";

test("display coordinates agree across browser and server precision", () => {
  assert.equal(plotCoordinate(260.4038064328329), plotCoordinate(260.40380643283294));
  assert.equal(plotCoordinate(3.7902929905823965), 3.79);
  for (let i = 0; i <= 100; i++) {
    const exact = Math.log10(1 + i * .09) * 100;
    const shown = plotCoordinate(exact);
    assert.ok(Math.abs(shown - exact) <= 0.000501);
    assert.equal(shown, Number(shown.toPrecision(6)));
  }
});

test("chart selections roundtrip without consuming unrelated page filters", () => {
  const selection = { fromMs: 100, toMs: 1000, source: "codex", model: "org/model", metric: "tokens" as const, min: 1000, max: 10000 };
  const params = selectionParams(selection, new URLSearchParams("q=existing&section=models"));
  assert.equal(params.get("q"), "existing");
  assert.deepEqual(parseChartSelection(params), { selection });
  assert.equal(selectionParams({}, params).toString(), "q=existing&section=models");
});

test("invalid and ambiguous analytical selections fail closed", () => {
  for (const query of ["vizFrom=NaN", "vizFrom=50&vizTo=50", "vizFrom=-1", "vizHour=24", "vizWeekday=7", "vizMin=4", "vizMetric=duration&vizMin=5&vizMax=2", "vizMetric=cost", "vizOutcome=unknown", "vizSource=%00secret", "vizCostSource=missing"]) {
    assert.ok(parseChartSelection(new URLSearchParams(query)).error, query);
  }
});

test("sampling covers the entire chronological interval deterministically", () => {
  const points = Array.from({ length: 10000 }, (_, i) => i);
  const sampled = sampleEvenly(points, 400);
  assert.equal(sampled.length, 400);
  assert.equal(sampled[0], 0);
  assert.equal(sampled[399], 9999);
  assert.equal(new Set(sampled).size, 400);
  assert.deepEqual(sampled, sampleEvenly(points, 400));
  assert.deepEqual(sampleEvenly([], 400), []);
  assert.deepEqual(sampleEvenly([1], 400), [1]);
});

test("histogram bounds and drilldown conserve every finite nonnegative value", () => {
  const values = [0, 1, 999, 1000, 9999, 10000, 1e9, NaN, -1, Infinity];
  const result = histogram(values, "tokens");
  assert.equal(result.eligible, 7);
  assert.equal(result.missing, 3);
  assert.equal(result.bins.reduce((n, bin) => n + bin.count, 0), 7);
  for (const bin of result.bins) assert.equal(values.filter((v) => v >= 0 && inRange(v, bin.min, bin.max)).length, bin.count);
});

test("log domain includes extreme and singleton costs without clamping", () => {
  const domain = logDomain([1e-8, 1000000, 0, NaN, Infinity])!;
  assert.equal(domain.min, -8);
  assert.equal(domain.max, 6);
  assert.ok(domain.ticks.length <= 6);
  const one = logDomain([1])!;
  assert.ok(one.min < 0 && one.max > 0);
  assert.equal(logDomain([0, -1, NaN]), null);
});


test("saved comparison ranges cannot escape the current parent date selection", async () => {
  const { dateRangeWithinSelection } = await import("../lib/chart-analysis");
  const parent = { fromMs: 100, toMs: 300 };
  assert.equal(dateRangeWithinSelection({ fromMs: 100, toMs: 200 }, parent), true);
  assert.equal(dateRangeWithinSelection({ fromMs: 200, toMs: 300 }, parent), true);
  assert.equal(dateRangeWithinSelection({ fromMs: 99, toMs: 200 }, parent), false);
  assert.equal(dateRangeWithinSelection({ fromMs: 200, toMs: 301 }, parent), false);
  assert.equal(dateRangeWithinSelection({ toMs: 200 }, parent), false);
  assert.equal(dateRangeWithinSelection({ fromMs: 200 }, parent), false);
  assert.equal(dateRangeWithinSelection({ fromMs: 0, toMs: 500 }, {}), true);
  assert.equal(dateRangeWithinSelection({ fromMs: 100 }, { fromMs: 100 }), true);
});
