/**
 * OpenRouter catalog pricing — in-memory tier (Tier A of the pricing stack).
 *
 * OpenRouter publishes real per-token list rates for every model it routes —
 * including $0 for `:free` variants. Those rates are authoritative for
 * API-equivalent estimates: a free model priced from its catalog entry is a
 * LISTED rate, not an unflagged fallback guess.
 *
 * Hydration: the persisted snapshot (data/openrouter-pricing.json) is loaded
 * lazily on the first lookup — the first estimate of a server process pays a
 * one-time ~5ms read, every later lookup is a map hit. The snapshot is
 * refreshed by refresh-rates or the manual script. Processes check for
 * atomic snapshot replacement every 15 seconds before using memoized rates.
 */

import fs from "node:fs";
import pathMod from "node:path";
import { clearRateMemoForTests } from "./pricing";
import { parseOpenRouterRateEntry } from "./openrouter-rate-data.mjs";

export interface OpenRouterCatalogPricing {
  prompt: number; // USD per token
  completion: number; // USD per token
  input_cache_read?: number; // USD per token
  input_cache_write?: number; // USD per token
}

export interface OpenRouterCatalogEntry {
  id: string;
  pricing: OpenRouterCatalogPricing;
}

export interface PricingCatalogStats {
  entries: number;
  fetchedAt: string | null;
  source: "network" | "snapshot" | "test-seed" | "none";
  lastError: string | null;
}

const inMemory = new Map<string, OpenRouterCatalogEntry>();
let stats: PricingCatalogStats = { entries: 0, fetchedAt: null, source: "none", lastError: null };
let hydrateAttempted = false;

let checkAt=0;
let lastStamp="";
function hydrateFromSnapshotOnce(){reloadPricingSnapshot(true);}
export function reloadPricingSnapshot(force=false):void{
  if(stats.source==="test-seed" || process.env.OPENEVAL_DISABLE_PRICING_SNAPSHOT==="1")return;
  if(!force && Date.now()<checkAt)return;
  checkAt=Date.now()+15000;
  hydrateAttempted=true;
  try{
    const root=pathMod.resolve(process.env.OPENEVAL_DATA_ROOT||process.cwd());
    const current=pathMod.join(root,"data","openrouter-pricing.json");
    const file=process.env.OPENEVAL_DATA_ROOT && !fs.existsSync(current)?pathMod.join(root,"openrouter-pricing.json"):current;
    const stat=fs.statSync(file,{throwIfNoEntry:false});
    if(!stat || stat.size>16*1024*1024)return;
    const stamp=[file,stat.ino,stat.mtimeMs,stat.size].join("/");
    if(stamp===lastStamp)return;
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
      fetchedAt?: unknown;
      models?: Array<{ id?: unknown; pricing?: Record<string, unknown> }>;
    };
    if (!Array.isArray(raw.models)) return;
    const entries = raw.models.flatMap((row) => parseOpenRouterRateEntry(row) ?? []);
    if (entries.length === 0) return;
    const timestamp = typeof raw.fetchedAt === "string" ? Date.parse(raw.fetchedAt) : NaN;
    const fetchedAt = new Date(Number.isFinite(timestamp) ? timestamp : 0).toISOString();
    ingest(entries, "snapshot", fetchedAt);
    lastStamp=stamp;
  } catch {
    // No snapshot / unreadable — the compiled list + family + fallback tiers carry on.
  }
}

function ingest(entries: OpenRouterCatalogEntry[], source: PricingCatalogStats["source"], fetchedAt: string): void {
  inMemory.clear();
  for (const entry of entries) inMemory.set(entry.id, entry);
  stats = { entries: inMemory.size, fetchedAt, source, lastError: null };
  // Rate lookups memoize per id; a reseeded catalog must not serve stale
  // memoized rates computed against the previous catalog state. Synchronous
  // on purpose: seeds and snapshot loads take effect atomically. The static
  // pricing<->catalog import cycle is safe: the consumed binding is a hoisted
  // function declaration, evaluated after both modules initialize.
  clearRateMemoForTests();
}

/** Test/seed hook: install entries directly (marks source "test-seed"). */
export function setOpenRouterCatalogForTests(entries: OpenRouterCatalogEntry[]): void {
  hydrateAttempted = true; // tests control the map; never snapshot-over it
  ingest(entries.flatMap((row) => parseOpenRouterRateEntry(row) ?? []), "test-seed", new Date().toISOString());
}

export function clearOpenRouterCatalogForTests(): void {
  inMemory.clear();
  stats = { entries: 0, fetchedAt: null, source: "none", lastError: null };
  checkAt=0;lastStamp="";
  hydrateAttempted = false;
  clearRateMemoForTests();
}

/** Case-insensitive catalog lookup; lazily hydrates from the snapshot once. */
export function lookupOpenRouterPricing(modelId: string): OpenRouterCatalogEntry | null {
  if (!modelId) return null;
  if (inMemory.size === 0 && !hydrateAttempted) hydrateFromSnapshotOnce();
  return inMemory.get(modelId.trim().toLowerCase()) ?? null;
}

/** All catalog ids (lowercase) — callers iterate for leaf-name aliasing. */
export function openRouterCatalogIds(): string[] {
  if (inMemory.size === 0 && !hydrateAttempted) hydrateFromSnapshotOnce();
  return [...inMemory.keys()];
}

export function openRouterPricingStats(): PricingCatalogStats {
  return { ...stats };
}

/** Snapshot provenance for UI honesty labels: ISO date of the loaded catalog, or null. */
export function openRouterSnapshotFetchedAt(): string | null {
  reloadPricingSnapshot();
  if (inMemory.size === 0 && !hydrateAttempted) hydrateFromSnapshotOnce();
  return stats.source === "snapshot" || stats.source === "network" ? stats.fetchedAt : null;
}
