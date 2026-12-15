import { familyFromId, isValidModelId, type ModelInfo } from "./models";

const CATALOG_URL = "https://openrouter.ai/api/v1/models";
let cache: { models: ModelInfo[]; at: number } | undefined;
let pending: Promise<ModelInfo[]> | undefined;

/** Only synchronous text-output models work with the judge's HTTP transport. */
export function parseOpenRouterModels(data: unknown): ModelInfo[] {
  if (!data || typeof data !== "object" || !Array.isArray((data as any).data)) throw new Error("Invalid OpenRouter model catalog");
  const found = new Map<string, ModelInfo>();
  for (const entry of (data as any).data) {
    if (!entry || !isValidModelId(entry.id) || entry.id.endsWith(":batch")) continue;
    const input = entry.architecture?.input_modalities;
    const output = entry.architecture?.output_modalities;
    if (!Array.isArray(input) || !input.includes("text") || !Array.isArray(output) || !output.includes("text")) continue;
    found.set(entry.id, {
      id: entry.id, label: typeof entry.name === "string" ? entry.name : entry.id,
      family: familyFromId(entry.id), source: "catalog",
      contextWindow: typeof entry.context_length === "number" ? entry.context_length : undefined,
      capabilities: { visionInput: input.includes("image"), visualCodeOutput: null },
    });
  }
  if (!found.size) throw new Error("OpenRouter returned no text models");
  return [...found.values()];
}

/** Public metadata only: no credentials, completions, or paid requests. */
export async function discoverOpenRouterModels(refresh = false): Promise<ModelInfo[]> {
  if (!refresh && cache && Date.now() - cache.at < 60_000) return cache.models;
  if (pending) return pending;
  pending = (async () => {
    const response = await fetch(CATALOG_URL, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error(`OpenRouter model catalog HTTP ${response.status}`);
    const models = parseOpenRouterModels(await response.json());
    cache = { models, at: Date.now() };
    return models;
  })();
  try { return await pending; } finally { pending = undefined; }
}
