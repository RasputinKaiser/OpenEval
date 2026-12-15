/** @param {unknown} value */
export function parseOpenRouterTokenRate(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return undefined;
  const rate = Number(value);
  return Number.isFinite(rate) && rate >= 0 ? rate : undefined;
}

/**
 * @param {{ id?: unknown, pricing?: { prompt?: unknown, completion?: unknown, input_cache_read?: unknown, input_cache_write?: unknown } } | null | undefined} row
 */
export function parseOpenRouterRateEntry(row) {
  if (typeof row?.id !== "string" || !row.id.trim()) return null;
  const prices = row.pricing;
  const prompt = parseOpenRouterTokenRate(prices?.prompt);
  const completion = parseOpenRouterTokenRate(prices?.completion);
  // Dynamic-price router entries use a negative sentinel.
  if (prompt === undefined || completion === undefined) return null;
  return {
    id: row.id.trim().toLowerCase(),
    pricing: {
      prompt,
      completion,
      input_cache_read: parseOpenRouterTokenRate(prices?.input_cache_read),
      input_cache_write: parseOpenRouterTokenRate(prices?.input_cache_write),
    },
  };
}
