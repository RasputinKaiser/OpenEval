import { fileJournal, journalKey } from "./file-journal";
import { createHash } from "node:crypto";
import { archiveRevision, revision } from "./source-revision";
import path from "node:path";
import {
  scanSourceSessions,
  type LiveSession,
  type LiveAggregate,
} from "../live";
import { specToSource } from "../live/sources";
import { telemetryRevisions } from "../live-cache";
import { restoreCheckpoint, persistCheckpoint } from "../live/checkpoint-store";
import { openRouterSnapshotFetchedAt } from "../pricing-catalog";
import { pricingProvenanceDate } from "../pricing";

export function inventoryStamp(
  files: string[],
  ledger: boolean,
  identities?: Map<string, string>,
  entries?: { file: string; size: number; mtime: number }[],
) {
  const hash = createHash("sha256");
  for (const [index, file] of files.entries()) {
    try {
      const { identity, size, mtime } = revision(file, ledger);
      const entry = entries?.[index];
      if (entry && entry.file === file && !ledger) {
        entry.size = size;
        entry.mtime = mtime;
      }
      identities?.set(file, identity);
      hash.update(JSON.stringify([file, identity]));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
  }
  return hash.digest("hex");
}
// This projection is consumed only by buildRollup and historyMap in the
// dashboard worker. Full-detail consumers always use scanAllSourcesSnapshot.
function compact(s: LiveSession) {
  const {
    startedAt,
    lastEventAt,
    project,
    model,
    inputTokens,
    outputTokens,
    toolCalls,
    costUsd,
    metricSources,
    isSubagent,
    parentSessionId,
  } = s;
  return {
    startedAt,
    lastEventAt,
    project,
    model,
    inputTokens,
    outputTokens,
    toolCalls,
    costUsd,
    metricSources,
    isSubagent,
    parentSessionId,
  } as LiveSession;
}
type Saved = {
  stamp: string;
  identities: Map<string, string>;
  at: number;
  aggregate: LiveAggregate;
  rows: LiveSession[];
};
export function historyEngine() {
  const revisions = telemetryRevisions();
  const stats = {
    fileHits: 0,
    fileReads: 0,
    fileWrites: 0,
    reused: 0,
    rebuilt: 0,
    restoredRows: 0,
    written: 0,
  };
  const scan: typeof scanSourceSessions = (spec, limit, opts = {}) => {
    const files = opts.preCollected?.files.map((f) => f.file);
    const fallback = () => {
      stats.rebuilt++;
      return scanSourceSessions(spec, limit, {...opts,disposable:true});
    };
    if (!revisions || !files || opts.preCollected?.scanWarnings.length)
      return fallback();
    const roots = specToSource(spec).roots.map(
      (r) => path.resolve(r) + path.sep,
    );
    const ledger = spec.format.endsWith("-sqlite");
    const key =
      "dashboard-source-v2:" +
      JSON.stringify([spec, roots, limit, opts.sessionRetention]);
    const identities = new Map<string, string>();
    const stamp = (discovered = false) => {
      const disk = inventoryStamp(
        files,
        ledger,
        identities,
        discovered ? opts.preCollected?.files : undefined,
      );
      if (!disk) return;
      const archive = ledger
        ? null
        : archiveRevision(revisions, roots, identities);
      return createHash("sha256")
        .update(
          JSON.stringify([
            disk,
            archive,
            revisions.epoch,
            pricingProvenanceDate(),
            openRouterSnapshotFetchedAt(),
            new Date().toDateString(),
            Intl.DateTimeFormat().resolvedOptions().timeZone,
          ]),
        )
        .digest("hex");
    };
    let before: string | undefined;
    try {
      before = stamp(true);
    } catch {
      return fallback();
    }
    if (!before) return fallback();
    const saved = restoreCheckpoint(key, "view") as Saved | undefined;
    if (
      saved?.stamp === before &&
      Date.now() >= saved.at &&
      !opts.reparseFiles?.size
    ) {
      stats.reused++;
      stats.restoredRows += saved.rows.length;
      opts.onSessions?.(saved.rows);
      const cutoff = Date.now() - 12 * 3600000;
      return {
        ...saved.aggregate,
        sessions: saved.aggregate.sessions.map((row) => ({
          ...row,
          staleMs: Math.max(0, Date.now() - row.lastEventAt),
        })),
        staleSessions: saved.rows.reduce(
          (n, r) => n + Number(r.lastEventAt < cutoff),
          0,
        ),
      };
    }
    const force = new Set(opts.reparseFiles);
    if (!ledger && saved)
      for (const [file, id] of identities) {
        const prev = saved.identities.get(file);
        if (
          prev &&
          prev !== id &&
          prev.split(":").slice(0, 2).join(":") ===
            id.split(":").slice(0, 2).join(":")
        )
          force.add(file);
      }
    let rows: LiveSession[] | undefined;
    stats.rebuilt++;
    const journal =
      !ledger && files.length
        ? fileJournal(
            journalKey(spec, roots, revisions.epoch),
            identities,
            stats,
          )
        : undefined;
    const result = scanSourceSessions(spec, limit, {
      fileLookup: journal?.resolve,
      ...opts,
      disposable:true,
      reparseFiles: force,
      onSessions: (all) => {
        rows = all.map(compact);
        opts.onSessions?.(rows);
      },
    });
    // Persist stable file contributions even when a different file in
    // this source is unsupported. Never cache a dropped file as a session.
    if (journal) {
      try {
        journal.flush();
      } catch {
        /* Storage is optional. */
      }
    }
    if (
      rows &&
      files.length + rows.length &&
      !result.scanCoverage?.partial &&
      !result.scanCoverage?.truncated &&
      (result.scanCoverage?.droppedFiles ?? 0) === (result.scanCoverage?.judgeFiles ?? 0)
    ) {
      const sessions = [...result.sessions]
        .sort(
          (a, b) =>
            b.lastEventAt - a.lastEventAt ||
            (a.sessionId < b.sessionId
              ? -1
              : a.sessionId > b.sessionId
                ? 1
                : 0),
        )
        .slice(0, 80);
      try {
        if (
          before === stamp() &&
          persistCheckpoint(
            key,
            {
              stamp: before,
              identities,
              at: Date.now(),
              aggregate: { ...result, sessions },
              rows,
            },
            "view",
          )
        )
          stats.written++;
      } catch {
        /* concurrent source change */
      }
    }
    return result;
  };
  return { scan, stats };
}
