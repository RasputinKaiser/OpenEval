import type { HarnessDescriptorInput } from "./adapters/schema";

/** Published IDs checked against provider docs and the local Codex catalog. */
export const MODEL_CATALOG_VERIFIED_AT = "2026-12-10";
export const DEFAULT_CODEX_JUDGE_MODEL = "gpt-6-luna";
export const DEFAULT_CODEX_JUDGE_EFFORT = "high";
export const DEFAULT_OPENROUTER_JUDGE_MODEL = "openrouter/free";
export const DEFAULT_JUDGE_INPUT = {
  source: "codex", model: DEFAULT_CODEX_JUDGE_MODEL, reasoningEffort: DEFAULT_CODEX_JUDGE_EFFORT,
};

type ModelAlias = NonNullable<NonNullable<HarnessDescriptorInput["models"]>["aliases"]>[number];
const vision = { visionInput: true, visualCodeOutput: true };
export const CODEX_REASONING_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const codexUltrafastEfforts = [...CODEX_REASONING_EFFORTS, "ultra"];

// Source: https://developers.openai.com/api/docs/models
// Codex's context/effort limits come from its local catalog, not API limits.
export const CURRENT_CODEX_MODELS: ModelAlias[] = [
  { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", family: "openai", reasoningEfforts: [...codexUltrafastEfforts,"persistent"], capabilities: vision },
  { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", family: "openai", reasoningEfforts: codexUltrafastEfforts, capabilities: vision },
  { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", family: "openai", reasoningEfforts: codexUltrafastEfforts, capabilities: vision },
  { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", family: "openai", reasoningEfforts: codexUltrafastEfforts, capabilities: vision },
  { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", family: "openai", reasoningEfforts: CODEX_REASONING_EFFORTS, capabilities: vision },
  { id: "gpt-6-astra", label: "GPT-6 Astra", family: "openai", reasoningEfforts: CODEX_REASONING_EFFORTS, capabilities: vision },
  { id: "gpt-6-sol", label: "GPT-6 Sol", family: "openai", reasoningEfforts: CODEX_REASONING_EFFORTS, capabilities: vision },
  { id: "gpt-6-luna", label: "GPT-6 Luna", family: "openai", reasoningEfforts: CODEX_REASONING_EFFORTS, capabilities: vision },
];

// Sources: https://platform.claude.com/docs/en/models/overview
// https://code.claude.com/docs/en/model-config (including minimum CLI versions).
export const CURRENT_CLAUDE_MODELS: ModelAlias[] = [
  { id: "fable", label: "Fable (provider alias)", family: "fable", capabilities: vision },
  { id: "opus", label: "Opus (provider alias)", family: "opus", capabilities: vision },
  { id: "sonnet", label: "Sonnet (provider alias)", family: "sonnet", capabilities: vision },
  { id: "sonnet[1m]", label: "Sonnet 1M (provider alias)", family: "sonnet", capabilities: vision },
  { id: "haiku", label: "Haiku (provider alias)", family: "haiku", capabilities: vision },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", family: "fable", minCliVersion: "2.1.321", contextWindow: 1_000_000, capabilities: vision },
  { id: "claude-fable-5-1", label: "Claude Fable 5.1", family: "fable", minCliVersion: "2.1.257", contextWindow: 1_000_000, capabilities: vision },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", family: "opus", minCliVersion: "2.1.280", contextWindow: 1_000_000, capabilities: vision },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", family: "sonnet", minCliVersion: "2.1.284", contextWindow: 1_000_000, capabilities: vision },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", family: "haiku", minCliVersion: "2.1.293", contextWindow: 1_000_000, capabilities: vision },
];

interface ModelReadinessMetadata {
  id: string;
  reasoningEfforts?: string[];
  minCliVersion?: string;
}

export function modelReadinessProblem(model: ModelReadinessMetadata | undefined, effort: string | null, cliVersion?: string | null): string | undefined {
  if (effort && model?.reasoningEfforts?.length && !model.reasoningEfforts.includes(effort)) {
    return `${model.id} does not support reasoning effort ${effort}; choose ${model.reasoningEfforts.join(", ")}`;
  }
  const observed = cliVersion?.match(/\b(\d+)\.(\d+)\.(\d+)\b/);
  if (model?.minCliVersion && observed) {
    const current = observed.slice(1).map(Number);
    const minimum = model.minCliVersion.split(".").map(Number);
    for (let i = 0; i < 3; i++) {
      if (current[i] > minimum[i]) break;
      if (current[i] < minimum[i]) return `${model.id} requires CLI ${model.minCliVersion} or later; installed ${observed[0]}`;
    }
  }
  return undefined;
}
