import "server-only";
import type { SqlClient } from "../db/repositories";
import type { CandidateRequest } from "../platforms/x/client";

export interface ReadCredits {
  readonly id: string;
  readonly totalUnits: number;
  readonly dailyUnits: number;
}

export class ReadBudgetExhausted extends Error {
  constructor() { super("read_budget_exhausted"); }
}

/** Reserve the worst-case returned-post count. No refund without verified billing semantics. */
export function readUnits(request: CandidateRequest): number {
  if (request.path === "/2/tweets") return request.query.ids.split(",").length;
  if (request.path.startsWith("/2/users/by/username/")) return 1;
  const count = Number(request.query.max_results);
  if (!Number.isSafeInteger(count) || count < 1 || count > 100) throw new Error("invalid_input");
  return count;
}

export async function reserveReadCredits(client: Pick<SqlClient, "query">, credit: ReadCredits, units: number) {
  if (!credit.id || !Number.isSafeInteger(credit.totalUnits) || credit.totalUnits < 1 || credit.totalUnits > 2000 ||
      !Number.isSafeInteger(credit.dailyUnits) || credit.dailyUnits < 1 ||
      !Number.isSafeInteger(units) || units < 1 || units > 100) throw new Error("invalid_config");
  await client.query(
    `INSERT INTO read_credit_balances(budget_id,total_limit,daily_limit,usage_day)
     VALUES($1,$2,$3,(clock_timestamp() AT TIME ZONE 'UTC')::date) ON CONFLICT(budget_id) DO NOTHING`,
    [credit.id, credit.totalUnits, credit.dailyUnits],
  );
  const rows = (await client.query(
    `UPDATE read_credit_balances SET used_units=used_units+$4,
       total_limit=LEAST(total_limit,$2),daily_limit=LEAST(daily_limit,$3),
       daily_used=(CASE WHEN usage_day=(clock_timestamp() AT TIME ZONE 'UTC')::date THEN daily_used ELSE 0 END)+$4,
       usage_day=(clock_timestamp() AT TIME ZONE 'UTC')::date
     WHERE budget_id=$1 AND used_units+$4<=LEAST(total_limit,$2)
       AND (CASE WHEN usage_day=(clock_timestamp() AT TIME ZONE 'UTC')::date THEN daily_used ELSE 0 END)+$4<=LEAST(daily_limit,$3)
     RETURNING used_units`, [credit.id, credit.totalUnits, credit.dailyUnits, units],
  )).rows;
  if (!rows.length) throw new ReadBudgetExhausted();
}
