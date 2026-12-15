export function literalPattern(query: string) {
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
}
// Collection matches terms across events. Offer a short list of literal
// alternatives when a phrase doesn't occur in a single readable turn.
export function searchTerms(query: string, limit = 6) {
  const terms = [...new Set(query.trim().split(/\s+/).map(word => word.replace(/\*$/, "")).filter(Boolean))];
  return terms.length >= 2 && terms.length <= limit ? terms : [];
}

export function termPattern(terms: string[]) {
  const parts = terms.filter(Boolean).sort((a, b) => b.length - a.length);
  if (parts.length) return new RegExp(parts.map(t => literalPattern(t).source).join("|"), "giu");
}

// Saved text is already bounded and redacted. Store offsets only, leaving
// the source intact even for short words that match thousands of times.
export function savedMatches(text: string, query: string) {
  const phrase = query.trim().replace(/\*$/, "");
  const exact = phrase && literalPattern(phrase);
  const split = !!exact && text.search(exact) < 0;
  const pattern = split ? termPattern(searchTerms(query, 512)) : exact || undefined;
  const offsets: number[] = [];
  if (pattern) for (const m of text.matchAll(pattern)) offsets.push(m.index!, m.index! + m[0].length);
  return { split, pattern, offsets };
}

export function savedWindow(text: string, at: number, end: number) {
  const start = Math.max(0, at - 180);
  const line = text.lastIndexOf("\n", at - 1);
  const space = text.lastIndexOf(" ", start);
  let before = !start ? 0 : line >= start ? line + 1 : space >= start - 50 && space >= 0 ? space + 1 : start;
  let after = Math.min(text.length, Math.max(before + 640, end + 160));
  const next = text.indexOf(" ", after);
  if (next >= 0 && next - after < 50) after = next;
  if (before && /[\uDC00-\uDFFF]/.test(text[before])) before--;
  if (after < text.length && /[\uDC00-\uDFFF]/.test(text[after])) after++;
  return { before, after };
}

// Language cues suggest passages to inspect. They cannot establish an outcome.
const cues = [
  [
    "Change of direction",
    /\b(?:instead of|on second thought|actually,? (?:let|we|i)|changed my mind|switch(?:ed|ing)? (?:from|to)|roll(?:ed)? back|revert(?:ing|ed)?)\b/i,
  ],
  [
    "Set aside",
    /\b(?:shelv(?:e|ed|ing)|defer(?:red|ring)?|abandon(?:ed|ing)?|put .{1,48} on hold|skip (?:this|that|it) for now|no longer pursuing)\b/i,
  ],
  [
    "Decision",
    /\b(?:decid(?:e|ed) to|decision made|settled on|go with|let['’]s use|we chose|we will use)\b/i,
  ],
  [
    "Problem",
    /\b(?:regression|still (?:fails|broken|crashes)|root cause|keeps failing|blocked by|reproducible|workaround)\b/i,
  ],
  [
    "Implementation",
    /\b(?:implemented|refactored|migrated|replaced|fixed (?:the|a)|landed the)\b/i,
  ],
  [
    "Plan",
    /\b(?:next steps?|follow[- ]up|todo|plan to|i['’]ll|we should|propose to)\b/i,
  ],
] as const;
export function developmentCue(text: string) {
  for (const [label, pattern] of cues) {
    const match = pattern.exec(text);
    if (match) return { label, index: match.index };
  }
}
export type RecordedRow = {
  index: number;
  label: string;
  kind?: string;
  cue?: string;
  role?: string;
  excerpt: string;
  more: boolean;
  page: number;
  pages: number;
  record?: number;
  at?: number;
  key: string;
};
export type RecordedResult = {
  rows: RecordedRow[];
  detail?: string;
  offset: number;
  follow?: string | null;
  continued?: boolean;
  windowCursor: string;
  nextCursor: string | null;
  scanned: number;
  complete: boolean;
  unavailable: number;
  limited: number;
  truncated: boolean;
};
