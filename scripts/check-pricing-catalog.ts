import { listedPricingCatalog, PRICING_LIST_DATE, PRICING_SOURCE } from "../lib/pricing";
import { parseOpenRouterTokenRate } from "../lib/openrouter-rate-data.mjs";

async function main(): Promise<void> {
  const endpoint = "https://openrouter.ai/api/v1/models";
  const response = await fetch(endpoint, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Pricing catalog request failed: HTTP ${response.status}`);

  const payload = await response.json() as {
    data?: Array<{ id?: string; pricing?: Record<string, string | number | null | undefined> }>;
  };
  const liveById = new Map((payload.data ?? []).map((model) => [model.id, model]));
  const mismatches: string[] = [];
  const unverifiedDimensions: string[] = [];
  const historicalModels: string[] = [];
  let checked = 0;
  const fields = [
    ["input", "prompt"],
    ["output", "completion"],
    ["cacheRead", "input_cache_read"],
    ["cacheWrite", "input_cache_write"],
  ] as const;

  for (const entry of listedPricingCatalog()) {
    if (entry.historical) {
      historicalModels.push(entry.sourceModel);
      continue;
    }
    const live = liveById.get(entry.sourceModel);
    if (!live) {
      mismatches.push(`${entry.sourceModel}: missing from ${endpoint}`);
      continue;
    }
    checked++;
    for (const [rateField, apiField] of fields) {
      const raw = live.pricing?.[apiField];
      if (raw == null && (rateField === "cacheRead" || rateField === "cacheWrite")) {
        unverifiedDimensions.push(`${entry.sourceModel}.${apiField}`);
        continue;
      }
      const rate = parseOpenRouterTokenRate(raw);
      const expected = entry.rate[rateField];
      if (rate === undefined) {
        mismatches.push(`${entry.sourceModel}.${apiField}: missing or invalid live value (expected ${expected}/M)`);
        continue;
      }
      const actual = rate * 1_000_000;
      if (Math.abs(actual - expected) > 1e-9) mismatches.push(`${entry.sourceModel}.${apiField}: live ${actual}/M != local ${expected}/M`);
    }
  }

  if (mismatches.length > 0) {
    console.error(mismatches.join("\n"));
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({
      ok: true,
      checked,
      source: PRICING_SOURCE,
      localListDate: PRICING_LIST_DATE,
      endpoint,
      checkedDimensions: fields.map(([, field]) => field),
      historicalModels,
      unverifiedDimensions,
      note: "Cache rates are checked when published. Historical models are retained for archived transcripts.",
    }));
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
