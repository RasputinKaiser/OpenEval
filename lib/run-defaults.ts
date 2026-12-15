/** Per-browser form preferences consumed by NewRunClient (URL params win). */
export const RUN_DEFAULTS_KEY = "openeval-settings";

export const DEFAULT_RUN_SETTINGS = {
  defaultHarness: "",
  defaultModel: "",
  defaultParallel: 1,
  defaultSamples: 1,
};

export type RunSettings = typeof DEFAULT_RUN_SETTINGS;

function validStoredText(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) return "";
  return value.trim();
}

export function boundedRunInt(value: unknown): number {
  return parseRunCount(value) ?? 1;
}

export function parseRunCount(value: unknown, min = 1, max = 8): number | null {
  const raw = typeof value === "string" ? value.trim() : value;
  if (typeof raw !== "number" && (typeof raw !== "string" || !/^\d+$/.test(raw))) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

/** Treat localStorage as untrusted input; old/corrupt values never reach run creation. */
export function sanitizeRunDefaults(value: unknown): RunSettings {
  const object = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    defaultHarness: validStoredText(object.defaultHarness, 120),
    defaultModel: validStoredText(object.defaultModel, 200),
    defaultParallel: boundedRunInt(object.defaultParallel),
    defaultSamples: boundedRunInt(object.defaultSamples),
  };
}

export function readRunDefaults(): RunSettings {
  try {
    const stored = localStorage.getItem(RUN_DEFAULTS_KEY);
    if (stored) return sanitizeRunDefaults(JSON.parse(stored));
  } catch {}
  return { ...DEFAULT_RUN_SETTINGS };
}
