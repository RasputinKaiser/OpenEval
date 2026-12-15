import Link from "next/link";
import { Archive } from "lucide-react";
import SavedPassage from "./SavedPassage";
import type { readFtsExcerpt } from "@/lib/live-cache";
import { collectPathUsernames, redactDisplay } from "@/lib/redaction";
import { allCollectionSources } from "@/lib/collection/sources";

type Saved = NonNullable<ReturnType<typeof readFtsExcerpt>>;

export default function SavedExcerpts({ entry, find }: {entry: Saved; find: string}) {
  const users = new Set<string>();
  for (const field of [entry.file, entry.project, entry.userText, entry.assistantText, entry.title]) {
    collectPathUsernames(field, users);
  }
  const show = (value: string) => redactDisplay(value, {usernames: users, secrets:true});
  const source = allCollectionSources().find(s => s.id === entry.sourceId)?.label ?? entry.sourceId;
  const when = entry.at > 0 && entry.at < 8.64e15 ? new Date(entry.at).toLocaleDateString("en-US", {dateStyle:"medium"}) : "";
  const query = show(find);
  return <div className="saved-excerpts" key={entry.sourceId + "/" + entry.at + "/" + query}>
    <small><Archive size={16} aria-hidden/> Saved excerpts · {show(source)}{when && " · " + when}</small>
    <h1>{show(entry.title) || "Saved conversation"}</h1>
    <p>The original transcript is unavailable or has changed. These excerpts come from the search index.
      They’re grouped by speaker and can have gaps.</p>
    <SavedPassage label="Your prompts" text={show(entry.userText)} query={query}/>
    <SavedPassage label="Assistant and tool output" text={show(entry.assistantText)} query={query}/>
    {query.length >= 2 && query.length <= 160 && <Link className="reader-start" prefetch={false}
      href={"/passages#" + new URLSearchParams({ corpus: "archive", q: query })}>
      Search archived transcripts
    </Link>}
  </div>;
}
