import { collectPathUsernames, redactDisplay } from "@/lib/redaction";
import {
  canContinue,
  detailPoint,
  indexWindow,
  prefixProof,
  type Prefix,
} from "@/lib/collection/record-window";
import { z } from "zod";
import { recordScanner } from "@/lib/live/recorded-text";
import {
  rememberTranscriptWindow,
  sparseRevision,
} from "@/lib/collection/sparse-transcript";
import fs from "node:fs";
import { NextResponse } from "next/server";
import { readTranscriptWindow, type LiveTranscriptTurn } from "@/lib/live";
import { TRANSCRIPT_PARSER_VERSION } from "@/lib/live-cache";
import {
  resolveCollectionSession,
  resolveLegacyCollectionFile,
  type ResolvedCollectionSession,
} from "@/lib/collection/resolver";
import {
  decodeTranscriptCursor,
  encodeTranscriptCursor,
  transcriptDescriptorHash,
  type TranscriptCursorPayload,
} from "@/lib/collection/transcript-cursor";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

type TurnCounts = { all: number; chat: number; tools: number; errors: number };

function countTurns(turns: LiveTranscriptTurn[]): TurnCounts {
  return {
    all: turns.length,
    chat: turns.filter(
      (turn) => turn.role === "user" || turn.role === "assistant",
    ).length,
    tools: turns.filter(
      (turn) => turn.role === "tool" || turn.severity === "error",
    ).length,
    errors: turns.filter((turn) => turn.severity === "error").length,
  };
}

function badRequest(message: string, status = 400): NextResponse {
  return NextResponse.json(
    { error: message, turns: [], total: 0 },
    { status, headers: { "Cache-Control": "private, no-store" } },
  );
}

function stale(message: string): NextResponse {
  return NextResponse.json(
    { error: message, staleCursor: true, refreshRequired: true, turns: [] },
    { status: 409, headers: { "Cache-Control": "private, no-store" } },
  );
}

function sessionReference(
  url: URL,
): { sourceId: string; sessionId: string; pathHint?: string } | null {
  const sourceId = url.searchParams.get("sourceId") ?? "";
  const sessionId = url.searchParams.get("sessionId") ?? "";
  if (!sourceId || !sessionId) return null;
  const pathHint = url.searchParams.get("pathHint") ?? undefined;
  return { sourceId, sessionId, ...(pathHint ? { pathHint } : {}) };
}

function responseForWindow(
  resolved: ResolvedCollectionSession,
  window: ReturnType<typeof readTranscriptWindow>,
  cursor: TranscriptCursorPayload | null,
  scan?: ReturnType<typeof recordScanner>,
  proof?: Prefix,
  query?: string,
): NextResponse {
  const continuation =
    (window.done && !proof?.closed) || !window.nextState
      ? null
      : encodeTranscriptCursor({
          v: 1,
          sourceId: resolved.sourceId,
          sessionId: resolved.sessionId,
          file: resolved.file,
          project: resolved.project,
          format: resolved.spec.format,
          parserVersion: TRANSCRIPT_PARSER_VERSION,
          descriptorHash: transcriptDescriptorHash(
            resolved.sourceId,
            resolved.spec,
          ),
          revision: window.revision,
          byteOffset: window.nextByteOffset,
          state: window.nextState,
          proof,
        });
  const nextCursor = window.done ? null : continuation;
  if (scan || query !== undefined) {
    if (window.error)
      return badRequest("Source records unavailable for this session.", 422);
    const windowCursor = encodeTranscriptCursor(
      cursor
        ? { ...cursor, revision: window.revision, proof }
        : {
            v: 1,
            sourceId: resolved.sourceId,
            sessionId: resolved.sessionId,
            file: resolved.file,
            project: resolved.project,
            format: resolved.spec.format,
            parserVersion: TRANSCRIPT_PARSER_VERSION,
            descriptorHash: transcriptDescriptorHash(
              resolved.sourceId,
              resolved.spec,
            ),
            revision: window.revision,
            byteOffset: 0,
            proof,
            state: { calls: [], recordIndex: 0, semanticTurns: 0 },
          },
    );
    if (query !== undefined) {
      const lower = query.toLocaleLowerCase();
      const texts = window.turns.map(turn => [turn.label, turn.preview, turn.tool?.name, turn.tool?.callId].filter(Boolean).join("\n"));
      const usernames = new Set<string>();
      texts.forEach(text => collectPathUsernames(text, usernames));
      const matches = window.turns.flatMap((turn, index) => {
        const text = texts[index];
        // Redact before excerpting: slicing a username or credential first can
        // remove the prefix required to recognize its sensitive shape.
        const safe = redactDisplay(text, { usernames, secrets: true });
        const at = safe.toLocaleLowerCase().indexOf(lower);
        if (at < 0) return [];
        return [{ index: window.offset + index, label: redactDisplay(turn.label, { usernames, secrets: true }), excerpt: safe.slice(Math.max(0, at - 100), at + query.length + 200), windowCursor }];
      });
      return NextResponse.json({ matches, scannedTurns: window.offset + window.turns.length, complete: window.done, nextCursor, revision: window.revision, truncated: window.truncated ?? false }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (!scan) throw new Error("Invalid transcript scan");
    return NextResponse.json(
      {
        ...scan.result(),
        offset: window.offset,
        continued: !!cursor && cursor.revision.size < window.revision.size,
        windowCursor,
        nextCursor,
        follow: window.done ? continuation : null,
        scanned: window.offset + window.turns.length,
        complete: window.done,
        truncated: !!window.truncated,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const body = {
    turns: window.turns,
    offset: window.offset,
    counts: countTurns(window.turns),
    normalization: window.normalization,
    revision: window.revision,
    nextCursor,
    hasMore: nextCursor != null,
    // Exact totals are intentionally omitted until a bounded cursor reaches
    // EOF. A first page must not scan the complete source just to count it.
    ...(window.done ? { total: window.offset + window.turns.length } : {}),
    ...(cursor
      ? {}
      : { sourceId: resolved.sourceId, sessionId: resolved.sessionId }),
  };
  return NextResponse.json(body, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

/**
 * Revision-bound transcript window. New callers identify a source/session;
 * absolute `file=` links are accepted only through the current inventory as a
 * compatibility path and remain deliberately separate from cursor paging.
 */
const inspection = z
  .object({
    sourceId: z.string().min(1).max(180),
    sessionId: z.string().min(1).max(1024),
    cursor: z.string().max(2000000).nullish(),
    query: z.string().max(256).default(""),
    notes: z.boolean().default(false),
    changes: z.boolean().default(false),
    target: z.number().int().nonnegative().optional(),
    page: z.number().int().min(0).max(10000).default(0),
  })
  .strict();
export async function POST(request: Request) {
  const parsed = inspection.safeParse(await request.json().catch(() => null));
  if (!parsed.success || (parsed.data.target != null && !parsed.data.cursor))
    return badRequest("Check the scan or record reference.");
  return read(request, parsed.data);
}
export async function GET(request: Request) {
  return read(request);
}
function read(request: Request, inspect?: z.infer<typeof inspection>) {
  const url = new URL(request.url);
  if (inspect)
    url.search = new URLSearchParams({
      sourceId: inspect.sourceId,
      sessionId: inspect.sessionId,
    }).toString();
  const query = inspect ? null : url.searchParams.get("q");
  if (query !== null && (!query.trim() || query.length > 256)) return badRequest("Search must contain 1–256 characters.");
  const rawCursor = inspect?.cursor ?? url.searchParams.get("cursor");
  const cursor = rawCursor ? decodeTranscriptCursor(rawCursor) : null;
  if (rawCursor && !cursor)
    return stale(
      "This transcript cursor is invalid or was created by an older parser; refresh the transcript.",
    );

  if (
    inspect &&
    cursor &&
    (cursor.sessionId !== inspect.sessionId ||
      cursor.sourceId !== inspect.sourceId)
  )
    return stale("Session changed. Restart the scan.");
  if (cursor && ["sessionId", "sourceId"].some(key =>
    url.searchParams.has(key) && url.searchParams.get(key) !== cursor[key as "sessionId" | "sourceId"]
  )) return badRequest("Cursor belongs to a different session.");
  if (!cursor && !sessionReference(url)) {
    const legacyFile = url.searchParams.get("file") ?? "";
    if (!legacyFile)
      return badRequest("A source-qualified session reference is required.");
    const legacy = resolveLegacyCollectionFile(legacyFile);
    if (!legacy || !("file" in legacy))
      return badRequest(
        "That transcript is not present in the current source inventory.",
        404,
      );
    // Compatibility links are converted only after exact current-inventory
    // equality. The canonical route owns bounded windows and cursor state;
    // never reintroduce the old path+offset full-file hydration here.
    const canonical = new URL(request.url);
    canonical.search = "";
    canonical.searchParams.set("sourceId", legacy.sourceId);
    canonical.searchParams.set("sessionId", legacy.sessionId);
    return NextResponse.redirect(canonical, {
      status: 307,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  const reference = cursor
    ? {
        sourceId: cursor.sourceId,
        sessionId: cursor.sessionId,
        pathHint: cursor.file,
        trustedPathHint: true,
      }
    : sessionReference(url)!;
  // Both GET windows and POST scans need identity and text only. Building a
  // metrics summary first can stream the entire rollout before the first page.
  const resolved = resolveCollectionSession({ ...reference, textOnly: true });
  if (!resolved)
    return badRequest(
      "That source-qualified session is not present in the current source inventory.",
      404,
    );
  if (!("file" in resolved))
    return NextResponse.json(
      {
        error: "The transcript was pruned; only its archived summary remains.",
        rawUnavailable: true,
        archived: true,
        turns: [],
      },
      { status: 410, headers: { "Cache-Control": "private, no-store" } },
    );

  const current = (() => {
    try {
      const stat = fs.statSync(resolved.file);
      return { size: stat.size, mtimeMs: stat.mtimeMs };
    } catch {
      return null;
    }
  })();
  if (!current)
    return stale(
      "The transcript disappeared while it was open; refresh to load the archived/raw state.",
    );
  if (cursor) {
    if (
      cursor.sourceId !== resolved.sourceId ||
      cursor.sessionId !== resolved.sessionId ||
      cursor.format !== resolved.spec.format ||
      cursor.project !== resolved.project ||
      cursor.descriptorHash !==
        transcriptDescriptorHash(resolved.sourceId, resolved.spec)
    ) {
      return stale(
        "The transcript changed; refresh before loading another window.",
      );
    }
  }

  try {
    // Ordinary GET pages also seed the seek table for later jumps.
    const before = resolved.file.endsWith(".jsonl")
      ? sparseRevision(resolved)
      : "";
    const verified = !!(cursor && inspect && cursor.proof && before);
    if (
      cursor &&
      (verified
        ? !canContinue(
            resolved.file,
            before,
            cursor.proof!,
            cursor.revision.size,
            current.size,
          )
        : cursor.revision.size !== current.size ||
          cursor.revision.mtimeMs !== current.mtimeMs)
    )
      return stale("Earlier transcript records changed. Restart the scan.");
    const point =
      verified && cursor && inspect?.target != null
        ? detailPoint(cursor, inspect.target)
        : undefined;
    const scan = inspect
      ? recordScanner(
          inspect.query,
          inspect.notes,
          inspect.target,
          inspect.page,
          inspect.changes,
        )
      : undefined;
    const window = readTranscriptWindow(resolved.file, resolved.spec.format, {
      visit: scan?.scan,
      fields: resolved.spec.fields,
      // Cursor continuations resume an earlier bounded window; DB-backed
      // formats always need the session id that scopes the expansion.
      ...(point ??
        (cursor ? { byteOffset: cursor.byteOffset, state: cursor.state } : {})),
      sessionId: resolved.sessionId,
    });
    if (
      cursor &&
      !verified &&
      (window.revision.fingerprint !== cursor.revision.fingerprint ||
        window.revision.size !== cursor.revision.size ||
        window.revision.mtimeMs !== cursor.revision.mtimeMs)
    )
      return stale(
        "The transcript changed; refresh before loading another window.",
      );
    const proof =
      inspect &&
      inspect.target == null &&
      before &&
      window.consumedBytes != null
        ? prefixProof(resolved.file, before, window.consumedBytes)
        : undefined;
    if (inspect && before && sparseRevision(resolved) !== before)
      return stale("Session changed. Restart the scan.");
    if (inspect && inspect.target != null && scan?.result().detail == null)
      return badRequest("This record page is unavailable.", 404);
    if (inspect?.target != null)
      return NextResponse.json(
        {
          detail: scan?.result().detail,
          seek: point ? "block" : "window",
          continued: !!cursor && cursor.revision.size < window.revision.size,
        },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    if (proof) indexWindow(window, proof);
    if (before) rememberTranscriptWindow(resolved, window, before);
    return responseForWindow(resolved, window, cursor, scan, proof, query?.trim());
  } catch (error) {
    return badRequest(
      error instanceof Error
        ? error.message
        : "Transcript window could not be loaded.",
      422,
    );
  }
}
