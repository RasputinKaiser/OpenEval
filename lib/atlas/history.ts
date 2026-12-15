import {museum} from "./museum";
import type { Trace } from "./genealogy";
import { identity } from "./discovery";
const day = 86400000;
const cue = (t: Trace) =>
  /\b(?:crash|broken|failed|timeout|regression|incorrect|still failing)\b/i.test(
    t.text,
  );
const point = (t: Trace) => ({
  at: t.at,
  source: t.source,
  model: t.model,
  text: t.text.slice(0, 290),
  href: t.href,
  id: identity(t),
});
const patterns = [
  ["Parallel work", /\b(?:delegat\w*|sub[- ]?agents?|in parallel|fan out)\b/i],
  ["Verification", /\b(?:verify|test|benchmark|measure|validate|reproduce)\b/i],
  [
    "Performance",
    /\b(?:faster|performance|latency|memory usage|slow|optimi[zs]\w*)\b/i,
  ],
  [
    "Architecture",
    /\b(?:architecture|refactor|rewrite|migrate|modular|framework)\b/i,
  ],
  ["Design", /\b(?:design|polish|layout|typography|visuals?|readability)\b/i],
  [
    "Reported trouble",
    /\b(?:crash|broken|failed|timeout|regression|incorrect|still failing)\b/i,
  ],
] as const;
export const system =
  /^\s*(?:# (?:Sol worker|Worker|Batch|AGENTS)|The coordinator sent|The manager sent|You are |<|\[|Worker |Read.only |Revise the task artifact|Run the next Kickbacks|Produce a research brief )/i;

// A prompt enters the timeline at its timestamp. Museum eligibility starts
// at day 30, recent activity includes the exact boundary, and the older
// prompt filter changes on day 45. Expire on the first possible change.
export function nextHistoryChange(turns:ReadonlyArray<{at:number}>, now:number) {
  let next=now+day;
  for(const {at} of turns) {
    if(!Number.isFinite(at)||at<=0)continue;
    const month=at+30*day;
    if(at>now)next=Math.min(next,at);
    else if(month>now)next=Math.min(next,month);
    else if(month===now)next=Math.min(next,month+1);
    else if(at+45*day>now)next=Math.min(next,at+45*day);
  }
  return next;
}

export function history(
  turns: Trace[],
  group: (id: number) => string,
  label: (id: string) => string,
  now = Date.now(),
  exhibit=false,
) {
  const rows = turns
    .filter(
      (t) =>
        t.role === "user" && t.at > 0 && t.at <= now && !system.test(t.text),
    )
    .sort((a, b) => a.at - b.at);
  // Rows are chronological. Assign each one a UTC month once, then reuse
  // its position for every series, including months with zero matches.
  const months: string[] = [], denominator: number[] = [], monthOf: number[] = [];
  const by = new Map<string, Trace[]>(),
    dates = new Map<number, Set<string>>();
  for (const row of rows) {
    const month = new Date(row.at).toISOString().slice(0, 7);
    if (months.at(-1) !== month) {
      months.push(month);
      denominator.push(0);
    }
    const slot = months.length - 1;
    denominator[slot]++;
    monthOf.push(slot);
    const id = group(row.track),
      d = Math.floor(row.at / day);
    const list = by.get(id) ?? [];
    list.push(row);
    by.set(id, list);
    const ids = dates.get(d) ?? new Set<string>();
    ids.add(id);
    dates.set(d, ids);
  }
  const projects = [...by]
    .map(([id, list]) => {
      const bins = new Map<string, Trace[]>(),
        peers = new Map<string, Set<number>>();
      for (const t of list) {
        const d = Math.floor(t.at / day);
        const k = d + "/" + t.source;
        const bucket = bins.get(k) ?? [];
        bucket.push(t);
        bins.set(k, bucket);
        for (const other of dates.get(d) ?? [])
          if (other !== id) {
            const days = peers.get(other) ?? new Set<number>();
            days.add(d);
            peers.set(other, days);
          }
      }
      return {
        id,
        name: label(id),
        n: list.length,
        first: list[0].at,
        last: list[list.length - 1].at,
        sources: [...new Set(list.map((t) => t.source))],
        days: [...bins.values()].map((b) => ({
          at: b[0].at,
          source: b[0].source,
          n: b.length,
          issues: b.filter(cue).length,
          href: b[0].href,
        })),
        peers: [...peers]
          .map(([key, days]) => ({
            id: key,
            name: label(key),
            days: days.size,
          }))
          .sort((a, b) => b.days - a.days)
          .slice(0, 6),
      };
    })
    .sort((a, b) => b.n - a.n);
  const habits = patterns.map(([name, pattern]) => {
    const counts = months.map(() => 0);
    const matches: Trace[] = [];
    for (let i = 0; i < rows.length; i++) {
      if (!pattern.test(rows[i].text)) continue;
      counts[monthOf[i]]++;
      matches.push(rows[i]);
    }
    const projects = [...new Set(matches.map((t) => label(group(t.track))))];
    return {
      name,
      n: matches.length,
      counts,
      projects,
      samples: [
        ...new Set([
          matches[0],
          matches[Math.floor(matches.length / 2)],
          matches.at(-1),
        ]),
      ]
        .filter((t): t is Trace => !!t)
        .map(point),
    };
  });
  const recent = rows.filter((t) => now - t.at <= 30 * day);
  const terms = (s: string) =>
    [...new Set(s.toLowerCase().match(/[a-z][a-z0-9_.-]{5,}/g) ?? [])].filter(
      (x) =>
        !/(?:redacted|artifactid|instruction|github.com|rasputinkaiser|obviously|continue|please|should|system|existing|looking|working|implement|really|something|without|before|current|project|something|through|following|instead|update|another|everything|output|session|harness|application|thinking|folder|important|actual|especially|against|proceed)/.test(
          x,
        ),
    );
  const index = new Map<string, Trace[]>();
  for (const t of recent)
    for (const word of terms(t.text)) {
      const list = index.get(word) ?? [];
      if (list.length < 24) list.push(t);
      index.set(word, list);
    }
  const cards = rows.flatMap((t) => {
    if (now - t.at < 45 * day || t.text.length < 45) return [];
    const overlap = new Map<Trace, string[]>();
    for (const word of terms(t.text))
      for (const other of index.get(word) ?? []) {
        if (t.track === other.track || t.text === other.text) continue;
        const shared = overlap.get(other) ?? [];
        shared.push(word);
        overlap.set(other, shared);
      }
    const best = [...overlap].sort((a, b) => b[1].length - a[1].length)[0];
    if (!best || best[1].length < 2) return [];
    const [other, shared] = best;
    return [
      {
        then: point(t),
        recent: point(other),
        shared: shared.slice(0, 6),
        gap: Math.floor((other.at - t.at) / day),
        name: label(group(t.track)),
      },
    ];
  });
  const used = new Set<string>();
  const feed = cards
    .sort((a, b) => b.shared.length - a.shared.length || b.gap - a.gap)
    .filter((x) => {
      if (used.has(x.recent.id) || used.has(x.shared.slice(0, 2).join("/")))
        return false;
      used.add(x.recent.id);
      used.add(x.shared.slice(0, 2).join("/"));
      return true;
    })
    .slice(0, 40);
  return { nextChange:nextHistoryChange(turns,now), months, denominator, projects, habits, feed, count: rows.length,museum:exhibit?museum(rows,group,label,now):undefined };
}
