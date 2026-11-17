import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID, scryptSync } from "node:crypto";
import { mkdirSync, rmSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test, { after } from "node:test";

const root = process.cwd();
const output = path.join(root, ".test-build", `admin-auth-${randomUUID()}`);
mkdirSync(output, { recursive: true });
after(() => rmSync(output, { recursive: true, force: true }));
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--target", "ES2022", "--module", "commonjs",
  "--moduleResolution", "node", "--strict", "--skipLibCheck", "--rootDir", "src", "--outDir", output,
  "src/lib/http/admin-auth.ts", "src/lib/http/handlers.ts"], { stdio: "inherit" });
const load = name => createRequire(import.meta.url)(path.join(output, "lib", "http", `${name}.js`));
const { createAdminAuthHandlers, createLoginThrottle, verifyAdminPassword, createAdminSession,
  validAdminSession, requireAdmin, adminCookie, sessionSeconds, hasAdminSession } = load("admin-auth");
const password = "Synthetic only test password";
const hash = execFileSync(process.execPath, ["scripts/hash-admin-password.mjs"], { input: `${password}\n`, encoding: "utf8" }).trim();
const environment = { SATYA_PULSE_DEPLOYMENT: "remote", SATYA_PULSE_MODE: "live", NODE_ENV: "production",
  SATYA_PULSE_PUBLIC_ORIGIN: "https://synthetic.example", SATYA_PULSE_ADMIN_PASSWORD_HASH: hash,
  SATYA_PULSE_AUTH_SECRET: "synthetic-only-session-signing-key".repeat(2), SATYA_PULSE_TRUST_PROXY_IP: "true" };
const origin = environment.SATYA_PULSE_PUBLIC_ORIGIN;
const request = (body = { password }, headers = {}) => new Request(`${origin}/api/auth/login`, {
  method: "POST", headers: { origin, "content-type": "application/json", "x-real-ip": "192.0.2.1", ...headers }, body: JSON.stringify(body),
});

test("hash helper produces randomized scrypt hashes; passwords are verified without network", async () => {
  assert.match(hash, /^scrypt\$32768\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
  const second = execFileSync(process.execPath, ["scripts/hash-admin-password.mjs"], { input: password, encoding: "utf8" }).trim();
  assert.notEqual(hash, second);
  const commandHash = execFileSync(path.join(root, "scripts/hash-admin-password"), { input: password, encoding: "utf8" }).trim();
  assert.equal(await verifyAdminPassword(password, { ...environment, SATYA_PULSE_ADMIN_PASSWORD_HASH: commandHash }), true);
  assert.equal(await verifyAdminPassword(password, environment), true);
  assert.equal(await verifyAdminPassword("wrong synthetic password", environment), false);
  assert.equal(await verifyAdminPassword(password, { ...environment, SATYA_PULSE_ADMIN_PASSWORD_HASH: "invalid" }), false);
  assert.equal(await verifyAdminPassword("x".repeat(1025), environment), false);
});

test("both hash helper entrypoints reject argv without echoing password-like values", () => {
  const sentinel = "SYNTHETIC_ARGV_PASSWORD_MUST_NOT_BE_ECHOED";
  for (const [command, args] of [
    [process.execPath, ["scripts/hash-admin-password.mjs", sentinel]],
    [path.join(root, "scripts/hash-admin-password"), [sentinel]],
  ]) {
    const result = spawnSync(command, args, { input: password, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /arguments are not accepted/);
    assert.equal(result.stderr.includes(sentinel), false);
    assert.equal(result.stderr.includes(password), false);
  }
});

test("password-only login creates signed private 12h production cookie; logout clears it", async () => {
  const auth = createAdminAuthHandlers({ environment, throttle: createLoginThrottle() });
  const signedOut = await (await auth.session(new Request(origin))).json();
  assert.deepEqual(signedOut, { enabled: true, authenticated: false });
  const response = await auth.login(request());
  assert.equal(response.status, 200);
  const setCookie = response.headers.get("set-cookie");
  assert.match(setCookie, /Max-Age=43200; HttpOnly; SameSite=Lax; Secure/);
  assert.ok(!setCookie.includes(password));
  assert.ok(!setCookie.includes(hash));
  const cookie = setCookie.split(";")[0];
  assert.deepEqual(await (await auth.session(new Request(origin, { headers: { cookie } }))).json(), { enabled: true, authenticated: true });
  const logout = await auth.logout(request({}, { cookie }));
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal((await auth.logout(request())).status, 401);
});

test("session expires, tampering/duplicates fail and rotating either secret revokes sessions", () => {
  const now = 1800000000000;
  const session = createAdminSession(environment, now);
  assert.equal(validAdminSession(session, environment, now), true);
  assert.equal(validAdminSession(session, environment, now + sessionSeconds * 1000 - 1), true);
  assert.equal(validAdminSession(session, environment, now + sessionSeconds * 1000), false);
  assert.equal(validAdminSession(session, environment, now - 1000), false);
  assert.equal(validAdminSession(`${session.slice(0, -2)}aa`, environment, now), false);
  assert.equal(validAdminSession(session, { ...environment, SATYA_PULSE_AUTH_SECRET: "other".repeat(10) }, now), false);
  const salt = Buffer.alloc(16, 9);
  const other = `scrypt$32768$8$1$${salt.toString("hex")}$${scryptSync(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString("hex")}`;
  assert.equal(validAdminSession(session, { ...environment, SATYA_PULSE_ADMIN_PASSWORD_HASH: other }, now), false);
  const cookie = `${adminCookie}=${session}`;
  assert.equal(hasAdminSession(new Request(origin, { headers: { cookie: `${cookie}; ${cookie}` } }), environment, now), false);
});

test("login and authenticated mutations reject absent/foreign Origin and cross-site requests", async () => {
  const auth = createAdminAuthHandlers({ environment, throttle: createLoginThrottle() });
  const cookie = `${adminCookie}=${createAdminSession(environment)}`;
  assert.equal(requireAdmin(request(), environment, true).status, 401);
  assert.equal(requireAdmin(request({}, { cookie }), environment, true), null);
  for (const headers of [{ origin: "" }, { origin: "https://attacker.example" }, { "sec-fetch-site": "cross-site" }]) {
    assert.equal((await auth.login(request({ password }, headers))).status, 403);
    assert.equal(requireAdmin(request({}, { cookie, ...headers }), environment, true).status, 403);
  }
});

test("failed-login throttle limits each trusted IP and prevents concurrent attempts; expiry recovers", async () => {
  let now = Date.now();
  const auth = createAdminAuthHandlers({ environment, now: () => now, throttle: createLoginThrottle() });
  const results = await Promise.all(Array.from({ length: 6 }, () => auth.login(request({ password: "wrong" }))));
  assert.equal(results.filter(result => result.status === 401).length, 5);
  assert.equal(results.filter(result => result.status === 429).length, 1);
  assert.equal((await auth.login(request())).status, 429);
  assert.equal((await auth.login(request({ password }, { "x-real-ip": "192.0.2.2" }))).status, 200);
  now += 15 * 60 * 1000;
  assert.equal((await auth.login(request())).status, 200);
  const untrusted = createAdminAuthHandlers({ environment: { ...environment, SATYA_PULSE_TRUST_PROXY_IP: "false" }, throttle: createLoginThrottle() });
  for (let index = 0; index < 5; index++) assert.equal((await untrusted.login(request({ password: "wrong" }, { "x-real-ip": `192.0.2.${index + 1}` }))).status, 401);
  assert.equal((await untrusted.login(request({}, { "x-real-ip": "192.0.2.99" }))).status, 429);
});

test("bad inputs and missing configuration never authenticate; unauthorized sync never composes Live", async () => {
  for (const input of [{ password: "" }, { password: ["not-a-password"] }, { password, username: "admin" }, null, { password: "x".repeat(5000) }]) {
    const auth = createAdminAuthHandlers({ environment, throttle: createLoginThrottle() });
    assert.equal((await auth.login(request(input))).status, 400);
  }
  const auth = createAdminAuthHandlers({ environment: { ...environment, SATYA_PULSE_AUTH_SECRET: undefined } });
  assert.equal((await auth.login(request())).status, 503);
  const h = load("handlers").createHttpHandlers({ environment, liveApplication: () => assert.fail("unauthenticated composition") });
  assert.equal((await h.sync(request({ mode: "live", targetId: "11111111-1111-4111-8111-111111111111" }))).status, 401);
  const invalid = load("handlers").createHttpHandlers({ environment: { SATYA_PULSE_MODE: "invalid" } });
  assert.equal((await invalid.sync(request({}))).status, 401);
  for (const relative of ["src/app/api/auth/x/start/route.ts", "src/app/api/auth/x/callback/route.ts", "src/components/dashboard/x-login.tsx", "src/lib/http/x-login.ts"]) {
    assert.equal(existsSync(path.join(root, relative)), false);
  }
});

test("daily admin sync always composes a 24h collector without mutating broader cold-start settings", async () => {
  const settings = { collectionLookbackHours: 168 };
  const pool = {};
  const app = {};
  const result = await load("handlers").incrementalLiveApplication(environment, () => ({ settings, pool }),
    (receivedPool, receivedSettings, receivedEnvironment) => {
      assert.equal(receivedPool, pool);
      assert.equal(receivedSettings.collectionLookbackHours, 24);
      assert.equal(receivedEnvironment, environment);
      return app;
    });
  assert.equal(result, app);
  assert.equal(settings.collectionLookbackHours, 168);
});
