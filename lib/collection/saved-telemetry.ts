import { landingKey } from "./dashboard";
import { restoreCheckpoint, persistCheckpoint } from "../live/checkpoint-store";
import { storageCapacity } from "../storage-capacity";
import fs from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { ROOT } from "../config";
import { PARSER_VERSION } from "../live-cache";
import {
  includesLegacy,
  type TelemetryQuery,
  type TelemetryReport,
} from "./session-telemetry";

const folder = path.join(ROOT, "data", "telemetry-views");
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const identity = (q: TelemetryQuery) =>
  hash(
    JSON.stringify([
      3,
      landingKey(includesLegacy(q)),
      PARSER_VERSION,
      process.env.HOME,
      q,
    ]),
  );
const filename = (q: TelemetryQuery) =>
  path.join(folder, identity(q) + ".json");

export function savedReport(q: TelemetryQuery): TelemetryReport | null {
  try {
    const file = filename(q);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 512 * 1024 || q.q) return null;
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    // Version one wrote the JSON body directly. Upgrade on the next refresh.
    const body = saved.gzip
      ? gunzipSync(Buffer.from(saved.gzip, "base64"), {
          maxOutputLength: 512 * 1024,
        }).toString("utf8")
      : saved.body;
    const checksum = saved.checksum;
    if (typeof body !== "string" || checksum !== hash(identity(q) + body))
      return null;
    const report: TelemetryReport = JSON.parse(body);
    if (report.legacyIncluded !== includesLegacy(q)) return null;
    if (
      !Number.isFinite(report.generatedAtMs) ||
      report.generatedAtMs < 0 ||
      report.generatedAtMs > Date.now()
    )
      return null;
    return { ...report, stale: true, refreshing: true };
  } catch {
    return null;
  }
}

// Persist only a bounded number of display projections. No query text,
// transcript payloads or raw parser checkpoints go into these files.
export function saveReport(q: TelemetryQuery, report: TelemetryReport) {
  if (
    report.legacyIncluded !== includesLegacy(q) ||
    report.stale ||
    report.refreshing ||
    report.failedRefresh ||
    report.partial ||
    q.q ||
    q.history ||
    q.focusSession ||
    storageCapacity()?.low
  )
    return;
  const file = filename(q);
  const tmp = file + "." + randomUUID();
  try {
    if ((savedReport(q)?.generatedAtMs ?? 0) >= report.generatedAtMs) return;
    const body = JSON.stringify(report);
    if (Buffer.byteLength(body) > 512 * 1024) return;
    const gzip = gzipSync(body, { level: 3 }).toString("base64");
    const envelope = JSON.stringify({
      gzip,
      checksum: hash(identity(q) + body),
    });
    if (Buffer.byteLength(envelope) > 512 * 1024) return;
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, envelope, { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, file);
    const entries = fs.readdirSync(folder);
    // A crash between write and rename can leave an orphaned staging file.
    for (const entry of entries) {
      if (!/^[a-f0-9]{64}\.json\.[a-f0-9-]{36}$/.test(entry)) continue;
      const candidate = path.join(folder, entry);
      const info = fs.lstatSync(candidate);
      if (info.isFile() && Date.now() - info.mtimeMs > 86400000)
        fs.unlinkSync(candidate);
    }
    const files = entries.filter((f) => /^[a-f0-9]{64}\.json$/.test(f));
    if (files.length > 16) {
      const oldest = files
        .map((f) => path.join(folder, f))
        .map((f) => ({ f, t: fs.statSync(f).mtimeMs }))
        .sort((a, b) => b.t - a.t);
      for (const { f } of oldest.slice(16)) fs.unlinkSync(f);
    }
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
}

// A complete scan with coverage warnings is useful when there is no fresh
// complete report. It gets an independent slot and always carries the warning.
const landing = (q: TelemetryQuery) =>
  JSON.stringify(q) ===
    JSON.stringify(telemetryQuery.parse({ days: q.days })) &&
  ["30", "all"].includes(q.days);
import { telemetryQuery } from "./session-telemetry";
export function rememberLimited(q: TelemetryQuery, r: TelemetryReport) {
  if (
    landing(q) &&
    r.partial &&
    !r.failedRefresh &&
    !r.stale &&
    !r.refreshing &&
    r.legacyIncluded === includesLegacy(q) &&
    !storageCapacity()?.low
  )
    persistCheckpoint("limited-telemetry-" + identity(q), r, "view");
}
export function startupReport(q: TelemetryQuery) {
  const saved = savedReport(q);
  if (!landing(q)) return saved;
  const other = restoreCheckpoint(
    "limited-telemetry-" + identity(q),
    "view",
  ) as TelemetryReport | undefined;
  if (
    other?.partial &&
    other.legacyIncluded === includesLegacy(q) &&
    other.generatedAtMs > (saved?.generatedAtMs ?? 0) &&
    other.generatedAtMs <= Date.now() &&
    Date.now() - other.generatedAtMs < 86400000
  )
    return { ...other, refreshing: true, stale: true };
  return saved;
}
