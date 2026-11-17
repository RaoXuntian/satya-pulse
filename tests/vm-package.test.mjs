import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { spawnOwned } from "./acceptance/processes.mjs";
import { createIsolatedPostgres } from "../src/lib/db/testing/postgres-cluster.mjs";
import { syntheticAdminEnvironment } from "./http/admin-fixture.mjs";

test("native VM artifact runs with bundled Node, production-only dependencies and persistent PostgreSQL 16", async () => {
  const artifacts = path.resolve(process.env.SATYA_VM_ARTIFACTS ?? ".test-build/vm-artifacts");
  const archive = path.join(artifacts, "satya-pulse-vm.tgz");
  const expected = readFileSync(`${archive}.sha256`, "utf8").split(/\s+/)[0];
  assert.equal(createHash("sha256").update(readFileSync(archive)).digest("hex"), expected);
  const directory = path.resolve(".test-build", `vm-smoke-${randomUUID()}`);
  mkdirSync(directory);
  let owned, cluster;
  try {
    execFileSync("python3", ["-B", "-c",
      "import tarfile,sys\nwith tarfile.open(sys.argv[1]) as f: f.extractall(sys.argv[2], filter='data')",
      archive, directory]);
    const app = path.join(directory, "satya-pulse");
    const node = path.join(app, "runtime/node");
    const manifest = JSON.parse(readFileSync(path.join(app, "release.json"), "utf8"));
    assert.match(manifest.nodeVersion, /^v22\./);
    assert.equal(execFileSync(node, ["--version"], { encoding: "utf8" }).trim(), manifest.nodeVersion);
    assert.throws(() => readFileSync(path.join(app, ".env")));
    assert.throws(() => readFileSync(path.join(app, "node_modules/typescript/package.json")));
    cluster = await createIsolatedPostgres({ environment: { ...process.env, SATYA_TEST_POSTGRES_MAJOR: "16" } });
    const connection = cluster.pool.options;
    const databaseUrl = `postgresql://${encodeURIComponent(connection.user)}:${encodeURIComponent(connection.password)}@127.0.0.1:${connection.port}/${connection.database}`;
    const settingsFile = path.join(directory, "settings.json");
    writeFileSync(settingsFile, "", { mode: 0o600 });
    const environment = { ...process.env, ...syntheticAdminEnvironment, NODE_ENV: "production", DATABASE_URL: databaseUrl,
      SATYA_PULSE_MODE: "live", SATYA_PULSE_DEPLOYMENT: "remote",
      SATYA_PULSE_BIND_ADDRESS: "127.0.0.1", SATYA_PULSE_PUBLIC_ORIGIN: "https://synthetic.example:8443",
      SATYA_PULSE_LIVE_SETTINGS_FILE: settingsFile, SATYA_PULSE_X_SEND_ENABLED: "false" };
    for (const key of ["SATYA_PULSE_LOCAL_ISOLATION", "SATYA_PULSE_LIVE_SETTINGS", "X_BEARER_TOKEN",
      "SATYA_PULSE_TRUST_PROXY_IP", "NODE_OPTIONS", "RENDER_GIT_COMMIT", "SATYA_PULSE_APPLICATION_VERSION"]) delete environment[key];
    for (let pass = 0; pass < 2; pass++) {
      execFileSync(node, ["scripts/migrate.mjs"], { cwd: app, env: environment, stdio: "pipe" });
    }
    const packagedMigrations = readdirSync(path.join(app, "db/migrations"));
    assert.equal((await cluster.pool.query("SELECT count(*)::int AS n FROM schema_migrations")).rows[0].n,
      packagedMigrations.filter(name => /^\d+_.+\.sql$/.test(name)).length);
    const identity = (await cluster.pool.query("SELECT current_database() || ':' || id::text AS identity FROM deployment_identity")).rows[0].identity;
    const settings = JSON.parse(readFileSync("docs/live-settings.example.json", "utf8"));
    settings.scope = { ...settings.scope, designRevision: manifest.sourceRevision, environmentId: "synthetic-vm",
      databaseIdentity: identity, accountId: "synthetic-app", applicationVersion: manifest.sourceRevision };
    settings.retentionDays = 2;
    settings.initialReplyFrom = new Date(Date.now() - 86400_000).toISOString();
    settings.publicReadApproved = true;
    settings.publicReadReference = "synthetic-package-test-only";
    settings.operator = "synthetic-package-test";
    settings.http.operator = settings.operator;
    settings.evidence = ["read_approval", "database_identity", "content_policy"].map(permission => ({
      ...settings.scope, permission, approved: true, revoked: false, approver: "synthetic-test-only",
      approvedAt: new Date(Date.now() - 60000).toISOString(), expiresAt: null,
      reviewCondition: "Synthetic only; not production approval", references: ["synthetic-package-test"],
    }));
    writeFileSync(settingsFile, JSON.stringify(settings));
    execFileSync(node, ["scripts/migrate.mjs"], { cwd: app, env: environment, stdio: "pipe" });
    await cluster.pool.query("UPDATE watch_targets SET external_user_id='500' WHERE id=$1", [settings.scope.targetId]);
    const text = "Synthetic VM package observation, not an X API result.";
    const post = (await cluster.pool.query(
      `INSERT INTO posts(platform,external_id,author_external_id,author_handle,text_body,text_hash,posted_at,availability)
       VALUES('x','100','500','satyanadella',$1,$2,clock_timestamp(),'available') RETURNING id`,
      [text, createHash("sha256").update(text).digest("hex")])).rows[0].id;
    await cluster.pool.query(
      "INSERT INTO post_target_links(post_id,watch_target_id,relations,discovered_via) VALUES($1,$2,ARRAY['authored'],'timeline')",
      [post, settings.scope.targetId]);
    const socket = net.createServer();
    await new Promise(resolve => socket.listen(0, "127.0.0.1", resolve));
    const port = socket.address().port;
    await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
    owned = spawnOwned(node, ["scripts/remote-server.mjs"],
      { cwd: app, env: { ...environment, PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
    await new Promise((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error("Packaged server did not start")), 30000);
      const observe = chunk => { output += chunk; if (output.includes("Ready in")) { clearTimeout(timer); resolve(); } };
      owned.child.stdout.on("data", observe); owned.child.stderr.on("data", observe);
      void owned.completed.then(() => { clearTimeout(timer); reject(new Error("Packaged server exited early")); });
    });
    const origin = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(`${origin}/api/health`)).status, 200);
    const response = await fetch(`${origin}/api/posts?mode=live&targetId=${settings.scope.targetId}`);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.mode, "live");
    assert.equal(data.usedSampleData, false);
    assert.equal(data.data.posts[0].text, text);
    assert.equal((await cluster.pool.query("SELECT count(*)::int AS n FROM sync_jobs")).rows[0].n, 0);
    assert.equal((await cluster.pool.query("SELECT count(*)::int AS n FROM http_authorization_ledger")).rows[0].n, 0);
    assert.equal((await fetch(`${origin}/api/sync`, { method: "POST" })).status, 401);
    const html = await (await fetch(origin)).text();
    assert.ok(html.includes("Public read-only view"));
    assert.ok(html.includes("管理员登录"));
    assert.ok(!html.includes(environment.SATYA_PULSE_ADMIN_PASSWORD_HASH));
    assert.ok(!html.includes(environment.SATYA_PULSE_AUTH_SECRET));
    console.log("Bundled runtime, repeatable migration and cached Live reads passed with synthetic data; no real X requests were made.");
  } finally {
    if (owned) await owned.stop();
    await cluster?.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});
