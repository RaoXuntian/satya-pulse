// Test-only executable storage protocol, NOT the ST-05 lease/budget implementation.
// All clocks are read AFTER the singleton lock; writes use the very same connection.
export function leaseContract({ inTransaction, withPostgresRepositories, pool, limits }) {
  const lock = async (client) => {
    const { rows } = await client.query("SELECT * FROM sync_lease WHERE singleton FOR UPDATE");
    return rows[0];
  };
  const time = async (client) => (await client.query(
    "SELECT clock_timestamp() AS now",
  )).rows[0].now;
  const assertOwner = async (client, token, deadline) => {
    const lease = await lock(client);
    const now = await time(client);
    const job = await client.query("SELECT status FROM sync_jobs WHERE id = $1", [token.jobId]);
    if (lease.owner_job_id !== token.jobId || lease.epoch !== token.epoch ||
        job.rows[0]?.status !== "running" || lease.expires_at <= now) {
      throw new Error("lease_lost");
    }
    if (new Date(deadline) <= now) throw new Error("deadline_exceeded");
  };
  return {
    async begin(lifetimeMs = 5_000) {
      return inTransaction(pool, async (client) => {
        const lease = await lock(client);
        const now = await time(client);
        if (lease.owner_job_id && lease.expires_at > now) {
          return { kind: "busy", jobId: lease.owner_job_id };
        }
        if (lease.owner_job_id) await client.query(
          `UPDATE sync_jobs SET status = 'interrupted', finished_at = $2,
             sanitized_errors = '[{"code":"lease_expired"}]' WHERE id = $1`,
          [lease.owner_job_id, now],
        );
        const job = await client.query(
          `INSERT INTO sync_jobs (mode, status, manual_trigger, started_at, config_snapshot)
           VALUES ('demo', 'running', true, $1, '{}') RETURNING id`, [now],
        );
        const result = await client.query(
          `UPDATE sync_lease SET owner_job_id = $1, epoch = epoch + 1,
             expires_at = $2::timestamptz + $3 * interval '1 millisecond'
           WHERE singleton RETURNING epoch, expires_at`, [job.rows[0].id, now, lifetimeMs],
        );
        return { kind: "started", token: {
          jobId: job.rows[0].id, epoch: result.rows[0].epoch,
          expiresAt: result.rows[0].expires_at.toISOString(),
        } };
      }, limits);
    },
    async write(token, deadline, operation) {
      return inTransaction(pool, async (client) => {
        await assertOwner(client, token, deadline);
        const result = await withPostgresRepositories(client, (repositories) => operation(repositories, client));
        await assertOwner(client, token, deadline);
        return result;
      }, limits);
    },
    async finish(token, deadline) {
      return inTransaction(pool, async (client) => {
        await assertOwner(client, token, deadline);
        await client.query(
          "UPDATE sync_jobs SET status = 'succeeded', finished_at = clock_timestamp() WHERE id = $1",
          [token.jobId],
        );
        await client.query("UPDATE sync_lease SET owner_job_id = NULL, expires_at = NULL WHERE singleton");
      }, limits);
    },
  };
}
