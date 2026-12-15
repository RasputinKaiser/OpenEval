import type Database from "better-sqlite3";
import { statSync } from "node:fs";
import { restoreCheckpoint, persistCheckpoint } from "../live/checkpoint-store";
import { archiveStamp } from "./archive-stamp";
import { miningFile } from "../mining/store";
import { cacheToken } from "./capture";
import type { AtlasParams, AtlasReport } from "./query";

type Entry = {
  token: string;
  scope: string;
  time: number;
  report: AtlasReport;
};
const slotFor = (view: string) => "project-overview-v3-" + view;
function scopeFor(allowed: string[]) {
  const identity = [miningFile, miningFile + ".depth"].map((file) => {
    const s = statSync(file, { bigint: true, throwIfNoEntry: false });
    return s ? [String(s.dev), String(s.ino), String(s.birthtimeNs)] : null;
  });
  if (!identity[0]) throw Error("Index unavailable");
  return cacheToken(
    JSON.stringify([miningFile, identity, allowed, process.env.HOME]),
  );
}

export function validLanding(
  entry: Entry | undefined,
  scope: string,
  now: number,
) {
  return entry?.scope === scope &&
    entry.time <= now &&
    now - entry.time < 86400000 &&
    entry.report?.tree?.depth &&
    !entry.report.tree.depth.failed &&
    entry.report.tree.museum
    ? { museum: entry.report.tree.museum, time: entry.time }
    : undefined;
}

// Presentation only. Never promote an old overview into a fresh query result.
export function lastMuseum(allowed: string[]) {
  try {
    const scope = scopeFor(allowed);
    const entry = restoreCheckpoint(slotFor("museum"), "landing") as
      Entry | undefined;
    return validLanding(entry, scope, Date.now());
  } catch {
    return;
  }
}

export function projectCheckpoint(
  db: Database.Database,
  p: AtlasParams,
  allowed: string[],
) {
  if (
    db.name !== miningFile ||
    !p.overviewOnly ||
    !["museum", "history"].includes(p.view ?? "") ||
    Object.keys(p).some((k) => k !== "view" && k !== "overviewOnly")
  )
    return;
  const slot = slotFor(p.view!);
  const stamp = () =>
    cacheToken(
      JSON.stringify([
        slot,
        allowed,
        db.name,
        archiveStamp(db.name),
        archiveStamp(db.name + ".depth"),
      ]),
    );
  try {
    const start = stamp(),
      scope = scopeFor(allowed);
    return {
      read() {
        try {
          const entry = restoreCheckpoint(slot, "landing") as Entry | undefined;
          if (
            entry?.token === start &&
            entry.scope === scope &&
            entry.time <= Date.now() &&
            Date.now() < Math.min(entry.time + 86400000, entry.report.tree?.overviewExpiry ?? entry.time + 60000) &&
            stamp() === start
          )
            return entry.report;
        } catch {
          /* Derive from source when the cache is unavailable. */
        }
      },
      save(report: AtlasReport) {
        try {
          if (
            report.tree?.depth &&
            !report.tree.depth.failed &&
            (report.tree.timeline || report.tree.museum) &&
            stamp() === start
          )
            persistCheckpoint(
              slot,
              { token: start, scope, time: Date.now(), report },
              "landing",
            );
        } catch {
          /* Optional projection. */
        }
      },
    };
  } catch {
    return;
  }
}
