/** Pure helpers for the artifact preview stage (kept React-free for tests). */

export interface ArtifactReceipt {
  path: string;
  content: string;
  bytes: number;
  sha256: string;
  modifiedAtMs: number;
}

export class ArtifactFetchError extends Error {
  constructor(readonly status: number) {
    super(status === 404 ? "The artifact is missing from the case workdir." : `The artifact request failed (HTTP ${status}).`);
  }
}

export async function fetchArtifact(runId: string, caseId: string, artifact: string, signal?: AbortSignal): Promise<ArtifactReceipt> {
  const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/case/${encodeURIComponent(caseId)}/artifact?path=${encodeURIComponent(artifact)}`, { signal });
  if (!res.ok) throw new ArtifactFetchError(res.status);
  const body: Partial<ArtifactReceipt> | null = await res.json();
  if (!body || body.path !== artifact || typeof body.content !== "string" ||
      typeof body.bytes !== "number" || !Number.isSafeInteger(body.bytes) || body.bytes < 0 ||
      typeof body.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(body.sha256) ||
      typeof body.modifiedAtMs !== "number" || !Number.isFinite(body.modifiedAtMs)) {
    throw new Error("The server returned an invalid artifact receipt.");
  }
  return { path: body.path, content: body.content, bytes: body.bytes, sha256: body.sha256, modifiedAtMs: body.modifiedAtMs };
}

export function inlineStyles(html: string, css: string) {
  const style = `<style>${css}</style>`;
  if (html.includes("</head>")) return html.replace("</head>", `${style}</head>`);
  return `${style}${html}`;
}
