import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

const images = {
  "16": "postgres:16-alpine@sha256:aa6cb33cf4c19c765cefcf48d96176258800870a9a1e930ad126200f9d825139",
  "17": "postgres:17-alpine@sha256:3540c0362c809df084ffac0ae69fe794515f9de92692f02178bcdce0ef0302ac",
};

export async function createIsolatedPostgres({
  command = execFileSync,
  environment = process.env,
  Pool = pg.Pool,
} = {}) {
  const version = environment.SATYA_TEST_POSTGRES_MAJOR ?? "17";
  if (!Object.hasOwn(images, version)) throw new Error("Tests support only the pinned PostgreSQL 16/17 images");
  const image = images[version];
  const cliEnvironment = Object.freeze({ ...environment });
  const execute = (args, env) => command("docker", args, {
    encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"], env,
  }).trim();
  // Both commands read local CLI metadata only; let Docker resolve selector precedence.
  const context = execute(["context", "show"], cliEnvironment);
  if (!context) throw new Error("Could not resolve the local Docker context");
  const endpoint = execute(
    ["context", "inspect", context, "--format", "{{.Endpoints.docker.Host}}"],
    cliEnvironment,
  );
  if (!/^unix:\/\/\/[^\0\r\n]+$/.test(endpoint)) {
    throw new Error("ST04 tests require a local Docker daemon");
  }
  const daemonEnvironment = { ...cliEnvironment };
  for (const key of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG",
    "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) {
    delete daemonEnvironment[key];
  }
  Object.freeze(daemonEnvironment);
  // Pin discovery, creation and cleanup; later context/env changes cannot reroute them.
  const docker = (...args) => execute(["--host", endpoint, ...args], daemonEnvironment);
  docker("info", "--format", "{{.ServerVersion}}");
  const nonce = randomUUID().replaceAll("-", "");
  const name = `st04-pg-${nonce}`;
  const database = `st04_${nonce}`;
  let pool;
  let creationAttempted = false;
  const removeContainer = () => {
    if (!creationAttempted) return;
    let owner;
    try {
      owner = docker("inspect", "--type=container", "--format", '{{index .Config.Labels "satya-pulse.st04-test"}}', name);
    } catch (error) {
      const absent = [
        `Error: No such object: ${name}`,
        `Error: No such container: ${name}`,
        `Error response from daemon: No such container: ${name}`,
      ];
      if (error.status === 1 && !error.signal && absent.includes(String(error.stderr ?? "").trim())) {
        creationAttempted = false;
        return;
      }
      throw error;
    }
    if (owner !== nonce) throw new Error("Refusing to remove a container not owned by this test");
    docker("rm", "--force", "--volumes", name);
    creationAttempted = false;
    console.log("ST04 PostgreSQL container and anonymous volume removed");
  };
  const interrupt = () => { try { removeContainer(); } finally { process.exit(130); } };
  const terminate = () => { try { removeContainer(); } finally { process.exit(143); } };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", terminate);
  const dispose = async () => {
    try {
      if (pool) { await pool.end(); pool = null; }
    } finally {
      try {
        removeContainer();
      } finally {
        process.removeListener("SIGINT", interrupt);
        process.removeListener("SIGTERM", terminate);
      }
    }
  };
  try {
    // A timed-out CLI can leave a running container even without returning its ID.
    creationAttempted = true;
    docker("run", "--detach", "--rm", "--name", name,
      "--label", `satya-pulse.st04-test=${nonce}`,
      "--publish", "127.0.0.1::5432",
      "--env", `POSTGRES_DB=${database}`, "--env", "POSTGRES_USER=st04_test",
      "--env", `POSTGRES_PASSWORD=${nonce}`,
      image, "-c", "listen_addresses=*", "-c", "log_statement=none");
    const portBinding = docker("port", name, "5432/tcp");
    if (!/^127\.0\.0\.1:\d+$/.test(portBinding)) throw new Error("Unexpected test port binding");
    pool = new Pool({
      host: "127.0.0.1", port: Number(portBinding.split(":")[1]),
      user: "st04_test", password: nonce, database, ssl: false,
      application_name: name, connectionTimeoutMillis: 2_000, max: 12,
      options: "-c timezone=UTC -c statement_timeout=5000 -c lock_timeout=4000",
    });
    pool.on("error", () => {}); // Deliberate backend termination is a crash test.
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        const { rows } = await pool.query("SELECT current_database() AS db, version() AS version");
        if (rows[0].db !== database) throw new Error("Unexpected database identity");
        console.log(`Isolated PostgreSQL ready: ${rows[0].version.split(" on ")[0]}`);
        ready = true;
        break;
      } catch {
        await delay(100);
      }
    }
    if (!ready) throw new Error("Isolated PostgreSQL did not become ready");
    return { pool, dispose, database };
  } catch (error) {
    try {
      await dispose();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "PostgreSQL startup failed and cleanup failed", { cause: error });
    }
    throw error;
  }
}
