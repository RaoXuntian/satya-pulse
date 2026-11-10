import { createRequire } from "node:module";
import pg from "pg";

process.once("message", ({ connection, build, token, targetId, limits }) => {
  const require = createRequire(import.meta.url);
  const { PostgresLeaseStore } = require(`${build}/lib/sync/lease.js`);
  const { PostgresAnalysisStore } = require(`${build}/lib/analyze/catch-up.js`);
  const pool = new pg.Pool(connection);
  const store = new PostgresAnalysisStore(new PostgresLeaseStore(pool, limits));
  process.once("message", async ({ deadline }) => {
    try {
      const selection = await store.advance(token, deadline, targetId);
      if (selection.kind !== "committed" || !selection.value.candidate) {
        process.send({ kind: "worker_failed", outcome: selection.kind });
        await pool.end();
        process.exitCode = 1;
        process.disconnect();
        return;
      }
      process.send({ kind: "cursor_committed", attemptId: selection.value.candidate.attemptId });
      // The parent kills this exact process after verifying the committed database rows.
      setInterval(() => {}, 1_000);
    } catch {
      process.send({ kind: "worker_failed", outcome: "operation_error" });
      await pool.end();
      process.exitCode = 1;
      process.disconnect();
    }
  });
  process.send({ kind: "worker_ready" });
});
