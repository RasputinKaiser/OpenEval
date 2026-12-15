import fs from "node:fs";
import { ROOT } from "./config";

export const CACHE_RESERVE_BYTES = 2 * 1024 ** 3;

/** Available capacity for this user on the volume holding mutable data. */
export function storageCapacity() {
  try {
    const stat = fs.statfsSync(ROOT);
    const availableBytes = stat.bavail * stat.bsize;
    return { availableBytes, volumeBytes: stat.blocks * stat.bsize,
      reserveBytes: CACHE_RESERVE_BYTES, low: availableBytes < CACHE_RESERVE_BYTES };
  } catch { return null; }
}
