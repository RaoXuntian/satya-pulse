import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { syntheticAdminEnvironment, syntheticAdminCookie } from "./admin-fixture.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const targetId = "11111111-1111-4111-8111-111111111111";
const scope = `mode=demo&targetId=${targetId}`;
async function unusedPort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function server(t, environment = {}, direct = false) {
  const port = await unusedPort();
  const origin = `http://127.0.0.1:${port}`;
  const args = direct ? ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", `${port}`]
    : ["scripts/local-server.mjs", "start", "--port", `${port}`];
  const env = { ...process.env, ...syntheticAdminEnvironment, SATYA_PULSE_MODE: "demo", SATYA_PULSE_DEMO_SCENARIO: "standard", ...environment };
  delete env.SATYA_PULSE_LOCAL_ISOLATION;
  const child = spawn(process.execPath, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const listeners = new Set();
  const receive = (chunk) => { output += chunk; for (const listener of listeners) listener(); };
  child.stdout.on("data", receive); child.stderr.on("data", receive);
  child.on("exit", () => { for (const listener of listeners) listener(); });
  const waitFor = (text, offset = 0) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { listeners.delete(check); reject(Error(`Server timeout: ${output}`)); }, 30000);
    function check() {
      if (output.slice(offset).includes(text)) { clearTimeout(timer); listeners.delete(check); resolve(); }
      else if (child.exitCode !== null) { clearTimeout(timer); listeners.delete(check); reject(Error(output)); }
    }
    listeners.add(check); check();
  });
  t.after(async () => {
    if (child.exitCode !== null) return;
    const done = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    await done;
  });
  await waitFor("Ready in");
  const responsive = await fetch(`${origin}/api/status`);
  assert.ok([200, 503].includes(responsive.status));
  return {
    origin, waitFor, offset: () => output.length,
    line: (prefix) => output.split("\n").find((line) => line.startsWith(prefix)),
    get: (url, options) => fetch(`${origin}${url}`, options),
    sync: (options = {}) => fetch(`${origin}/api/sync`, {
      method: "POST", body: JSON.stringify({ mode: "demo", targetId }), ...options,
      headers: { cookie: syntheticAdminCookie(), ...(options.headers ?? { origin, "content-type": "application/json" }) },
    }),
  };
}
async function json(response, status = 200) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return response.json();
}

test("actual production Next: same-instance routes, normal framework headers, read/sync and four pages", async (t) => {
  const s = await server(t);
  const targets = await json(await s.get("/api/targets?mode=demo"));
  assert.equal(targets.data.targets[0].externalId, null);
  const localhost = s.origin.replace("127.0.0.1", "localhost");
  assert.deepEqual(await json(await fetch(`${localhost}/api/targets?mode=demo`)), targets);
  const initial = await json(await s.get(`/api/posts?${scope}`));
  const initialIds = new Map(initial.data.posts.map((post) => [post.externalId, post.id]));
  assert.ok(initialIds.has("100")); assert.equal(initialIds.has("500"), false);
  const overview = await json(await s.get(`/api/overview?${scope}`));
  assert.ok(overview.data.unknownIdentityCount > 0);
  const detail = await json(await s.get(`/api/posts/100?${scope}`));
  assert.equal(detail.data.post.id, initialIds.get("100"));
  const repeated = await json(await s.get(`/api/posts?${scope}`));
  assert.deepEqual(repeated, initial);
  const result = await json(await s.sync());
  assert.equal(result.data.status, "succeeded");
  const job = await json(await s.get(`/api/sync/${result.data.jobId}?${scope}`));
  assert.deepEqual(job, result);
  assert.deepEqual(Object.keys(job.data).sort(), ["finishedAt", "jobId", "startedAt", "status"]);
  const after = await json(await s.get(`/api/posts?${scope}`));
  assert.ok(after.data.posts.some((post) => post.externalId === "500"));
  assert.equal(after.data.posts.find((post) => post.externalId === "100").id, initialIds.get("100"));
  assert.equal((await json(await s.get("/api/targets?mode=demo"))).data.targets[0].externalId, "1");
  assert.deepEqual((await json(await s.get(`/api/overview?${scope}`))).coverage, job.coverage);
  for (const page of ["/", "/feed", "/posts/100", "/targets"]) {
    const response = await s.get(page);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Sample Data/);
  }
  for (const url of ["/api/sync", `/api/targets?mode=demo`]) {
    assert.equal((await s.get(url, { method: url === "/api/sync" ? "GET" : "POST" })).status, 405);
  }
  for (const headers of [{ authorization: "Bearer SYNTHETIC" }, { forwarded: "for=127.0.0.1" },
    { "x-forwarded-for": "1.2.3.4" }, { "x-forwarded-host": "evil.invalid" },
    { "x-forwarded-proto": "https" }, { "x-forwarded-port": "1" }, { origin: "http://evil.invalid" }]) {
    await json(await s.get("/api/targets?mode=demo", { headers }), 403);
  }
  await json(await s.sync({ headers: { origin: "http://evil.invalid", "content-type": "application/json" } }), 403);
  await json(await s.sync({ headers: { "content-type": "application/json" } }), 403);
  await json(await s.sync({ headers: { origin: localhost, "content-type": "application/json" } }), 403);
  const localJob = await json(await fetch(`${localhost}/api/sync`, {
    method: "POST", headers: { cookie: syntheticAdminCookie(), origin: localhost, "content-type": "application/json" },
    body: JSON.stringify({ mode: "demo", targetId }),
  }));
  assert.ok(localJob.data.jobId);
  await json(await s.get(`/api/posts?${scope}&pageSize=21`), 400);
  await json(await s.get(`/api/overview?${scope}&through=2026-02-29`), 400);
  await json(await s.get(`/api/posts/00100?${scope}`), 400);
  await json(await s.get(`/api/posts/900000001?${scope}`), 404);
});

test("actual production Next partial scenario stays partial across bundles and job reads", async (t) => {
  const s = await server(t, { SATYA_PULSE_DEMO_SCENARIO: "partial" });
  const result = await json(await s.sync());
  assert.equal(result.data.status, "partial");
  assert.ok(result.coverage.errors.some((error) => error.code === "permission_denied"));
  assert.deepEqual(await json(await s.get(`/api/sync/${result.data.jobId}?${scope}`)), result);
  assert.deepEqual((await json(await s.get(`/api/overview?${scope}`))).coverage, result.coverage);
});

test("actual production Next Live/mode conflict, invalid config, and direct launcher omission fail closed", async (t) => {
  for (const environment of [
    { SATYA_PULSE_MODE: "live", SATYA_PULSE_DEMO_SCENARIO: "invalid" },
    { SATYA_PULSE_MODE: "invalid" }, { SATYA_PULSE_DEMO_SCENARIO: "invalid" },
  ]) {
    await t.test(JSON.stringify(environment), async (t) => {
      const s = await server(t, environment);
      for (const url of ["/api/targets?mode=demo", `/api/posts?${scope}`, `/api/overview?${scope}`, `/api/posts/100?${scope}`, `/api/sync/${randomUUID()}?${scope}`]) {
        const result = await json(await s.get(url), 503);
        assert.ok(result.error.code);
        if (environment.SATYA_PULSE_MODE) { assert.equal(result.mode, "live"); assert.equal(result.usedSampleData, false); }
      }
      await json(await s.sync(), 503);
    });
  }
  await t.test("direct Next has no trusted isolation", async (t) => {
    const s = await server(t, {}, true);
    await json(await s.get("/api/targets?mode=demo"), 403);
    await json(await s.sync(), 403);
  });
});

test("actual production Next concurrent 409, running GET, failed job and disconnect use real lease runner", async (t) => {
  const build = path.join(root, ".test-build", `http-preload-${randomUUID()}`);
  mkdirSync(build, { recursive: true });
  t.after(() => rmSync(build, { recursive: true, force: true }));
  execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--target", "ES2022", "--module", "commonjs",
    "--moduleResolution", "node", "--strict", "--skipLibCheck", "--rootDir", "src", "--outDir", build,
    "src/lib/runtime/application.ts"], { cwd: root, stdio: "inherit" });
  const preload = {
    NODE_OPTIONS: `--require=${path.join(root, "tests/http/delayed-fixture.cjs")}`,
    SATYA_HTTP_TEST_BUILD: build,
  };
  await t.test("competing POST and read-only recovery", async (t) => {
    const s = await server(t, preload);
    const pending = s.sync();
    await s.waitFor("HTTP_TEST_ADAPTER_ENTERED");
    const busy = await json(await s.sync(), 409);
    assert.equal(busy.error.code, "active_lease"); assert.ok(busy.leaseExpiresAt);
    const running = await json(await s.get(`/api/sync/${busy.jobId}?${scope}`));
    assert.equal(running.data.status, "running");
    const done = await json(await pending);
    assert.equal(done.data.jobId, busy.jobId);
    assert.equal(done.data.status, "succeeded");
    assert.deepEqual(await json(await s.get(`/api/sync/${busy.jobId}?${scope}`)), done);
  });
  await t.test("upstream failure persists and remains readable", async (t) => {
    const s = await server(t, { ...preload, SATYA_HTTP_TEST_FAILURE: "1" });
    const failed = await json(await s.sync(), 502);
    assert.equal(failed.error.code, "permission_denied");
    assert.equal(failed.data.status, "failed");
    const job = await json(await s.get(`/api/sync/${failed.jobId}?${scope}`));
    assert.deepEqual(job.data, failed.data); assert.deepEqual(job.coverage, failed.coverage);
  });
  await t.test("expired job retains interrupted status and lease error after successor completion", async (t) => {
    const s = await server(t, { ...preload, SATYA_HTTP_TEST_RECLAIM: "1" });
    await s.waitFor("HTTP_TEST_EXPIRED_JOB ");
    const previousId = s.line("HTTP_TEST_EXPIRED_JOB ").split(" ")[1];
    const successor = await json(await s.sync());
    assert.notEqual(successor.data.jobId, previousId);
    assert.equal(successor.data.status, "succeeded");
    const previous = await json(await s.get(`/api/sync/${previousId}?${scope}`));
    assert.equal(previous.data.status, "interrupted");
    assert.equal(previous.coverage.jobStatus, "interrupted");
    assert.ok(previous.coverage.errors.some((error) => error.code === "lease_expired"));
    assert.notDeepEqual(previous.coverage, successor.coverage);
    assert.deepEqual(await json(await s.get(`/api/sync/${successor.data.jobId}?${scope}`)), successor);
  });
  await t.test("closed request persists cancellation rather than fabricating completion", async (t) => {
    const s = await server(t, preload);
    const controller = new AbortController();
    const pending = s.sync({ signal: controller.signal });
    const rejected = assert.rejects(pending, { name: "AbortError" });
    await s.waitFor("HTTP_TEST_ADAPTER_ENTERED");
    const busy = await json(await s.sync(), 409);
    controller.abort(); await rejected;
    // Let the bounded adapter/finish interval elapse; no new job is started by recovery.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const job = await json(await s.get(`/api/sync/${busy.jobId}?${scope}`));
    assert.equal(job.data.status, "failed");
    assert.ok(job.coverage.errors.some((error) => error.code === "request_cancelled"));
  });
});
