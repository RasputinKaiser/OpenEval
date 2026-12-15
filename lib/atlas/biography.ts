import {trailBuilder,type Inspect} from "./trail";
import type { Trace } from "./genealogy";
import { identity } from "./discovery";
const day = 86400000;
const stop = new Set(
  "maybe probably pretty thats theres active artifact wanted ahead harnesses improve improvements significantly amazing awesome absolutely actually afterwards proceed havent instead previous related support application better really would possibly youll youve your thing resources platforms platform across think anyway doing please github rasputinkaiser file agent-commands internal result include above however next user-request vscode before previous works allow should global given whats important write update details current also markdown scratchpad temporary assistant instructions effort contract worker tasks against especially while polish including things library possible nicer higher based builtin exists document exact provide literal individual wonder lacking outside changes specific finish create allowed written continue coverage looking other based earlier thank stuff multiple reference according coordinator manager another starting something everyone stuff kinda rather exists allowed actually would should further yourself always individual wonder through going composer-images target avoid running system additional exactly thanks indeed instead until issue users previous debug user-request possible included available necessary agent tools assets review remove alongside the your with without about like would could should which this these that there what where when why have been doing just make want will they them then also some need dont please only using through into from being work change code review report test tests update file files project agent agents system more even still issues their other after before while each what here really think good than again thing things also please ensure enough never task should root chat skill skills return current read actual existing based continue over above first next last much take further done implement best instead different must around available path paths tools time really better changes openai handoff working always very model models user response output full instructions specific provide under inspect run running needed context details include following default branch evidence does help multiple local small used check ensure explicit exact analyze analysis data approach requested edit directory session sessions command commands tool source target action actions given skip state repo anything final result results allowed summary starts once only visually obviously something inside outside found where users redacted home desktop documents verify build testing implementation maintain question message commit currently assistant parts complete content memory before make remain feature system case example".split(
    " ",
  ),
);
const ignore =
  /^\s*(?:<|\[|# (?:Batch|Worker|Task|Sol )|The coordinator sent|The manager sent|Use the \*\*plugin-|You are |Worker |Read.only |Revise the task artifact|Your task is)/i;
function words(t: string) {
  return [
    ...new Set(
      (
        t.toLowerCase().match(/[a-z][a-z0-9_-]{4,}(?:\.[a-z]{2,5})?/g) ?? []
      ).filter(
        (x) =>
          !stop.has(x) &&
          x.length < 32 &&
          !/^(?:https|github|openeval|claude|codex|hermes|markdown|safety|sandbox|prompt|command|runtime|permission|instruction|ag[ée]nt)/.test(
            x,
          ),
      ),
    ),
  ].slice(0, 45);
}
const point = (t: Trace) => ({
  id: identity(t),
  at: t.at,
  source: t.source,
  project: t.project,
  href: t.href,
  text: t.text,
  model: t.model,
});
const kind = (t: Trace) =>
  /\b(?:instead|revert|scrap|undo|changed my mind)\b/i.test(t.text)
    ? "Revision"
    : /\b(?:crash|bug|regression|broken|failed|wrong|doesn.t work|still failing)\b/i.test(
          t.text,
        )
      ? "Problem"
      : /\b(?:test|verify|measure|benchmark|validate)\b/i.test(t.text)
        ? "Verification"
        : /\b(?:implement|add|fix|make|build|create)\b/i.test(t.text)
          ? "Request"
          : "Discussion";

export function chronicle(turns: Trace[], family: (id: number) => string, inspect?:Inspect) {
  const worker = new Map<string, Trace[]>();
  for (const t of turns) {
    if (
      t.role !== "user" ||
      !/^\s*(?:# (?:Sol worker|Worker|Batch)|You are (?:a |the )?(?:worker|subagent)|Worker |The coordinator sent|The manager sent)/i.test(
        t.text,
      )
    )
      continue;
    const list = worker.get(t.source) ?? [];
    list.push(t);
    worker.set(t.source, list);
  }
  const seen = new Set<string>();
  const rows = turns
    .filter((t) => {
      const k = t.text.toLowerCase().replace(/\s+/g, " ").slice(0, 180);
      if (
        t.role !== "user" ||
        !t.at ||
        k.length < 20 ||
        ignore.test(k) ||
        seen.has(k)
      )
        return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.at - b.at);
  const terms = new Map<string, Trace[]>();
  const months = new Map<string, Trace[]>();
  for (const t of rows) {
    const m = new Date(t.at).toISOString().slice(0, 7);
    const group = months.get(m) ?? [];
    group.push(t);
    months.set(m, group);
    for (const w of words(t.text)) {
      const list = terms.get(w) ?? [];
      list.push(t);
      terms.set(w, list);
    }
  }
  // Anchor every quoted clause to a prompt containing the thread term.
  const stories = [...terms]
    .flatMap(([topic, list]) => {
      const first = list[0],
        last = list.at(-1)!;
      const days = Math.floor((last.at - first.at) / day);
      if (!days || list.length < 2) return [];
      const turning = list
        .slice(1, -1)
        .find((t) => ["Problem", "Revision", "Verification"].includes(kind(t)));
      const points = (turning ? [first, turning, last] : [first, last]).map(
        (t) => {
          const clause =
            t.text
              .split(/(?<=[!?.])\s+|\n+/)
              .find((x) => x.toLowerCase().includes(topic)) ?? t.text;
          const start = Math.max(0, clause.toLowerCase().indexOf(topic) - 80);
          const quote =
            (start ? "…" : "") +
            clause.slice(start, start + 192).trim() +
            (start + 192 < clause.length ? "…" : "");
          return { ...point(t), kind: kind(t), quote };
        },
      );
      const shared = words(first.text).filter(
        (w) => w !== topic && words(last.text).includes(w),
      );
      const score =
        (turning ? 6 : 0) +
        Math.log2(days + 1) +
        Math.min(5, shared.length) * 2 +
        Math.log2(list.length) +
        (first.source !== last.source ? 2 : 0);
      return [{ topic, points, days, score, n: list.length, shared }];
    })
    .sort((a, b) => b.score - a.score);
  const used = new Set<string>();
  const buildTrail=trailBuilder(turns,inspect);
  const threads = stories
    .filter((s) => {
      const first = s.points[0].id,
        last = s.points.at(-1)!.id;
      if (used.has(first) || used.has(last)) return false;
      used.add(first);
      used.add(last);
      return true;
    })
    .slice(0, 12).map(s=>({...s,trail:buildTrail(s.topic,terms.get(s.topic)!)}))
    .sort((a,b)=>Number(b.trail.events.some(e=>e.reports.length))-Number(a.trail.events.some(e=>e.reports.length))||Number(b.trail.total>0)-Number(a.trail.total>0));
  const chapters = [...months].map(([month, items]) => {
    const scores = new Map<string, number>(),
      counts: Record<string, number> = {};
    for (const t of items) {
      const stage = kind(t);
      counts[stage] = (counts[stage] ?? 0) + 1;
      for (const w of words(t.text)) scores.set(w, (scores.get(w) ?? 0) + 1);
    }
    const rank = [...scores]
      .map(([w, n]) => ({
        w,
        n,
        score: n * Math.log(2 + rows.length / (terms.get(w)?.length ?? 1)),
      }))
      .sort((a, b) => b.score - a.score);
    const topics = rank.slice(0, 4).map((x) => x.w);
    const chosen = [
      items[0],
      ...["Request", "Problem", "Revision", "Verification"].map((k) =>
        items.find((t) => kind(t) === k),
      ),
      items.at(-1),
    ];
    const events = [...new Set(chosen)]
      .filter((t): t is Trace => !!t)
      .sort((a, b) => a.at - b.at)
      .map((t) => ({ ...point(t), kind: kind(t) }));
    const sources = [...new Set(items.map((t) => t.source))];
    const chats = new Set(items.map((t) => t.track)).size;
    const headline =
      topics
        .slice(0, 2)
        .map((t) => t.charAt(0).toUpperCase() + t.slice(1))
        .join(" & ") || "Recorded conversations";
    const anchor =
      items.find((t) => topics[0] && words(t.text).includes(topics[0])) ??
      items[0];
    const repeated = rank
      .filter((x) => x.n > 1)
      .slice(0, 3)
      .map((x) => x.w + " (" + x.n + ")");
    const earlier = rows.filter((t) => t.at < items[0].at);
    const priorSources = new Set(earlier.map((t) => t.source));
    const joined = sources.filter((n) => !priorSources.has(n));
    const carried = topics.filter((w) =>
      terms.get(w)?.some((t) => t.at < items[0].at),
    );
    const narrative = [
      items.length +
        " distinct prompts across " +
        chats +
        " " +
        (chats === 1 ? "chat" : "chats") +
        " in " +
        sources.join(", ") +
        ".",
      earlier.length && joined.length
        ? "First observed here from " + joined.join(", ") + "."
        : "",
      carried.length
        ? "Earlier themes resurfaced around " + carried.join(", ") + "."
        : "",
      repeated.length
        ? "Recurring terms included " + repeated.join(", ") + "."
        : "",
      counts.Problem || counts.Verification
        ? (counts.Problem ?? 0) +
          " problem cues and " +
          (counts.Verification ?? 0) +
          " verification cues."
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    return {
      mix: sources.map((source) => ({
        source,
        n: items.filter((t) => t.source === source).length,
      })),
      month,
      anchor: point(anchor),
      headline,
      narrative,
      topics,
      sources,
      counts,
      n: items.length,
      events,
    };
  });
  const returns = [...terms]
    .flatMap(([word, list]) => {
      if (list.length < 2 || list.length > 90) return [];
      let best: { a: Trace; b: Trace; gap: number } | undefined;
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1],
          b = list[i],
          gap = Math.floor((b.at - a.at) / day);
        if (a.track === b.track || gap < 7) continue;
        if (!best || gap > best.gap) best = { a, b, gap };
      }
      if (!best) return [];
      const { a, b, gap } = best;
      const shared = words(a.text).filter((w) => words(b.text).includes(w));
      const projects = [
        ...new Set(list.map((t) => family(t.track)).filter(Boolean)),
      ];
      const sources = [...new Set(list.map((t) => t.source))];
      const problems = list.filter((t) => kind(t) === "Problem").length;
      return [
        {
          word,
          gap,
          shared,
          projects,
          sources,
          problems,
          n: list.length,
          a: point(a),
          b: point(b),
          score:
            gap + Math.min(6, shared.length) * 23 + Math.min(problems, 4) * 9,
        },
      ];
    })
    .sort((a, b) => b.score - a.score);
  const unique = new Set<string>();
  return {
    threads,
    workers: [...worker].map(([source, ts]) => ({
      source,
      count: ts.length,
      chats: new Set(ts.map((t) => t.track)).size,
      sample: point(ts[0]),
    })),
    chapters,
    count: rows.length,
    first: rows[0]?.at,
    last: rows.at(-1)?.at,
    returns: returns
      .filter((r) => {
        const k = r.a.id + r.b.id;
        if (unique.has(k)) return false;
        unique.add(k);
        return true;
      })
      .slice(0, 100),
  };
}
