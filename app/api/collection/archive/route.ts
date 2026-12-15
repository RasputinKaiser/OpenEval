import { Readable } from "node:stream";
import {
  ArchiveError,
  createTranscriptArchive,
  MAX_API_RANGE_BYTES,
  MAX_PAGE_SIZE,
} from "../../../../lib/transcript-archive";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BASE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const ALLOWED_QUERY_KEYS = new Set(["id", "component", "limit", "cursor", "start", "length"]);
const COMPONENTS = new Set(["payload", "main", "wal"]);

function jsonError(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: BASE_HEADERS });
}

function parseInteger(value: string | null, name: string): number | undefined {
  if (value === null) return undefined;
  if (!/^(0|[1-9]\d*)$/.test(value)) throw new ArchiveError("invalid_query_parameter");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new ArchiveError("invalid_query_parameter");
  if (name === "limit" && (parsed < 1 || parsed > MAX_PAGE_SIZE)) throw new ArchiveError("invalid_query_parameter");
  if (name === "length" && (parsed < 1 || parsed > MAX_API_RANGE_BYTES)) throw new ArchiveError("invalid_range");
  return parsed;
}

function statusFor(code: string): number {
  if (code === "archive_record_not_found" || code === "archive_component_not_found") return 404;
  if ([
    "invalid_archive_id", "invalid_cursor", "invalid_range", "invalid_query_parameter",
    "archive_component_required", "invalid_component", "id_required",
  ].includes(code)) return 400;
  if ([
    "archive_hash_mismatch", "archive_object_missing", "catalog_changed", "catalog_hash_mismatch",
    "catalog_invalid", "catalog_truncated", "unsafe_archive_path", "unsafe_archive_root",
  ].includes(code)) return 409;
  return 500;
}

function streamResponse(
  stream: Readable,
  headers: Record<string, string>,
  status: number,
): Response {
  const body = Readable.toWeb(stream);
  return new Response(body as unknown as BodyInit, { status, headers: { ...BASE_HEADERS, ...headers } });
}

function downloadHeaders(id: string, provider: string, coverage: string, format: string, component: string, size: number): Record<string, string> {
  return {
    "Content-Type": "application/octet-stream",
    "Content-Length": String(size),
    "Content-Disposition": `attachment; filename="${id}-${component}.bin"`,
    "X-Archive-Id": id,
    "X-Archive-Provider": provider,
    "X-Archive-Coverage": coverage,
    "X-Archive-Format": format,
  };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    for (const key of url.searchParams.keys()) {
      if (!ALLOWED_QUERY_KEYS.has(key)) throw new ArchiveError("invalid_query_parameter");
      if (url.searchParams.getAll(key).length !== 1) throw new ArchiveError("invalid_query_parameter");
    }

    const service = createTranscriptArchive();
    const hasId = url.searchParams.has("id");
    const id = url.searchParams.get("id") ?? "";
    const rawComponent = url.searchParams.get("component");
    const component = rawComponent === null ? undefined : rawComponent;
    if (component !== undefined && !COMPONENTS.has(component)) throw new ArchiveError("invalid_component");
    const start = parseInteger(url.searchParams.get("start"), "start");
    const length = parseInteger(url.searchParams.get("length"), "length");
    const limit = parseInteger(url.searchParams.get("limit"), "limit");
    const cursor = url.searchParams.get("cursor") ?? undefined;

    if (!hasId) {
      if (component || start !== undefined || length !== undefined) throw new ArchiveError("id_required");
      return Response.json(await service.listArchive({ ...(limit === undefined ? {} : { limit }), ...(cursor === undefined ? {} : { cursor }) }), {
        headers: BASE_HEADERS,
      });
    }

    if (limit !== undefined || cursor !== undefined) throw new ArchiveError("invalid_query_parameter");
    if (start !== undefined || length !== undefined) {
      const archived = await service.readArchiveRange({
        id,
        ...(component ? { component } : {}),
        ...(start === undefined ? {} : { start }),
        ...(length === undefined ? {} : { length }),
      });
      if (archived.empty) throw new ArchiveError("invalid_range");
      const headers = downloadHeaders(id, archived.record.provider, archived.record.coverage, archived.record.format, archived.component, archived.length);
      headers["Content-Range"] = `bytes ${archived.start}-${archived.start + archived.length - 1}/${archived.sizeBytes}`;
      return streamResponse(archived.stream, headers, 206);
    }

    const archived = await service.verifiedStream(id, component);
    const headers = downloadHeaders(id, archived.record.provider, archived.record.coverage, archived.record.format, archived.component, archived.sizeBytes);
    return streamResponse(archived.stream, headers, 200);
  } catch (error) {
    const code = error instanceof ArchiveError ? error.code : "archive_operation_failed";
    return jsonError(code, statusFor(code));
  }
}
