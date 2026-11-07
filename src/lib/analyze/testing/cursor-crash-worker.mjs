import { createRequire } from "node:module";
import pg from "pg";

process.once("message", async ({ connection, build, token, deadline, targetId, limits }) => {
  const require = createRequire(import.meta.url);
  const { PostgresLeaseStore } = require(`${build}/lib/sync/lease.js`);
  const { PostgresAnalysisStore } = require(`${build}/lib/analyze/catch-up.js`);
  const pool = new pg.Pool(connection);
  try {
    const store = new PostgresAnalysisStore(new PostgresLeaseStore(pool, limits));
    const selection = await store.advance(token, deadline, targetId);
    if (selection.kind !== "committed" || !selection.value.candidate) throw new Error("expected_committed_cursor");
    process.send({ kind: "cursor_committed", attemptId: selection.value.candidate.attemptId });
    // The parent kills this exact process after verifying the committed database rows.
    setInterval(() => {}, 1_000);
  } catch {
    process.send({ kind: "worker_failed" });
    await pool.end();
    process.exitCode = 1;
    process.disconnect();
  }
});
