import type { LiveSessionListItem as Session } from "@/lib/live";

export const rules = {
  failures: "Session failures",
  tools: "Tool or hook errors",
  malformed: "Malformed lines",
};
export type Rule = keyof typeof rules;

export function watchSessions(sessions: Session[], enabled: Rule[]) {
  const parents = new Map<string, Session | null>();
  const children: Session[] = [];
  const alerts: { session: Session; reasons: Rule[] }[] = [];
  for (const s of sessions) {
    if (s.sessionId) parents.set(s.sessionId, parents.has(s.sessionId) ? null : s);
    if (s.isSubagent) children.push(s);
    if (!enabled.length || s.archived) continue;
    const reasons = enabled.filter(rule => {
      if (rule === "failures") return s.isError;
      if (rule === "tools") return s.toolErrors > 0 || s.hookErrors > 0;
      return s.malformedLineCount > 0;
    });
    if (reasons.length) alerts.push({ session: s, reasons });
  }
  alerts.sort((a, b) => b.session.lastEventAt - a.session.lastEventAt);
  children.sort((a, b) => b.lastEventAt - a.lastEventAt);
  return { alerts, children, parentOf(s: Session) {
    return s.parentSessionId && s.parentSessionId !== s.sessionId ? parents.get(s.parentSessionId) : undefined;
  } };
}
