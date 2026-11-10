import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import http2 from "node:http2";
import net from "node:net";
import tls from "node:tls";
import dgram from "node:dgram";
import dns from "node:dns";
import { createRequire, syncBuiltinESMExports } from "node:module";
import path from "node:path";
import test, { after, mock } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const testBuildRoot = path.join(root, ".test-build");
mkdirSync(testBuildRoot, { recursive: true });
const buildRoot = mkdtempSync(path.join(testBuildRoot, "runtime-"));
after(() => rmSync(buildRoot, { recursive: true, force: true }));

execFileSync(
  process.execPath,
  [
    path.join(root, "node_modules/typescript/bin/tsc"),
    "--target", "ES2022",
    "--module", "commonjs",
    "--moduleResolution", "node",
    "--strict",
    "--skipLibCheck",
    "--rootDir", path.join(root, "src"),
    "--outDir", buildRoot,
    path.join(root, "src/lib/runtime/index.ts"),
    path.join(root, "src/app/api/status/route.ts"),
  ],
  { cwd: root, stdio: "inherit" },
);

let networkAttempts = 0;
const denyNetwork = () => {
  networkAttempts++;
  throw new Error("Runtime must not use the network");
};
for (const [object, method] of [
  [globalThis, "fetch"],
  [http, "request"], [http, "get"],
  [https, "request"], [https, "get"],
  [http2, "connect"],
  [net, "connect"], [net, "createConnection"], [net.Socket.prototype, "connect"],
  [tls, "connect"],
  [dgram.Socket.prototype, "send"],
  [dns, "lookup"], [dns, "resolve"],
  [dns.promises, "lookup"], [dns.promises, "resolve"],
]) {
  mock.method(object, method, denyNetwork);
}
syncBuiltinESMExports();

const require = createRequire(import.meta.url);
const runtimePath = path.join(buildRoot, "lib/runtime/index.js");
const { composeRuntime, getRuntimeStatus } = require(runtimePath);
const { readRuntimeMode } = require(path.join(buildRoot, "lib/runtime/environment.js"));
const { ConfigValidationError } = require(path.join(buildRoot, "lib/contracts/config.js"));
const route = require(path.join(buildRoot, "app/api/status/route.js"));

after(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
  assert.equal(networkAttempts, 0, "including runtime module initialization");
});

function assertUnavailable(status) {
  assert.equal(status.mode, "live");
  assert.equal(status.usedSampleData, false);
  assert.equal(status.error.code, "live_unavailable");
  assert.deepEqual(status.data, []);
  assert.equal("coverage" in status, false);
}

test("A27 Demo reads only public mode/deployment selectors, never secrets/dependencies or the network", async () => {
  for (const mode of [undefined, "demo"]) {
    const accesses = [];
    const environment = new Proxy({}, {
      get(_target, key) {
        accesses.push(key);
        assert.ok(["SATYA_PULSE_MODE", "SATYA_PULSE_DEPLOYMENT"].includes(key));
        return key === "SATYA_PULSE_MODE" ? mode : undefined;
      },
      ownKeys() {
        assert.fail("Environment must not be enumerated or copied");
      },
    });
    const runtime = composeRuntime(environment);
    assert.equal(runtime.mode, "demo");
    assert.deepEqual(runtime.store.posts, []);
    const context = {
      jobId: "synthetic-only",
      epoch: "1",
      lane: "discovery",
      deadline: "2000-01-01T00:00:00.000Z",
      signal: new AbortController().signal,
    };
    for (const kind of ["snowflake", "time"]) {
      const page = await runtime.adapter.fetchPage({
        targetExternalId: "1",
        stream: "authored_timeline",
        rootExternalId: null,
        conversationId: null,
        lowerBound: { kind, value: null },
        pageToken: null,
        requestedPageSize: 20,
      }, context);
      assert.deepEqual(page, {
        ok: true,
        value: { posts: [], nextToken: null, candidateBoundary: { kind, value: null } },
      });
    }
    assert.deepEqual(await runtime.adapter.lookupPosts(["1"], context), { ok: true, value: [] });
    assert.deepEqual(await runtime.adapter.resolveTarget("synthetic-only", context), {
      ok: false,
      error: { code: "invalid_payload", httpStatus: null, retryAfter: null },
    });
    const status = getRuntimeStatus(environment);
    assert.equal(status.mode, "demo");
    assert.equal(status.usedSampleData, true);
    assert.deepEqual(status.data, []);
    assert.deepEqual(status.coverage.streams, []);
    assert.deepEqual(accesses, ["SATYA_PULSE_MODE", "SATYA_PULSE_DEPLOYMENT", "SATYA_PULSE_MODE", "SATYA_PULSE_DEPLOYMENT"]);
    assert.equal(networkAttempts, 0);
  }
});

test("A27 repeated Demo compositions have isolated empty stores and adapters", async () => {
  const first = composeRuntime({});
  for (let index = 0; index < 5; index++) {
    const next = composeRuntime({ SATYA_PULSE_MODE: "demo" });
    assert.notEqual(first, next);
    assert.notEqual(first.store, next.store);
    assert.notEqual(first.store.posts, next.store.posts);
    assert.notEqual(first.adapter, next.adapter);
    assert.throws(() => first.store.posts.push({}), TypeError);
    const result = await first.adapter.lookupPosts([]);
    result.value.push({ externalId: "synthetic-only" });
    assert.deepEqual((await next.adapter.lookupPosts([])).value, []);
    assert.deepEqual((await first.adapter.lookupPosts([])).value, []);
    assert.deepEqual(next.store.posts, []);
  }
});

test("A27 Live missing, malformed and configured-but-unimplemented dependencies fail closed", () => {
  const configurations = [
    {},
    { DATABASE_URL: "", X_BEARER_TOKEN: "" },
    { DATABASE_URL: "not-a-url", X_BEARER_TOKEN: "malformed\nvalue" },
    { DATABASE_URL: "https://invalid.example/database", X_BEARER_TOKEN: "synthetic-token" },
    { DATABASE_URL: "postgresql://127.0.0.1:1/synthetic" },
    { X_BEARER_TOKEN: "synthetic-token" },
    {
      DATABASE_URL: "postgresql://127.0.0.1:1/synthetic",
      X_BEARER_TOKEN: "synthetic-token",
    },
  ];
  for (const configuration of configurations) {
    const environment = { ...configuration, SATYA_PULSE_MODE: "live" };
    const runtime = composeRuntime(environment);
    assert.equal(runtime.mode, "live");
    assert.equal("store" in runtime, false);
    assert.equal("adapter" in runtime, false);
    assertUnavailable(getRuntimeStatus(environment));
  }
  assert.equal(networkAttempts, 0);
});

test("A27 invalid/unreadable mode fails closed and never reflects errors or credentials", () => {
  assert.equal(readRuntimeMode({}), "demo");
  assert.equal(readRuntimeMode({ SATYA_PULSE_MODE: "live" }), "live");
  for (const value of ["", "DEMO", " live ", "unexpected", null, 0, false]) {
    const environment = { SATYA_PULSE_MODE: value };
    assert.throws(() => readRuntimeMode(environment), ConfigValidationError);
    assertUnavailable(getRuntimeStatus(environment));
  }
  const sentinel = "SYNTHETIC_SECRET_MUST_NOT_BE_REFLECTED";
  for (const environment of [
    { SATYA_PULSE_MODE: sentinel, DATABASE_URL: sentinel, X_BEARER_TOKEN: sentinel },
    { get SATYA_PULSE_MODE() { throw new Error(sentinel); } },
    {
      SATYA_PULSE_MODE: "live",
      get DATABASE_URL() { throw new Error(sentinel); },
      get X_BEARER_TOKEN() { throw new Error(sentinel); },
    },
  ]) {
    const status = getRuntimeStatus(environment);
    assertUnavailable(status);
    assert.equal(JSON.stringify(status).includes(sentinel), false);
  }
});

test("A27 HTTP mode/credential query parameters cannot override server configuration", async () => {
  assert.equal(route.dynamic, "force-dynamic");
  assert.equal(route.revalidate, 0);
  const previous = process.env.SATYA_PULSE_MODE;
  try {
    for (const mode of [undefined, "live", "demo", "invalid"]) {
      if (mode === undefined) delete process.env.SATYA_PULSE_MODE;
      else process.env.SATYA_PULSE_MODE = mode;
      for (const query of [
        "",
        "?mode=demo",
        "?mode=live",
        "?SATYA_PULSE_MODE=demo&mode=demo&mode=live&DATABASE_URL=sentinel&X_BEARER_TOKEN=sentinel",
      ]) {
        const response = route.GET(new Request(`http://localhost/api/status${query}`));
        assert.equal(response.headers.get("cache-control"), "no-store");
        const status = await response.json();
        if (mode === undefined || mode === "demo") {
          assert.equal(response.status, 200);
          assert.equal(status.mode, "demo");
          assert.equal(status.usedSampleData, true);
          assert.deepEqual(status.data, []);
        } else {
          assert.equal(response.status, 503);
          assertUnavailable(status);
        }
        assert.equal(JSON.stringify(status).includes("sentinel"), false);
      }
    }
  } finally {
    if (previous === undefined) delete process.env.SATYA_PULSE_MODE;
    else process.env.SATYA_PULSE_MODE = previous;
  }
});

test("A27 runtime import is rejected outside the react-server condition", () => {
  const result = spawnSync(process.execPath, ["-e", `require(${JSON.stringify(runtimePath)})`], {
    cwd: root,
    encoding: "utf8",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /cannot be imported from a Client Component/);
});
