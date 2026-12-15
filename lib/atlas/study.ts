import type { Trace } from "./genealogy";
import { words } from "./museum";
import { system } from "./history";
import { projectFiles } from "./project-files";
import type { Inspect } from "./trail";
export type StudyParams = {
  group?: string;
  since?: string;
  until?: string;
  feature?: string;
  fileRef?: string;
  fileQuery?: string;
  room?: string;
};
const day = 86400000;
const fields = [
  [
    "Design",
    /\b(layout|design|visual|typography|colou?r|polish|readability|style|interface|ux|ui)\b/i,
  ],
  [
    "Performance",
    /\b(faster|optimi[sz]\w*|latency|memory|performance|speed|slow|framerate|fps)\b/i,
  ],
  [
    "Reliability",
    /\b(failure|bug|crash\w*|reliab\w*|regression|broken|stability|failed|fix)\b/i,
  ],
  ["Verification", /\b(test\w*|validate|verify|benchmark|confirm|measure)\b/i],
  [
    "Architecture",
    /\b(architecture|framework|engine|refactor|structure|storage|modular|migrate)\b/i,
  ],
  [
    "Experiments",
    /\b(experiment\w*|prototype|what if|sandbox|proof of concept|mockup|try out)\b/i,
  ],
  ["Delegation", /\b(delegat\w*|sub[- ]?agents?|parallel|workers?)\b/i],
  [
    "Automation",
    /\b(automatic\w*|watcher|monitor|automation|pipeline|workflow|script)\b/i,
  ],
] as const;
const files = (s: string) =>
  [
    ...new Set(
      s.match(
        /[\w.-]+\.(?:tsx?|jsx?|mjs|py|swift|gd|css|cpp|rs|go|lua|cs|md|sql|gdshader)\b/gi,
      ) ?? [],
    ),
  ].slice(0, 10);
const count = (values: string[], limit = 8) => {
  const freq = new Map<string, number>();
  for (const v of values) freq.set(v, (freq.get(v) ?? 0) + 1);
  return [...freq]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, n]) => ({ name, n }));
};
const month = (t: Trace) => new Date(t.at).toISOString().slice(0, 7);
function samples<T>(rows: T[]) {
  return rows.length
    ? [
        ...new Set([
          rows[0],
          rows[Math.floor(rows.length / 2)],
          rows[rows.length - 1],
        ]),
      ]
    : [];
}
export function study(
  input: Trace[],
  group: (id: number) => string,
  label: (id: string) => string,
  p: StudyParams,
  inspect?: Inspect,
  now = Date.now(),
) {
  const from = p.since ? Date.parse(p.since + "T00:00:00Z") : 1;
  const through = Math.min(
    now,
    p.until ? Date.parse(p.until + "T00:00:00Z") + day - 1 : now,
  );
  const rows = input
    .filter(
      (t) =>
        t.at >= from &&
        t.at <= through &&
        t.role === "user" &&
        !system.test(t.text),
    )
    .sort((a, b) => a.at - b.at || a.turn - b.turn);
  const by = new Map<string, Trace[]>();
  for (const t of rows) {
    const key = group(t.track),
      list = by.get(key) ?? [];
    list.push(t);
    by.set(key, list);
  }
  const point = (t: Trace) => ({
    href: t.href,
    source: t.source,
    at: t.at,
    turn: t.turn,
    project: label(group(t.track)),
    text: t.text.slice(0, 380),
  });
  const dimensions = (list: Trace[]) =>
    fields.map(([, rx]) => list.filter((t) => rx.test(t.text)));
  const projects = [...by]
    .map(([id, list]) => ({
      id,
      name: label(id),
      n: list.length,
      values: dimensions(list).map((a) => a.length),
    }))
    .sort((a, b) => b.n - a.n);
  const selected = p.group ?? "";
  const scope = selected ? (by.get(selected) ?? []) : rows;
  const terms =
    p.feature?.trim().toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const matches = scope.filter((t) =>
    terms.every((w) => t.text.toLowerCase().includes(w)),
  );
  const textWords = (t: Trace) =>
    words(t.text).filter(
      (w) =>
        !terms.includes(w) &&
        ![
          "anything",
          "where",
          "overall",
          "which",
          "would",
          "could",
          "therefore",
          "everything",
          "please",
          "myself",
          "these",
          "those",
          "using",
        ].includes(w),
    );
  const features = count(matches.flatMap(textWords), 12);
  const traits = dimensions(scope).map((set, i) => ({
    name: fields[i][0],
    n: set.length,
    examples: samples(set).map(point),
  }));
  const related = projects
    .filter((x) => x.id !== selected && x.n >= 5 && scope.length >= 5)
    .map((x) => ({
      ...x,
      distance: Math.sqrt(
        x.values.reduce(
          (sum, n, i) => sum + (n / x.n - traits[i].n / scope.length) ** 2,
          0,
        ) / fields.length,
      ),
    }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 6);
  const months = [...new Set(matches.map(month))].map((key) => {
    const list = matches.filter((t) => month(t) === key);
    return {
      key,
      days: Array.from(
        {
          length: new Date(
            Date.UTC(+key.slice(0, 4), +key.slice(5), 0),
          ).getUTCDate(),
        },
        (_, i) => {
          const events = list.filter(
            (t) => new Date(t.at).getUTCDate() === i + 1,
          );
          return {
            key: String(i + 1).padStart(2, "0"),
            n: events.length,
            sources: count(
              events.map((t) => t.source),
              30,
            ),
          };
        },
      ),
      n: list.length,
      priority: dimensions(list)
        .map((v, i) => ({ name: fields[i][0], n: v.length }))
        .filter((x) => x.n > 0)
        .sort((a, b) => b.n - a.n)[0],
      topics: count(list.flatMap(textWords), 4),
      projects: count(
        list.map((t) => label(group(t.track))),
        3,
      ),
      sources: count(list.map((t) => t.source)),
      examples: samples(list).map(point),
    };
  });
  const mentioned = count(
    matches.flatMap((t) => files(t.text)),
    80,
  );
  // Co-occurrence is within a single prompt. A linked tool action is scoped to
  // its recorded parent and must itself fall inside the selected interval.
  const graphRows =
    matches.length > 500
      ? Array.from(
          { length: 500 },
          (_, i) => matches[Math.round((i * (matches.length - 1)) / 499)],
        )
      : matches;
  const nodes = new Map<
    string,
    {
      type: string;
      name: string;
      refs: Trace[];
      actions: { href: string; event: string; at: number }[];
    }
  >();
  for (const t of graphRows) {
    const add = (
      type: string,
      name: string,
      action?: { href: string; event: string; at: number },
    ) => {
      const key = type + "/" + name;
      const node = nodes.get(key) ?? { type, name, refs: [], actions: [] };
      if (node.refs.at(-1) !== t) node.refs.push(t);
      if (action && node.actions.length < 4) node.actions.push(action);
      nodes.set(key, node);
    };
    add("Project", label(group(t.track)));
    for (const f of files(t.text)) add("File", f);
    for (const w of textWords(t)) add("Feature", w);
    if (fields[5][1].test(t.text)) add("Experiment", "Prototype wording");
    if (fields[2][1].test(t.text)) add("Problem", "Trouble or fix wording");
    if (p.room === "graph")
      for (const a of inspect?.(t, from, through) ?? []) {
        if (!a.at || a.at < from || a.at > through) continue;
        add(a.issue ? "Failure" : "Operation", a.issue ?? a.event, {
          href: a.href,
          event: a.issue ?? a.event,
          at: a.at,
        });
      }
  }
  const chosen = [
    "Feature",
    "Project",
    "File",
    "Operation",
    "Experiment",
    "Problem",
    "Failure",
  ].flatMap((type) =>
    [...nodes.values()]
      .filter((n) => n.type === type)
      .sort((a, b) => b.refs.length - a.refs.length)
      .slice(0, type === "Feature" ? 6 : 3),
  );
  const graph = chosen.map((n, i) => {
    const refs = new Set(n.refs);
    const links = chosen.flatMap((m, j) => {
      if (i === j) return [];
      const shared = m.refs.filter((t) => refs.has(t));
      return shared.length
        ? [{ to: j, n: shared.length, example: point(shared[0]) }]
        : [];
    });
    return {
      name: n.name,
      type: n.type,
      n: n.refs.length,
      examples: samples(n.refs).map(point),
      actions: n.actions,
      links,
    };
  });
  const live =
    p.room === "files" && !!selected && !p.until && !p.since
      ? projectFiles(
          [...new Set(scope.map((t) => t.project))],
          p.fileQuery ?? "",
          p.fileRef ?? "",
          mentioned.map((f) => f.name),
        )
      : undefined;
  return {
    projects,
    selected,
    n: scope.length,
    count: matches.length,
    first: matches[0]?.at,
    last: matches.at(-1)?.at,
    traits,
    related,
    months,
    features,
    graph,
    sampleSize: graphRows.length,
    mentioned,
    live,
    highlights: samples(matches).map(point),
    recent: matches.slice(-10).reverse().map(point),
    sources: count(matches.map((t) => t.source)),
    leaders: count(
      matches.map((t) => label(group(t.track))),
      5,
    ),
  };
}
