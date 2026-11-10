import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { Pool } from "pg";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required; no Demo fallback");
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 10000 });
let client;
try {
  client = await pool.connect();
  await client.query("SELECT pg_advisory_lock(192837,1)");
  await client.query("CREATE TABLE IF NOT EXISTS schema_migrations(name text PRIMARY KEY, sha256 text NOT NULL)");
  const directory = new URL("../db/migrations/", import.meta.url);
  for (const name of (await readdir(directory)).filter(name => /^\d+_.+\.sql$/.test(name)).sort()) {
    const text = await readFile(new URL(name, directory), "utf8");
    const hash = createHash("sha256").update(text).digest("hex");
    const prior = (await client.query("SELECT sha256 FROM schema_migrations WHERE name=$1", [name])).rows[0];
    if (prior) {
      if (prior.sha256 !== hash) throw new Error("migration_checksum_mismatch");
      continue;
    }
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL statement_timeout='60s'");
      await client.query("SET LOCAL lock_timeout='10s'");
      await client.query(text);
      await client.query("INSERT INTO schema_migrations(name,sha256) VALUES($1,$2)", [name, hash]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
    console.log(`Applied ${name}`);
  }
  const { rows } = await client.query("SELECT current_database() || ':' || id::text AS identity FROM deployment_identity WHERE singleton");
  console.log(`Database identity (non-secret): ${rows[0].identity}`);
  let settingsText = process.env.SATYA_PULSE_LIVE_SETTINGS ?? "";
  const settingsFile = process.env.SATYA_PULSE_LIVE_SETTINGS_FILE;
  if (settingsFile) {
    if (settingsText.trim() || !isAbsolute(settingsFile) || (await stat(settingsFile)).size > 65536) throw new Error("invalid_settings_source");
    settingsText = await readFile(settingsFile, "utf8");
  }
  if (Buffer.byteLength(settingsText, "utf8") > 65536) throw new Error("settings_too_large");
  if (settingsText.trim()) {
    const settings = JSON.parse(settingsText);
    const id = settings?.scope?.targetId;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id ?? "") ||
        settings.scope.databaseIdentity !== rows[0].identity) throw new Error("invalid_database_scope");
    const existing = (await client.query(
      "SELECT id,handle FROM watch_targets WHERE id=$1 OR (platform='x' AND lower(handle)='satyanadella')", [id],
    )).rows;
    if (existing.some(row => row.id !== id || row.handle.toLowerCase() !== "satyanadella")) throw new Error("target_conflict");
    await client.query(
      `INSERT INTO watch_targets(id,platform,handle,display_name,enabled) VALUES($1,'x','satyanadella','Satya Nadella',true)
       ON CONFLICT(id) DO NOTHING`, [id],
    );
    console.log("Configured the real-data target; no posts were seeded or fetched.");
  }
} catch {
  console.error("migration_failed: inspect database connectivity and migration state; credentials are not logged");
  process.exitCode = 1;
} finally {
  if (client) {
    await client.query("SELECT pg_advisory_unlock(192837,1)").catch(() => { process.exitCode = 1; });
    client.release();
  }
  await pool.end();
}
