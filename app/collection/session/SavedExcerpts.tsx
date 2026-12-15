import Link from "next/link";
import { Archive } from "lucide-react";
import { HighlightText } from "@/components/TranscriptSearch";
import { literalPattern } from "@/lib/live/reader-text";
import type { readFtsExcerpt } from "@/lib/live-cache";
import { collectPathUsernames, redactDisplay } from "@/lib/redaction";
import { allCollectionSources } from "@/lib/collection/sources";

type Saved = NonNullable<ReturnType<typeof readFtsExcerpt>>;

// FTS can match words in different parts of the session. Prefer a literal
// phrase, then the first matching term. Keep the rest available in place.
function Passage({ label, text, query }: {label: string; text: string; query: string}) {
  if (!text.trim()) return null;
  let pos = -1;
  let term = "";
  for (const word of [query, ...query.split(/\s+/u)]) {
    const part = word.replace(/\*$/, "");
    if (!part) continue;
    pos = text.search(literalPattern(part));
    if (pos !== -1) { term = part; break; }
  }
  const start = Math.max(0, pos - 280);
  const line = text.lastIndexOf("\n", pos);
  const space = text.lastIndexOf(" ", start);
  const before = start === 0 ? 0 : line >= start ? line + 1 : space >= start - 60 && space >= 0 ? space + 1 : start;
  const stop = before + 1200;
  const next = text.indexOf(" ", stop);
  const end = next >= 0 && next - stop < 60 ? next : Math.min(stop, text.length);
  const passage = (start: number, stop?: number) => <p>
    <HighlightText text={text.slice(start, stop)} query={term}/>
  </p>;
  return <article>
    <h2>{label}</h2>
    {before > 0 && <details><summary>Earlier text</summary>{passage(0,before)}</details>}
    {passage(before,end)}
    {end < text.length && <details><summary>More saved text</summary>{passage(end)}</details>}
  </article>;
}

export default function SavedExcerpts({ entry, find }: {entry: Saved; find: string}) {
  const users = new Set<string>();
  for (const field of [entry.file, entry.project, entry.userText, entry.assistantText, entry.title]) {
    collectPathUsernames(field, users);
  }
  const show = (value: string) => redactDisplay(value, {usernames: users, secrets:true});
  const source = allCollectionSources().find(s => s.id === entry.sourceId)?.label ?? entry.sourceId;
  const when = entry.at > 0 && entry.at < 8.64e15 ? new Date(entry.at).toLocaleDateString("en-US", {dateStyle:"medium"}) : "";
  const query = show(find);
  return <div className="saved-excerpts">
    <small><Archive size={16} aria-hidden/> Saved excerpts · {show(source)}{when && " · " + when}</small>
    <h1>{show(entry.title) || "Saved conversation"}</h1>
    <p>The original transcript is unavailable or has changed. These excerpts come from the search index.
      They’re grouped by speaker and can have gaps.</p>
    <Passage label="Your prompts" text={show(entry.userText)} query={query}/>
    <Passage label="Assistant and tool output" text={show(entry.assistantText)} query={query}/>
    {query.length >= 2 && query.length <= 160 && <Link className="reader-start" prefetch={false}
      href={"/passages#" + new URLSearchParams({ corpus: "archive", q: query })}>
      Search archived transcripts
    </Link>}
  </div>;
}
