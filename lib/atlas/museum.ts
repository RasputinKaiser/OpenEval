import type { Trace } from "./genealogy";
import { identity } from "./discovery";
import { reportStage, type Inspect } from "./trail";
const day = 86400000;
const month = (t: Trace) => new Date(t.at).toISOString().slice(0, 7);
const signal =
  /\b(?:design|visuals?|layout|font|colou?rs?|typography|polish|readability|interface|aesthetic|mobile|texture|lighting|animation|style|navigation)\b/i;
const experimental =
  /\b(?:prototype|experiment|proof of concept|explore|sandbox|what if|try out|concept|mockup|idea|demo)\b/i;
const proposal =
  /\b(?:wish|want|would like|should|could we|can we|plan to|eventually|let.s build|add support|implement)\b/i;
const stop = new Set(
  "above below verify obviously types contents macos identifier translated library hello composer-images artifact response executed returned showing reply exactly python3 local-agent-mode-sessions immediate would should please really something project instead before after while about could think these those there their cannot other still being everything system actually using already little whole through better improve update changes things working alongside existing always especially further afterwards continue current sessions session agents assistant based support github rasputinkaiser files instructions command codex claude hemlock hermes worktree openeval users making agent tools complete differently first every task output context proceed perhaps wanted entire again access without review answer create request implementation implement design tests going include change application visual visuals looking inspect desktop documents never things scope allowed important features much think maybe issue issues tasks directory transcript model models prompt projects specific current testing another right self scratch report default skill skills branch nothing exact evidence local machine language process requirements respond messages results details analysis memory errors suggestions problem start previous thats following actually having further different really stuff".split(
    " ",
  ),
);
export function words(text: string) {
  return [
    ...new Set(
      (text.toLowerCase().match(/[a-z][a-z0-9_-]{4,25}/g) ?? []).filter(
        (w) =>
          !stop.has(w) &&
          !/^https|^redacted|^agent|^instruct|^session|^prompt|[0-9]{3}|^plugin_|^[a-f0-9]{7,}$|^local-agent/.test(
            w,
          ),
      ),
    ),
  ].slice(0, 26);
}
const point = (t: Trace) => ({
  id: identity(t),
  at: t.at,
  source: t.source,
  href: t.href,
  turn: t.turn,
  text: t.text.slice(0, 300),
});
type Group = (track: number) => string;
type Label = (id: string) => string;
function top(values: string[], limit = 4) {
  const freq = new Map<string, number>();
  for (const w of values) freq.set(w, (freq.get(w) ?? 0) + 1);
  return [...freq]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, n]) => ({ name, n }));
}
function buckets<T>(rows: T[], key: (t: T) => string) {
  const map = new Map<string, T[]>();
  for (const t of rows) {
    const k = key(t),
      list = map.get(k) ?? [];
    list.push(t);
    map.set(k, list);
  }
  return map;
}
export function museum(rows: Trace[], group: Group, label: Label, now: number) {
  const dated = rows
    .filter((t) => t.role === "user" && t.at <= now && t.at > 0)
    .sort((a, b) => a.at - b.at);
  const item = (t: Trace) => ({
    ...point(t),
    group: group(t.track),
    project: label(group(t.track)),
  });
  const lex = new Map(dated.map((t) => [t, words(t.text)]));
  const terms = (t: Trace) => lex.get(t)!;
  const archive = dated.filter(
    (t) => t.text.length >= 38 && terms(t).length >= 2,
  );
  const periods = [...buckets(dated, month)].map(([key, list]) => {
    const design = list.filter((t) => signal.test(t.text));
    return {
      key,
      n: list.length,
      projects: top(list.map((t) => label(group(t.track)))),
      sources: top(
        list.map((t) => t.source),
        30,
      ),
      design: design.length,
      examples: design
        .filter((t) => t.text.length >= 36)
        .slice(0, 4)
        .map(item),
      topics: top(list.flatMap(terms), 6),
    };
  });
  const exhibitions = [...buckets(dated, (t) => group(t.track))]
    .map(([id, list]) => {
      const good = list.filter((t) => t.text.length >= 38 && terms(t).length);
      const pieces = good.length ? good : list;
      const counts = new Map<string, number>();
      for (const t of list)
        counts.set(month(t), (counts.get(month(t)) ?? 0) + 1);
      return {
        id,
        name: label(id),
        n: list.length,
        first: list[0].at,
        last: list.at(-1)!.at,
        months: periods.map((p) => counts.get(p.key) ?? 0),
        sources: top(
          list.map((t) => t.source),
          30,
        ),
        topics: top(list.flatMap(terms), 6),
        pieces: [
          ...new Set([
            pieces[0],
            pieces[Math.floor(pieces.length / 2)],
            pieces.at(-1)!,
          ]),
        ].map(item),
      };
    })
    .sort((a, b) => b.n - a.n);
  const harnesses = [...buckets(dated, (t) => t.source)].map(
    ([name, list]) => ({
      name,
      first: item(list[0]),
      latest: item(list.at(-1)!),
      n: list.length,
      months: periods.map(
        (p) => p.sources.find((x) => x.name === name)?.n ?? 0,
      ),
    }),
  );
  const posts = new Map<string, Trace[]>();
  for (const t of archive)
    for (const w of terms(t)) {
      const refs = posts.get(w) ?? [];
      refs.push(t);
      posts.set(w, refs);
    }
  const links = archive
    .flatMap((t) => {
      const matches = new Map<Trace, string[]>();
      for (const w of terms(t)) {
        const list = posts.get(w)!;
        if (list.length > 48) continue;
        for (const b of list) {
          if (
            b.at - t.at < day ||
            group(t.track) === group(b.track) ||
            t.text === b.text ||
            label(group(t.track)) === "Unassigned" ||
            label(group(b.track)) === "Unassigned"
          )
            continue;
          const same = matches.get(b) ?? [];
          same.push(w);
          matches.set(b, same);
        }
      }
      const best = [...matches]
        .filter(([, shared]) => shared.length >= 2)
        .sort((a, b) => b[1].length - a[1].length)[0];
      if (!best) return [];
      const [b, shared] = best;
      return [
        {
          a: item(t),
          b: item(b),
          shared: shared.slice(0, 5),
          days: Math.floor((b.at - t.at) / day),
        },
      ];
    })
    .sort((a, b) => b.shared.length - a.shared.length || b.days - a.days);
  const seen = new Set<string>();
  const bridges = links
    .filter((l) => {
      if (seen.has(l.a.id) || seen.has(l.b.id)) return false;
      seen.add(l.a.id);
      seen.add(l.b.id);
      return true;
    })
    .slice(0, 36);
  const old = archive.filter((t) => now - t.at >= 30 * day);
  const ideas = old
    .filter(
      (t) =>
        proposal.test(t.text) &&
        terms(t).filter((w) => (posts.get(w)?.length ?? 0) <= 24).length >= 2,
    )
    .filter((t) => {
      const keys = terms(t).filter((w) => posts.get(w)!.length <= 24);
      return !keys.some((w) =>
        posts
          .get(w)!
          .some(
            (b) =>
              b.at > t.at &&
              group(b.track) === group(t.track) &&
              terms(b).filter((x) => keys.includes(x)).length >= 2,
          ),
      );
    });
  const choose = (list: Trace[]) =>
    list
      .map((t) => ({ ...item(t), topics: terms(t).slice(0, 5) }))
      .sort((a, b) => a.id.localeCompare(b.id))
      .slice(0, 60);
  return {
    periods,
    exhibitions,
    harnesses,
    bridges,
    ideas: choose(ideas),
    experiments: choose(old.filter((t) => experimental.test(t.text))),
    daily: choose(old),
    count: dated.length,
  };
}

export function lifetime(
  rows: Trace[],
  group: Group,
  label: Label,
  inspect?: Inspect,
) {
  const exact = rows
    .filter((t) => t.similarity == null && t.at > 0)
    .sort((a, b) => a.at - b.at || a.turn - b.turn);
  function classify(t: Trace) {
    const stage =
      t.role === "assistant"
        ? (reportStage(t.text) ?? "Assistant mention")
        : /\b(?:regression|still broken|broke again|again failed|stopped working|reappeared)\b/i.test(
              t.text,
            )
          ? "Regression cue"
          : /\b(?:instead|revert|replace|alternative|rollback|undo|rather than|versus)\b/i.test(
                t.text,
              )
            ? "Alternative"
            : /\b(?:broken|failed|wrong|crash|bug|doesn.t work)\b/i.test(t.text)
              ? "Problem"
              : /\b(?:test|verify|check|benchmark|measure|validate)\b/i.test(
                    t.text,
                  )
                ? "Check requested"
                : /\b(?:want|add|build|implement|create|make|please|could we|can we)\b/i.test(
                      t.text,
                    )
                  ? "Proposal"
                  : "Mention";
    return stage;
  }
  const stages = exact.map(classify);
  const gaps = exact.map((t, i) =>
    i ? Math.floor((t.at - exact[i - 1].at) / day) : 0,
  );
  const keep = new Set<number>();
  const add = (i: number) => {
    if (i >= 0 && i < exact.length && keep.size < 160) keep.add(i);
  };
  add(0);
  add(exact.length - 1);
  const approaches = new Map<string, number>();
  const forks = new Map<number, number>();
  exact.forEach((t, i) => {
    const key = group(t.track);
    if (stages[i] === "Alternative" && approaches.has(key))
      forks.set(i, approaches.get(key)!);
    if (stages[i] === "Proposal" || stages[i] === "Alternative")
      approaches.set(key, i);
  });
  gaps.forEach((gap, i) => {
    if (gap >= 14) {
      add(i - 1);
      add(i);
    }
  });
  for (const kind of [
    "Regression cue",
    "Alternative",
    "Change reported",
    "Failure reported",
    "Verification reported",
    "Problem",
    "Check requested",
    "Proposal",
  ]) {
    const ids = stages.flatMap((s, i) => (s === kind ? [i] : []));
    for (let j = 0; j < Math.min(ids.length, 9); j++) {
      const i =
        ids[
          Math.round(
            (j * (ids.length - 1)) / Math.max(1, Math.min(ids.length, 9) - 1),
          )
        ];
      add(i);
      if (forks.has(i)) add(forks.get(i)!);
    }
  }
  for (const source of new Set(exact.map((t) => t.source)))
    add(exact.findIndex((t) => t.source === source));
  const rest = exact.flatMap((_, i) => (keep.has(i) ? [] : [i]));
  const remaining = Math.min(rest.length, 160 - keep.size);
  for (let j = 0; j < remaining; j++)
    add(rest[Math.floor(((j + 0.5) * rest.length) / remaining)]);
  const picks = [...keep].sort((a, b) => a - b);
  const events = picks.map((index, i) => {
    const t = exact[index],
      stage = stages[index],
      gap = gaps[index];
    const actions = t.role === "user" ? (inspect?.(t) ?? []) : [];
    const fork = picks.indexOf(forks.get(index) ?? -1);
    const skipped = i ? index - picks[i - 1] - 1 : 0;
    return {
      ...point(t),
      text: t.text.slice(0, 500),
      role: t.role,
      fork,
      skipped,
      ordinal: index + 1,
      project: label(group(t.track)),
      group: group(t.track),
      stage,
      gap,
      actions,
    };
  });
  return {
    events,
    total: exact.length,
    sampled: exact.length > picks.length,
    lanes: top(
      events.map((t) => t.source),
      30,
    ),
    stages: top(
      events.map((t) => t.stage),
      20,
    ),
  };
}
