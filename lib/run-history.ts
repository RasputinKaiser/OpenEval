import { getDb, safeParse } from "./db";
import { taskDefinitionKey } from "./compare-runs";
import type { CaseDefinition, RunRecord } from "./types";

type Params = Record<string, string | string[] | undefined>;

export function runHistory(params: Params) {
  const db = getDb();
  const read = (name: string) => typeof params[name] === "string" ? params[name] : "";
  const status = read("status");
  const q = read("q").trim().slice(0, 200);
  const caseId = read("caseId");
  const sort = read("sort") || "newest";
  const size = [25, 50, 100, 200].includes(Number(read("limit"))) ? Number(read("limit")) : 50;
  const requested = Number(read("page"));
  const filters: string[] = [];
  const args: string[] = [];
  if (["completed","aborted","failed","running"].includes(status)) {
    filters.push("r.status=?"); args.push(status);
  }
  const conditions = ["c.run_id=r.id"];
  if (caseId) { conditions.push("c.case_id=?"); args.push(caseId); }
  if (status === "passed" || status === "errors" || status === "failures") {
    conditions.push("c.status=?");
    args.push(status === "passed" ? "passed" : status === "errors" ? "error" : "failed");
  }
  if (conditions.length > 1) filters.push(`EXISTS (SELECT 1 FROM run_cases c WHERE ${conditions.join(" AND ")})`);
  if (q) {
    filters.push(`(instr(lower(r.name),lower(?)) OR instr(lower(r.id),lower(?)) OR
       instr(lower(case when json_valid(params_json) then json_extract(params_json,'$.model') end),lower(?)) OR
       instr(lower(case when json_valid(params_json) then json_extract(params_json,'$.harness') end),lower(?)) OR
       EXISTS (SELECT 1 FROM run_cases c WHERE c.run_id=r.id AND (instr(lower(c.case_id),lower(?)) OR instr(lower(c.case_name),lower(?)))))`);
    args.push(q,q,q,q,q,q);
  }
  const where = filters.length ? " WHERE " + filters.join(" AND ") : "";
  const rate = "CASE WHEN json_valid(summary_json) THEN CASE WHEN json_extract(summary_json,'$.total')>0 THEN json_extract(summary_json,'$.passRate') END END";
  const order = sort === "pass-desc" || sort === "pass-asc"
    ? `${rate} ${sort === "pass-desc" ? "DESC" : "ASC"} NULLS LAST, created_at DESC`
    : sort === "oldest" ? "created_at ASC" : "created_at DESC";
  return db.transaction(() => {
    const total = db.prepare("SELECT count(*) FROM runs r" + where).pluck().get(...args) as number;
    const pages = Math.max(1, Math.ceil(total / size));
    const page = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, pages) : 1;
    // One indexed page. Reading the manifest or the case payloads here can
    // dominate both memory and latency on historical runs.
    const rows = db.prepare(`SELECT r.id,r.name,r.created_at,r.status,r.params_json,r.summary_json
      FROM runs r ${where} ORDER BY ${order},r.id LIMIT ? OFFSET ?`)
      .all(...args, size, (page-1)*size) as Array<Pick<RunRecord, "id" | "name" | "created_at" | "status"> & {
        params_json: string; summary_json: string | null;
      }>;
    const runs = rows.map(({ id, name, created_at, status, params_json, summary_json }) => {
      const params = safeParse<RunRecord["params"] | null>(params_json, null) ?? { runner: "headless", parallel: 1 };
      const summary = safeParse<RunRecord["summary"]>(summary_json, null);
      const { runner, parallel, harness, model, samples } = params;
      return { id, name, status, created_at, params: { runner, parallel, harness, model, samples },
        summary: summary ? { total: summary.total, passed: summary.passed, failed: summary.failed, errored: summary.errored, passRate: summary.passRate } : null };
    });
    return { runs, q, status, caseId, page, pages, size, total, sort };
  })();
}

export interface CaseHistory { passed: number; failed: number; errors: number; other: number; older: number }

export function caseHistory(cases: CaseDefinition[]) {
  const current = new Map(cases.map((c) => [c.id, taskDefinitionKey(c)]));
  const result = new Map<string, CaseHistory>();
  const rows = getDb().prepare(`SELECT case_id, case_def_json, count(*) n,
    sum(status='passed') passed, sum(status='failed') failed, sum(status='error') errors
    FROM run_cases GROUP BY case_id, case_def_json`).iterate() as Iterable<{
      case_id:string; case_def_json:string; n:number; passed:number; failed:number; errors:number;
    }>;
  for (const row of rows) {
    if (!current.has(row.case_id)) continue;
    let key = null;
    try { key = taskDefinitionKey(JSON.parse(row.case_def_json)); } catch { /* unverified historical definition */ }
    const item = result.get(row.case_id) ?? { passed:0, failed:0, errors:0, other:0, older:0 };
    if (!key || key !== current.get(row.case_id)) item.older += row.n;
    else {
      item.passed += row.passed; item.failed += row.failed; item.errors += row.errors;
      item.other += row.n - row.passed - row.failed - row.errors;
    }
    result.set(row.case_id, item);
  }
  return [...result];
}
