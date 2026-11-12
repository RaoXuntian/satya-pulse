import "server-only";
import { randomUUID } from "node:crypto";
import type { SqlClient } from "../db/repositories";

export const POST_MICROUSD = 5_000;
export const AUTHOR_MICROUSD = 10_000;
export const PAGE_RESERVATION_MICROUSD = 100 * (POST_MICROUSD + AUTHOR_MICROUSD);

export async function reserveColdStartSpend(
  client: Pick<SqlClient, "query">, jobId: string, budgetUsd: number, worstCase = PAGE_RESERVATION_MICROUSD,
): Promise<string> {
  const rows = (await client.query(
    `UPDATE cold_start_budget SET reserved_microusd=reserved_microusd+$1
     WHERE singleton AND spent_microusd+reserved_microusd+$1<=$2 RETURNING singleton`,
    [worstCase, Math.round(budgetUsd * 1_000_000)],
  )).rows;
  if (!rows.length) throw new Error("stopped_budget_cap");
  const id = randomUUID();
  await client.query(
    `INSERT INTO cold_start_requests(id,job_id,usage_day,reserved_microusd)
     VALUES($1,$2,(clock_timestamp() AT TIME ZONE 'UTC')::date,$3)`, [id, jobId, worstCase],
  );
  await client.query("UPDATE cold_start_jobs SET http_attempts=http_attempts+1 WHERE id=$1", [jobId]);
  return id;
}

/** Call in the content/cursor transaction; interrupted uncommitted responses retain their reservation. */
export async function settleColdStartSpend(
  client: Pick<SqlClient, "query">, requestId: string, postIds: readonly string[], authorIds: readonly string[],
) {
  const request = (await client.query<{ usage_day: string; reserved_microusd: number; settled: boolean }>(
    "SELECT usage_day::text,reserved_microusd,settled FROM cold_start_requests WHERE id=$1 FOR UPDATE", [requestId],
  )).rows[0];
  if (!request || request.settled) return 0;
  const posts = [...new Set(postIds)], authors = [...new Set(authorIds)];
  if (posts.length > 100 || authors.length > 100 ||
      [...posts, ...authors].some(id => !/^(0|[1-9][0-9]*)$/.test(id))) throw new Error("invalid_payload");
  let charged = 0;
  for (const [kind, ids, price] of [["post", posts, POST_MICROUSD], ["author", authors, AUTHOR_MICROUSD]] as const) {
    const inserted = (await client.query(
      `INSERT INTO cold_start_resources(usage_day,resource_kind,external_id,request_id)
       SELECT $1::date,$2,id,$3 FROM unnest($4::text[]) AS id ON CONFLICT DO NOTHING RETURNING external_id`,
      [request.usage_day, kind, requestId, ids],
    )).rows.length;
    charged += inserted * price;
  }
  if (charged > request.reserved_microusd) throw new Error("invalid_payload");
  await client.query(
    "UPDATE cold_start_budget SET reserved_microusd=reserved_microusd-$1,spent_microusd=spent_microusd+$2 WHERE singleton",
    [request.reserved_microusd, charged],
  );
  await client.query("UPDATE cold_start_requests SET settled=true,charged_microusd=$2 WHERE id=$1", [requestId, charged]);
  return charged;
}
