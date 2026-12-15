// Labels shared by the route switcher and the transcript return link.
export const historyDestinations = [
  ["/passages#corpus=live","Session index","Search live revisions only"],
  ["/search","Search history","Find words in session titles and messages"],
  ["/passages#corpus=archive","Search archived captures","Find dialogue in verified JSONL history"],
  ["/passages#corpus=tail","Search growing logs","Search large Codex and Claude sessions"],
  ["/collection/reading#research","Research library","Find saved searches, workspaces, notes and excerpts"],
  ["/passages","Deep search","Find exact phrases and similar passages across indexed conversations"],
  ["/diagnostics","Diagnostics","Inspect refresh times, memory, storage and index coverage"],
  [
    "/collection?view=library",
    "Session library",
    "Browse transcripts, projects and models",
  ],
  ["/collection/reading", "Reading library", "Recent reading, saved excerpts and notes"],
  ["/investigate","Investigate","Read transcripts alongside commits, source and ideas"],
  ["/inventions", "Invention atlas", "Recurring ideas and long gaps"],
  [
    "/inventions#rebuild",
    "Feature history",
    "Reconstruct a forgotten implementation",
  ],
  [
    "/inventions#bridges",
    "Implementation lineage",
    "Compare source across generations",
  ],
  ["/inventions#types", "Type graph", "Inspect dependencies and Godot scenes"],
  ["/inventions#film", "Documentary", "Play a feature’s history"],
  [
    "/chronicle",
    "Development replay",
    "Review code and conversations by commit",
  ],
  [
    "/chronicle#lost",
    "Lost implementations",
    "Find removed code and abandoned experiments",
  ],
  ["/chronicle#matches", "Commit matches", "Connect conversations to Git"],
  ["/chronicle#evolution", "Symbol history", "Follow functions and renames"],
  ["/chronicle#compare", "Architecture", "Compare two revisions"],
  ["/lab", "Source history", "Inspect a Git snapshot"],
  ["/lab#find", "Source explorer", "Search source by concept"],
  ["/research", "Project research", "Investigate files and project evidence"],
  ["/museum", "Project museum", "Browse historical exhibits"],
  ["/studio", "Research studio", "Explore questions and reports"],
  ["/atlas", "Activity atlas", "Rediscover earlier conversations"],
  ["/atlas#biography", "Project biographies", "Read project narratives"],
] as const;
export function originLabel(raw: string) {
  if (
    !raw.startsWith("/") ||
    raw.startsWith("//") ||
    raw.includes("\\") ||
    raw.length > 4096
  )
    return;
  const u = new URL(raw, "https://local.invalid");
  if (u.origin !== "https://local.invalid") return;
  const mode = u.hash.split("?")[0];
  if (u.pathname === "/collection" && u.searchParams.get("view") === "library")
    return "Session library";
  if (u.pathname === "/collection") {
    if (u.searchParams.get("q")?.trim()) return "search results";
    if (u.searchParams.get("section") === "sessions" || mode === "#sessions") return "sessions";
  }
  const simple: Record<string, string> = {
    "/collection": "Collection",
    "/collection/timeline": "Timeline",
    "/mining": "Transcript mining",
    "/telemetry": "Telemetry",
    "/live": "Live",
  };
  return (
    simple[u.pathname] ??
    historyDestinations.find(([path]) => path === u.pathname + mode)?.[1] ??
    historyDestinations.find(([path]) => path === u.pathname)?.[1]
  );
}

// Internal reader jumps can change the turn, revision or filter. Only restore
// a route for the same source and session, or a just-resolved legacy hit.
export function readerReturn(saved: unknown, current: string, now = Date.now()) {
  if (!saved || typeof saved !== "object") return;
  const { from, to, at, resolvedSessionId } = saved as Record<string,unknown>;
  if (typeof from !== "string" || typeof to !== "string" || typeof at !== "number" ||
      !Number.isFinite(at) || at > now || now - at > 12 * 3600000) return;
  const label = originLabel(from);
  if (!label || !to.startsWith("/collection/session?") || !current.startsWith("/collection/session?")) return;
  if (to !== current) {
    const target = new URLSearchParams(to.slice(to.indexOf("?")+1));
    const reader = new URLSearchParams(current.slice(current.indexOf("?")+1));
    if (!reader.get("sourceId") || !reader.get("sessionId") || target.get("sourceId") !== reader.get("sourceId")) return;
    if (target.has("sessionId")) {
      if (target.get("sessionId") !== reader.get("sessionId")) return;
    } else if (target.has("excerpt")) {
      if (!resolvedSessionId || resolvedSessionId !== reader.get("sessionId")) return;
    } else if (!target.has("pathHint") || !target.get("find") || target.get("find") !== reader.get("find") ||
               now - at > 60000 || label !== "search results") return;
  }
  return { href: from, label };
}

// The excerpt in a result URL identifies a specific indexed revision. Restore
// that result only when it is still uniquely present in the same search.
export function returnedResult(saved: unknown, current: string, links: string[], now = Date.now()) {
  if (!saved || typeof saved !== "object" || !("to" in saved) || typeof saved.to !== "string") return;
  const origin = readerReturn(saved, saved.to, now);
  if (origin?.label !== "search results" || origin.href !== current) return;
  const i = links.indexOf(saved.to);
  if (i === -1 || links.lastIndexOf(saved.to) !== i) return;
  return i;
}
