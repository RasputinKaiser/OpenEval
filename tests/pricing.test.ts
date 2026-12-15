// Pin the compiled-tier assertions: never let a developer-machine snapshot
// (data/openrouter-pricing.json) change which tier answers these lookups.
process.env.OPENEVAL_DISABLE_PRICING_SNAPSHOT = "1";

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { displayModelId, estimateCostUsd, rateForModel, rateForModelInfo, pricingProvenanceDate, PRICING_LIST_DATE, DEFAULT_RATE } from "../lib/pricing";

test("rateForModel returns OpenRouter-sourced rates for known models", () => {
  assert.equal(rateForModel("claude-opus-4-8")?.output, 25);
  assert.equal(rateForModel("claude-sonnet-5")?.input, 2);
  assert.equal(rateForModel("claude-sonnet-4-6")?.input, 3);
  assert.equal(rateForModel("claude-fable-5")?.output, 50);
  assert.equal(rateForModel("claude-haiku-4-5")?.input, 1);
  assert.equal(rateForModel("gpt-5.5")?.output, 30);
  assert.equal(rateForModel("gpt-6-luna")?.output, 0.5);
  assert.equal(rateForModel("gpt-5-codex")?.input, 1.25);
  assert.equal(rateForModel("/data/models/hf/zai-org__GLM-5.2-FP8")?.input, 0.007);
  assert.equal(rateForModel("deepseek-ai/deepseek-v4-pro")?.output, 1.5228);
});

test("current Codex and Claude Code IDs resolve to their OpenRouter list rates offline", () => {
  assert.equal(rateForModelInfo("gpt-6.3-astra")?.confidence,"listed");
  assert.deepEqual(rateForModel("openai/gpt-6.3-astra"),{input:8,output:40,cacheRead:0.4,cacheWrite:10});
  assert.deepEqual(rateForModel("gpt-6.2-astra"), { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 });
  assert.deepEqual(rateForModel("gpt-6.2-sol"), { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 });
  assert.deepEqual(rateForModel("gpt-6.1-terra"), { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25 });
  assert.deepEqual(rateForModel("gpt-6-luna"), { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 });
  assert.deepEqual(rateForModel("claude-fable-5-2"), { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 });
  assert.deepEqual(rateForModel("claude-opus-5-5"), { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 });
  assert.equal(rateForModelInfo("claude-sonnet-5-5")?.sourceModel, "anthropic/claude-sonnet-5.5");
  assert.equal(rateForModelInfo("claude-haiku-5-5")?.sourceModel, "anthropic/claude-haiku-5.5");
  assert.equal(rateForModelInfo("fable")?.confidence, "family");
  assert.equal(rateForModelInfo("fable")?.sourceModel, "anthropic/claude-fable-5.2");
});

test("rateForModelInfo falls back to DEFAULT for unknown named models, null for empty", () => {
  const unknown = rateForModelInfo("some-unknown-model");
  assert.equal(unknown?.exact, false);
  assert.deepEqual(unknown?.rate, DEFAULT_RATE);
  assert.equal(rateForModelInfo("<synthetic>"), null);
  assert.equal(rateForModelInfo("claude-opus-4-8")?.exact, true);
  assert.equal(rateForModelInfo(null), null);
  assert.equal(rateForModelInfo("  "), null);
});

test("estimateCostUsd applies per-token-class rates (OpenRouter Opus 5/25)", () => {
  // 100k input @5 + 50k output @25 = 0.5 + 1.25 = 1.75
  assert.equal(estimateCostUsd("claude-opus-4-8", { input: 100_000, output: 50_000 }), 1.75);
  // 1M cacheRead @0.5 + 1M cacheWrite @6.25 = 0.5 + 6.25
  assert.equal(
    estimateCostUsd("claude-opus-4-8", { input: 0, output: 0, cacheRead: 1_000_000, cacheCreate: 1_000_000 }),
    6.75,
  );
});

test("estimateCostUsd guesstimates unknown models rather than returning $0", () => {
  // unknown model → DEFAULT_RATE (1/3), 1M input + 1M output = 1 + 3 = 4
  assert.equal(estimateCostUsd("some-unknown-model", { input: 1_000_000, output: 1_000_000 }), 4);
  // but a null/empty model can't be guessed
  assert.equal(estimateCostUsd(null, { input: 100, output: 100 }), null);
  assert.equal(estimateCostUsd("gpt-5.5", { input: 0, output: 0 }), null);
});

test("estimateCostUsd never returns a negative cost", () => {
  const c = estimateCostUsd("gpt-5.5", { input: -100, output: 50_000 });
  assert.ok(c !== null && c >= 0);
});

test("pricing resolves the listed model instead of a broad GPT or Claude family guess", () => {
  assert.deepEqual(rateForModel("gpt-5.4"), { input: 2.5, output: 15, cacheRead: 0.25, cacheWrite: 2.5 });
  assert.deepEqual(rateForModel("gpt-5.4-mini"), { input: 0.75, output: 4.5, cacheRead: 0.075, cacheWrite: 0.75 });
  assert.deepEqual(rateForModel("gpt-5-codex"), { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 });
  assert.deepEqual(rateForModel("gpt-5.6-luna"), { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.25 });
  assert.deepEqual(rateForModel("gpt-5.6-terra"), { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 2.5 });
  assert.deepEqual(rateForModel("claude-sonnet-4-6"), { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 });
  assert.deepEqual(rateForModel("z-ai/glm-5.2"), { input: 0.007, output: 5.8, cacheRead: 0.006, cacheWrite: 0.007 });
  assert.equal(estimateCostUsd("gpt-5.4", { input: 1_000_000, output: 1_000_000 }), 17.5);
});

test("pricing reports listed, family-mapped, and fallback rate provenance", () => {
  const listed = rateForModelInfo("gpt-5.4");
  assert.equal(listed?.confidence, "listed");
  assert.equal(listed?.sourceModel, "openai/gpt-5.4");

  const family = rateForModelInfo("/data/models/hf/zai-org__GLM-5.2-FP8");
  assert.equal(family?.confidence, "family");
  assert.equal(family?.sourceModel, "z-ai/glm-5.2");

  const fallback = rateForModelInfo("some-unknown-model");
  assert.equal(fallback?.confidence, "fallback");
  assert.equal(fallback?.exact, false);
});

test("memoized repeat lookups return identical results", () => {
  const first = rateForModelInfo("claude-opus-4-8");
  const second = rateForModelInfo("claude-opus-4-8");
  assert.deepEqual(second, first);
  assert.deepEqual(second, {
    rate: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
    exact: true,
    confidence: "listed",
    sourceModel: "anthropic/claude-opus-4.8",
  });

  const familyFirst = rateForModelInfo("/data/models/hf/zai-org__GLM-5.2-FP8");
  assert.deepEqual(rateForModelInfo("/data/models/hf/zai-org__GLM-5.2-FP8"), familyFirst);
  assert.equal(familyFirst?.confidence, "family");

  // Unknown-model fallback is unchanged and stable across repeat lookups.
  const unknownFirst = rateForModelInfo("some-unknown-model");
  const unknownSecond = rateForModelInfo("some-unknown-model");
  assert.deepEqual(unknownSecond, unknownFirst);
  assert.deepEqual(unknownSecond?.rate, DEFAULT_RATE);
  assert.equal(unknownSecond?.confidence, "fallback");

  // Placeholder/null inputs stay unpriced on repeat calls too.
  assert.equal(rateForModelInfo("<synthetic>"), null);
  assert.equal(rateForModelInfo("<synthetic>"), null);
  assert.equal(rateForModelInfo(null), null);
});

test("displayModelId removes host-specific model paths without inventing a different model", () => {
  assert.equal(displayModelId("/data/models/hf/zai-org__GLM-5.2-FP8"), "hf:zai-org/glm-5.2-fp8");
  assert.equal(displayModelId("gpt-5.6-luna"), "gpt-5.6-luna");
});

test("OpenRouter catalog rates resolve before the compiled list, including $0 free tiers", async () => {
  const catalog = await import("../lib/pricing-catalog");
  // $0 free tier: a real list price, so a listed-rate estimate at $0.
  catalog.setOpenRouterCatalogForTests([
    { id: "acme/tiny-free:free", pricing: { prompt: 0, completion: 0, input_cache_read: 0, input_cache_write: 0 } },
    { id: "acme/tiny", pricing: { prompt: 0.0000002, completion: 0.00000115, input_cache_read: 0.00000002, input_cache_write: 0.0000002 } },
    { id: "vendor/leafmatch", pricing: { prompt: 0.000000132, completion: 0.000000528 } },
    { id: "acme/ambiguous", pricing: { prompt: 0.000001, completion: 0.000002 } },
    { id: "vendor/ambiguous", pricing: { prompt: 0.000002, completion: 0.000004 } },
    { id: "acme/sentinel-router", pricing: { prompt: -1, completion: -1 } },
  ]);
  try {
    const free = rateForModelInfo("acme/tiny-free:free");
    assert.equal(free?.confidence, "listed");
    assert.equal(free?.exact, true);
    assert.deepEqual(free?.rate, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    // Free-tier estimate at real usage is exactly $0, not null.
    assert.equal(estimateCostUsd("acme/tiny-free:free", { input: 1_000_000, output: 500_000 }), 0);

    // A delisted free variant can use a flagged estimate from the paid base.
    const paidViaFree = rateForModelInfo("acme/tiny:free");
    assert.equal(paidViaFree?.confidence, "family");
    // 0.2e-6 * 1e6 crosses binary-float representation; compare with epsilon.
    assert.ok(Math.abs((paidViaFree?.rate.input ?? 0) - 0.2) < 1e-12);
    assert.ok(Math.abs((paidViaFree?.rate.output ?? 0) - 1.15) < 1e-12);

    // hf: prefix strips before lookup.
    assert.equal(rateForModelInfo("hf:acme/tiny")?.confidence, "listed");

    // Bare leaf matches vendor/<leaf> when unambiguous.
    const leaf = rateForModelInfo("leafmatch");
    assert.equal(leaf?.confidence, "listed");
    assert.equal(leaf?.sourceModel, "vendor/leafmatch");
    assert.equal(rateForModelInfo("ambiguous")?.confidence, "fallback");
    assert.equal(rateForModelInfo("another-vendor/leafmatch")?.confidence, "fallback");
    assert.equal(rateForModelInfo("acme/tiny-free")?.confidence, "fallback");
    assert.equal(rateForModelInfo("acme/tiny:batch")?.confidence, "fallback");

    // Negative sentinel rates (openrouter/auto-style dynamic pricing) are
    // rejected at parse time — pricing with them produced a -$1.2M estimate.
    assert.equal(rateForModelInfo("acme/sentinel-router")?.confidence, "fallback");

    // Unknown ids still fall back honestly.
    assert.equal(rateForModelInfo("totally-unknown-model")?.confidence, "fallback");
  } finally {
    catalog.clearOpenRouterCatalogForTests();
  }
});

test("catalog hit beats the compiled list when both define an id", async () => {
  const catalog = await import("../lib/pricing-catalog");
  catalog.setOpenRouterCatalogForTests([
    { id: "openai/gpt-5.5", pricing: { prompt: 0.0000042, completion: 0.000021 } },
  ]);
  try {
    const info = rateForModelInfo("gpt-5.5");
    assert.equal(info?.confidence, "listed");
    assert.equal(info?.sourceModel, "openai/gpt-5.5");
    // 4.2/M and 21/M from the live catalog, not the compiled 5/30.
    assert.ok(Math.abs((info?.rate.input ?? 0) - 4.2) < 1e-12);
    assert.ok(Math.abs((info?.rate.output ?? 0) - 21) < 1e-12);
  } finally {
    catalog.clearOpenRouterCatalogForTests();
  }
});

test("snapshot rates respect freshness and reject missing or negative price fields", async () => {
  const catalog = await import("../lib/pricing-catalog");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openeval-pricing-"));
  const previousRoot = process.env.OPENEVAL_DATA_ROOT;
  const models = [
    { id: "openai/gpt-6-luna", pricing: { prompt: "0.000001", completion: "0.000002" } },
    { id: "other/free", pricing: { prompt: "0", completion: 0 } },
    { id: "other/incomplete", pricing: { prompt: null, completion: "" } },
    { id: "other/missing-cache", pricing: { prompt: "0.000001", completion: "0.000002", input_cache_read: null, input_cache_write: -1 } },
  ];
  function installSnapshot(fetchedAt: string) {
    fs.writeFileSync(path.join(dir, "openrouter-pricing.json"), JSON.stringify({ fetchedAt, models }));
    catalog.clearOpenRouterCatalogForTests();
  }
  process.env.OPENEVAL_DATA_ROOT = dir;
  delete process.env.OPENEVAL_DISABLE_PRICING_SNAPSHOT;
  try {
    installSnapshot("2026-12-09T17:00:00Z");
    assert.equal(pricingProvenanceDate(), PRICING_LIST_DATE);
    assert.equal(rateForModel("gpt-6-luna")?.input, 0.1);
    assert.equal(rateForModel("other/free")?.input, 0);
    assert.equal(rateForModelInfo("other/incomplete")?.confidence, "fallback");
    const { cacheRead, ...rate } = rateForModel("other/missing-cache")!;
    assert.deepEqual(rate, { input: 1, output: 2, cacheWrite: 1 });
    assert.ok(Math.abs(cacheRead - 0.1) < 1e-12);
    installSnapshot("2026-12-11T17:00:00Z");
    assert.equal(pricingProvenanceDate(), "2026-12-11");
    assert.equal(rateForModel("gpt-6-luna")?.input, 1);
  } finally {
    if (previousRoot === undefined) delete process.env.OPENEVAL_DATA_ROOT;
    else process.env.OPENEVAL_DATA_ROOT = previousRoot;
    process.env.OPENEVAL_DISABLE_PRICING_SNAPSHOT = "1";
    catalog.clearOpenRouterCatalogForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a released model replaces its memoized fallback on catalog replacement without a restart",async()=>{
  const catalog=await import("../lib/pricing-catalog");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"openeval-catalog-hot-"));
  const prior=process.env.OPENEVAL_DATA_ROOT;
  const disabled=process.env.OPENEVAL_DISABLE_PRICING_SNAPSHOT;
  try{
    process.env.OPENEVAL_DATA_ROOT=root;
    delete process.env.OPENEVAL_DISABLE_PRICING_SNAPSHOT;
    catalog.clearOpenRouterCatalogForTests();
    assert.equal(rateForModelInfo("new-lab/just-released")?.confidence,"fallback");
    fs.mkdirSync(path.join(root,"data"));
    const file=path.join(root,"data","openrouter-pricing.json");
    fs.writeFileSync(file,JSON.stringify({fetchedAt:new Date().toISOString(),models:[{id:"new-lab/just-released",pricing:{prompt:"0.000002",completion:"0.000009"}}]}));
    catalog.reloadPricingSnapshot(true);
    assert.equal(rateForModelInfo("new-lab/just-released")?.confidence,"listed");
    assert.equal(rateForModel("just-released")?.input,2);
    fs.writeFileSync(file,"invalid");
    catalog.reloadPricingSnapshot(true);
    assert.equal(rateForModelInfo("new-lab/just-released")?.confidence,"listed");
  }finally{
    if(prior===undefined)delete process.env.OPENEVAL_DATA_ROOT;else process.env.OPENEVAL_DATA_ROOT=prior;
    if(disabled===undefined)delete process.env.OPENEVAL_DISABLE_PRICING_SNAPSHOT;else process.env.OPENEVAL_DISABLE_PRICING_SNAPSHOT=disabled;
    catalog.clearOpenRouterCatalogForTests();
    fs.rmSync(root,{recursive:true,force:true});
  }
});
