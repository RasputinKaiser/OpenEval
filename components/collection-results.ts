import type { FtsHit } from "@/lib/live-cache";

export function resultHref(hit: Pick<FtsHit,"file"|"sourceId"|"sessionId"|"excerpt">, query: string) {
  const p = new URLSearchParams({sourceId: hit.sourceId});
  if (hit.sessionId) p.set("sessionId", hit.sessionId);
  if (hit.excerpt) p.set("excerpt", hit.excerpt);
  else if (!hit.sessionId) p.set("pathHint", hit.file);
  p.set("inspect", "all");
  p.set("find", query);
  return "/collection/session?" + p;
}

export function searchSummary(count: number, limit: number) {
  if (!count) return "No matching excerpts";
  if (count > limit) return `First ${limit} matching sessions`;
  return count === 1 ? "1 matching session" : `${count} matching sessions`;
}

// FTS often quotes the same first prompt we use as the session title.
// Keep its match marks in the headline and reserve a second line for new text.
export function resultCopy(title: string, snippet: string) {
  const headline = title.replace(/\s+/gu, " ").trim();
  const excerpt = snippet.replace(/\s+/gu, " ").trim();
  if (!headline) return { headline: excerpt, detail: "", highlighted: true };
  const marked = excerpt.replace(/^…\s*|\s*…$/gu, "");
  const plain = marked.replace(/«([^«»]+)»/gu, "$1");
  // A longer snippet can start with the entire title. Split only at a
  // whitespace boundary outside a highlight, keeping all marks intact.
  if (plain.startsWith(headline + " ")) {
    const words = marked.split(" ");
    const count = headline.split(" ").length;
    const first = words.slice(0, count).join(" ");
    if (first.replace(/«([^«»]+)»/gu, "$1") === headline) {
      const rest = words.slice(count).join(" ");
      return { headline: first, detail: rest + (excerpt.endsWith("…") ? " …" : ""), highlighted: true };
    }
  }
  const start = plain ? headline.indexOf(plain) : -1;
  if (start === -1) return { headline, detail: excerpt, highlighted: false };
  return {
    headline: headline.slice(0, start) + marked + headline.slice(start + plain.length),
    detail: "", highlighted: true,
  };
}

export function indexMessage(status: string) {
  if (status === "low-space") return "Indexing paused. Free at least 2 GiB, then update the index.";
  if (status === "failed" || status === "partial") return "Some files couldn’t be indexed. Update the index to retry.";
  if (status === "stopped") return "Indexing stopped. Results may be incomplete.";
  return "";
}
