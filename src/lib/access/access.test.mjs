import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
mkdirSync(path.join(root, ".test-build"), { recursive: true });
const out = mkdtempSync(path.join(root, ".test-build/access-"));
after(() => rmSync(out, { recursive: true, force: true }));
execFileSync(process.execPath, [
  path.join(root, "node_modules/typescript/bin/tsc"), "--target", "ES2022",
  "--module", "commonjs", "--moduleResolution", "node", "--strict", "--skipLibCheck",
  "--rootDir", path.join(root, "src"), "--outDir", out, path.join(root, "src/lib/access/index.ts"),
], { stdio: "inherit" });
const { evaluateActivityGate, authorizeLocalDemoRequest, readLocalIsolation, reserveAuthorizedHttpAttempt, DEMO_SCOPE, DEMO_EVIDENCE } =
  createRequire(import.meta.url)(path.join(out, "lib/access/index.js"));
const context = {
  ...DEMO_SCOPE, now: "2026-11-08T00:00:00.000Z",
  authenticated: true, subject: "synthetic-operator",
  accountId: "synthetic-account", databaseIdentity: "isolated-synthetic-database",
  tokenAvailable: true, sendEnabled: true,
  acceptedRunId: "synthetic-run", dataSnapshotId: "immutable-synthetic-snapshot", applicationVersion: "synthetic-commit",
  http: { taskId: "synthetic-task", kind: "sync", endpoint: "/synthetic", fields: ["id"], requestType: "lookup" },
};
const permissions = ["implementation_assignment", "synthetic_isolation", "read_approval",
  "database_identity", "http_authorization", "endpoint_capabilities", "window_scope",
  "host_capabilities", "content_policy", "quality_evaluation", "live_acceptance", "publication_approval"];
const records = permissions.map((permission) => ({
  ...context, permission, approved: true, revoked: false, approver: "synthetic-test",
  approvedAt: "2026-11-07T00:00:00.000Z", expiresAt: "2026-11-09T00:00:00.000Z",
  reviewCondition: "synthetic only", references: ["synthetic evidence fixture"],
  http: { taskId: "synthetic-task", kind: "sync", operator: "synthetic-operator",
    endpoints: ["/synthetic"], fields: ["id"], requestTypes: ["lookup"], maxRequests: 2 },
}));
test("A48/A57 each activity requires its own positive scoped evidence; token is not authorization", () => {
  for (const activity of ["live_read", "x_http", "live_sync", "live_acceptance", "publication"]) {
    assert.equal(evaluateActivityGate(activity, context, []).allowed, false);
    assert.equal(evaluateActivityGate(activity, context, records).allowed, true);
    assert.equal(evaluateActivityGate(activity, { ...context, authenticated: false }, records).code, "unauthenticated");
    const required = evaluateActivityGate(activity, context, []).missing;
    for (const permission of required) {
      assert.equal(evaluateActivityGate(activity, context, records.filter((row) => row.permission !== permission)).allowed, false);
      for (const changes of [
        { revoked: true }, { approved: false }, { expiresAt: context.now }, { approvedAt: "2099-01-01T00:00:00Z" },
        { approver: "" }, { references: [] }, { reviewCondition: "" }, { designRevision: "other" },
        { environmentId: "other" }, { targetId: "other" }, { accountId: "other" }, { databaseIdentity: "other" },
      ]) assert.equal(evaluateActivityGate(activity, context, records.map((row) => row.permission === permission ? { ...row, ...changes } : row)).allowed, false);
    }
  }
});
test("Cached reads do not require HTTP capability, and publication is not implied by sync permission", () => {
  assert.equal(evaluateActivityGate("live_read", { ...context, tokenAvailable: false, sendEnabled: false }, records).allowed, true);
  assert.equal(evaluateActivityGate("x_http", { ...context, tokenAvailable: false }, records).allowed, false);
  assert.equal(evaluateActivityGate("live_sync", { ...context, sendEnabled: false }, records).allowed, false);
  assert.equal(evaluateActivityGate("publication", context, records.filter((row) => row.permission !== "publication_approval")).allowed, false);
});
test("Contradictory scoped evidence and unknown configuration fail closed", () => {
  assert.equal(evaluateActivityGate("live_read", context, [...records, { ...records[2], revoked: true }]).allowed, false);
  assert.equal(evaluateActivityGate("live_read", { ...context, now: "bad" }, records).code, "invalid_config");
  assert.equal(evaluateActivityGate("made_up", context, records).code, "invalid_config");
  assert.equal(evaluateActivityGate("live_read", context, [null]).code, "invalid_config");
  assert.equal(evaluateActivityGate("live_read", { ...context, authenticated: "true" }, records).code, "unauthenticated");
  assert.equal(evaluateActivityGate("x_http", { ...context, sendEnabled: "true" }, records).allowed, false);
  assert.equal(evaluateActivityGate("demo", { ...context, ...DEMO_SCOPE }, DEMO_EVIDENCE).allowed, true);
  assert.equal(evaluateActivityGate("live_sync", context, DEMO_EVIDENCE).allowed, false);
});
test("Local synthetic reads and same-origin POST work; external hosts/proxies/cross-site/missing origins deny", () => {
  const request = (url, headers = {}) => new Request(url, { headers });
  const isolation = readLocalIsolation({ SATYA_PULSE_LOCAL_ISOLATION: "loopback-no-proxy-v1" });
  const authorize = (input, mutation) => authorizeLocalDemoRequest(input, mutation, isolation);
  assert.equal(authorizeLocalDemoRequest(request("http://localhost/api/posts"), false).allowed, false);
  assert.equal(readLocalIsolation({}), null);
  assert.equal(authorize(request("http://localhost:3000/api/posts"), false).allowed, true);
  assert.equal(authorize(request("http://127.0.0.1:3000/api/sync", { origin: "http://127.0.0.1:3000" }), true).allowed, true);
  assert.equal(authorize(request("http://localhost/api/posts", { "x-forwarded-for": "::ffff:127.0.0.1" }), false).allowed, true);
  for (const input of [
    request("https://external.example/api/posts"),
    request("http://localhost/api/posts", { host: "external.example" }),
    request("http://localhost/api/posts", { "x-forwarded-host": "external.example" }),
    request("http://localhost/api/posts", { origin: "https://external.example" }),
    request("http://localhost/api/posts", { "sec-fetch-site": "cross-site" }),
    request("http://localhost/api/posts", { forwarded: "for=198.51.100.1;host=localhost" }),
    request("http://localhost/api/posts", { forwarded: "for=127.0.0.1" }),
    request("http://localhost/api/posts", { "x-forwarded-for": "198.51.100.1" }),
    request("http://localhost/api/posts", { "x-forwarded-for": "127.0.0.1, 198.51.100.1" }),
  ]) assert.equal(authorize(input, false).allowed, false);
  assert.equal(authorize(request("http://localhost/api/sync"), true).allowed, false);
  assert.equal(authorize(request("http://localhost:3000/api/sync", { origin: "http://localhost:3001" }), true).allowed, false);
});

test("Publication and acceptance bind an immutable run, data snapshot and application version", () => {
  for (const activity of ["publication", "live_acceptance"]) {
    for (const field of ["acceptedRunId", "dataSnapshotId", "applicationVersion"]) {
      for (const value of [null, "", "different"]) {
        assert.equal(evaluateActivityGate(activity, { ...context, [field]: value }, records).allowed, false);
      }
    }
  }
});

test("HTTP task scope, operator, endpoints, fields and request types cannot be widened", async () => {
  for (const changes of [
    { taskId: "other" }, { kind: "probe" }, { endpoint: "/different" },
    { fields: ["id", "body"] }, { fields: [] }, { requestType: "timeline" },
  ]) assert.equal(evaluateActivityGate("x_http", { ...context, http: { ...context.http, ...changes } }, records).allowed, false);
  assert.equal(evaluateActivityGate("x_http", { ...context, subject: "different-operator" }, records).allowed, false);
  assert.equal(evaluateActivityGate("x_http", { ...context, http: undefined }, records).allowed, false);
  assert.equal((await reserveAuthorizedHttpAttempt("x_http", context, records, null)).allowed, false);
  for (const maxRequests of [0, 1, 2, 30, 150, 10001, "30", null, undefined]) {
    const legacy = records.map((row) => {
      if (row.permission !== "http_authorization") return row;
      const http = { ...row.http };
      if (maxRequests === undefined) delete http.maxRequests;
      else http.maxRequests = maxRequests;
      return { ...row, http };
    });
    assert.equal(evaluateActivityGate("x_http", context, legacy).allowed, true, JSON.stringify(maxRequests));
  }
  const counts = new Map();
  let seenKey = "";
  const ledger = { reserve: async (key) => {
    seenKey = key;
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return count;
  } };
  const results = [];
  for (let index = 0; index < 31; index++) results.push(await reserveAuthorizedHttpAttempt("x_http", context, records, ledger));
  assert.equal(results.every((result, index) => result.allowed && result.attempt === index + 1), true);
  counts.set(seenKey, 30);
  const continued = await reserveAuthorizedHttpAttempt("x_http", context, records, ledger);
  assert.equal(continued.allowed, true);
  assert.equal(continued.attempt, 31);
  const rejected = await reserveAuthorizedHttpAttempt("x_http", {
    ...context, http: { ...context.http, endpoint: "/other" },
  }, records, ledger);
  assert.equal(rejected.allowed, false);
  assert.equal(counts.get(seenKey), 31);
  assert.equal((await reserveAuthorizedHttpAttempt("x_http", context, records, { reserve: async () => null })).allowed, false);
});

test("Repository launcher refuses non-loopback binds before starting a server", () => {
  const result = spawnSync(process.execPath, ["scripts/local-server.mjs", "start", "--hostname", "0.0.0.0"], { cwd: root, encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /permits only/);
});

test("Independent HTTP tasks keep independent counts and scoped revocations", async () => {
  const first = records.find((row) => row.permission === "http_authorization");
  const second = { ...first, http: { ...first.http, taskId: "second-task", maxRequests: 1 } };
  const evidence = [...records, second];
  const secondContext = { ...context, http: { ...context.http, taskId: "second-task" } };
  assert.equal(evaluateActivityGate("x_http", context, evidence).allowed, true);
  assert.equal(evaluateActivityGate("x_http", secondContext, evidence).allowed, true);
  const rows = new Map();
  const ledger = { reserve: async (key) => {
    const count = (rows.get(key) ?? 0) + 1;
    rows.set(key, count);
    return count;
  } };
  assert.equal((await reserveAuthorizedHttpAttempt("x_http", secondContext, evidence, ledger)).attempt, 1);
  assert.equal((await reserveAuthorizedHttpAttempt("x_http", secondContext, evidence, ledger)).attempt, 2);
  assert.equal((await reserveAuthorizedHttpAttempt("x_http", context, evidence, ledger)).attempt, 1);
  const revoked = [...evidence, { ...second, revoked: true }];
  assert.equal(evaluateActivityGate("x_http", context, revoked).allowed, true);
  assert.equal(evaluateActivityGate("x_http", secondContext, revoked).allowed, false);
  assert.equal((await reserveAuthorizedHttpAttempt("x_http", secondContext, revoked, ledger)).allowed, false);
  assert.equal([...rows.keys()].filter((key) => key.includes("second-task")).length, 1);
  assert.equal(rows.get([...rows.keys()].find((key) => key.includes("second-task"))), 2);
});
