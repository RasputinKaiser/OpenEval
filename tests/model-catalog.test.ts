import test from "node:test";
import assert from "node:assert/strict";
import { discoverModels, modelReadinessProblem, parseCodexModelCatalog } from "../lib/models";
import { discoverOpenRouterModels, parseOpenRouterModels } from "../lib/openrouter-models";
import { DEFAULT_JUDGE_INPUT } from "../lib/model-catalog";
import { makeJudgeSelection } from "../lib/grader/selection";
import { GET as getModels } from "../app/api/models/route";

test("current published models are offered without overwriting explicit historical judge choices", () => {
  const codex = discoverModels("codex");
  for (const id of ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6.1-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6-luna"]) assert.ok(codex.some((model) => model.id === id), id);
  const claude = discoverModels("claude-code");
  for (const id of ["fable", "claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]) assert.ok(claude.some((model) => model.id === id), id);
  assert.equal(claude.some((model) => model.id.startsWith("gpt-")), false);
  assert.equal(makeJudgeSelection({ resolution: "fallback" }).model, DEFAULT_JUDGE_INPUT.model);
  assert.equal(makeJudgeSelection({ source: "codex", model: "gpt-5.6-luna", resolution: "job" }).model, "gpt-5.6-luna");
});

test("Codex discovery excludes hidden and malformed entries and preserves host context and effort limits", () => {
  const models = parseCodexModelCatalog({ models: [
    { slug: "gpt-6-luna", display_name: "GPT-6 Luna", visibility: "list", context_window: 272000, max_context_window: 872000, supported_reasoning_levels: [{ effort: "low" }, { effort: "max" }] },
    { slug: "gpt-reserve", visibility: "hide" }, { slug: "bad\nmodel", visibility: "list" }, null,
  ] });
  assert.equal(models.length, 1);
  assert.equal(models[0].contextWindow, 272000);
  assert.deepEqual(models[0].reasoningEfforts, ["low", "max"]);
  assert.equal(models[0].capabilities.visionInput, null);
  assert.deepEqual(parseCodexModelCatalog(null), []);
});

test("judge readiness detects unsupported effort and Claude CLI versions with numeric comparisons", () => {
  const luna = { ...discoverModels("codex").find((model) => model.id === "gpt-6-luna")!, reasoningEfforts: ["low", "high", "max"] };
  assert.match(modelReadinessProblem(luna, "ultra") ?? "", /does not support reasoning effort ultra/);
  assert.equal(modelReadinessProblem(luna, "max"), undefined);
  const haiku = discoverModels("claude-code").find((model) => model.id === "claude-haiku-5-5");
  assert.match(modelReadinessProblem(haiku, null, "2.1.233 (Claude Code)") ?? "", /requires CLI 2.1.293/);
  for (const version of ["2.1.293", "2.1.1000", "2.2.0", "3.0.0"]) assert.equal(modelReadinessProblem(haiku, null, version), undefined);
  assert.equal(modelReadinessProblem(haiku, null, null), undefined);
  const fable = discoverModels("claude-code").find((model) => model.id === "claude-fable-5-2");
  assert.match(modelReadinessProblem(fable, null, "2.1.320") ?? "", /requires CLI 2.1.321/);
  assert.equal(modelReadinessProblem(fable, null, "2.1.321"), undefined);
});

function routerModel(id: string, input = ["text"], output = ["text"]) {
  return { id, name: id, context_length: 1000000, architecture: { input_modalities: input, output_modalities: output } };
}

test("OpenRouter discovery excludes batch and non-text transports, deduplicates IDs and reads declared vision", () => {
  const models = parseOpenRouterModels({ data: [
    routerModel("openai/gpt-6.1-sol", ["text", "image"]), routerModel("openai/gpt-6.1-sol"),
    routerModel("anthropic/claude-haiku-5.5", ["text", "image"]), routerModel("openai/gpt-6-luna:batch"),
    routerModel("image/generate", ["text"], ["image"]), routerModel("audio/transcribe", ["audio"]), null,
  ] });
  assert.deepEqual(models.map((model) => model.id), ["openai/gpt-6.1-sol", "anthropic/claude-haiku-5.5"]);
  assert.equal(models[1].capabilities.visionInput, true);
  assert.equal(models[1].family, "haiku");
  assert.throws(() => parseOpenRouterModels({}), /Invalid/);
  assert.throws(() => parseOpenRouterModels({ data: [] }), /no text models/);
});

test("OpenRouter API is source-scoped, refreshes public metadata and surfaces failure without a foreign catalog", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (url) => {
    assert.equal(url, "https://openrouter.ai/api/v1/models");
    calls++;
    return new Response(JSON.stringify({ data: [routerModel("openrouter/free"), routerModel("openai/gpt-6.1-sol")] }));
  }) as typeof fetch;
  try {
    const response = await getModels(new Request("http://localhost/api/models?harness=openrouter&refresh=1"));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.defaultModel, "openrouter/free");
    assert.deepEqual(body.models.map((model: { id: string }) => model.id), ["openrouter/free", "openai/gpt-6.1-sol"]);
    await discoverOpenRouterModels();
    assert.equal(calls, 1);
    globalThis.fetch = (async () => new Response("unavailable", { status: 503 })) as typeof fetch;
    await assert.rejects(discoverOpenRouterModels(true), /HTTP 503/);
  } finally { globalThis.fetch = originalFetch; }
});

test("model API leaves unknown defaults unset and supplies only the deterministic model for stub judges", async () => {
  const unknown = await (await getModels(new Request("http://localhost/api/models?harness=unknown"))).json();
  assert.deepEqual(unknown.models, []);
  assert.equal(unknown.defaultModel, null);
  const stub = await (await getModels(new Request("http://localhost/api/models?harness=stub"))).json();
  assert.deepEqual(stub.models.map((model: { id: string }) => model.id), ["deterministic-v1"]);
});
