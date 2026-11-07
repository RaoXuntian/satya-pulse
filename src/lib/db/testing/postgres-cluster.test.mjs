import assert from "node:assert/strict";
import test from "node:test";
import { createIsolatedPostgres } from "./postgres-cluster.mjs";

const local = "unix:///var/run/docker.sock";
const alternate = "unix:///run/st04/docker.sock";
const remote = "ssh://uncontacted.invalid";
const overrides = ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"];

function fixture({ environment = {}, selected = "default", contexts = {}, port = "127.0.0.1:49123" } = {}) {
  const calls = [];
  const state = { selected, contexts: { local, remote, ...contexts }, port, ownerOverride: null };
  const command = (file, args, options) => {
    assert.equal(file, "docker");
    const env = { ...options.env };
    const pinned = args[0] === "--host" ? args[1] : null;
    const action = pinned ? args.slice(2) : args;
    const context = env.DOCKER_CONTEXT || (pinned || env.DOCKER_HOST ? "default" : state.selected);
    const contextEndpoint = (name) => {
      if (name === "default") return env.DOCKER_HOST || local;
      if (!(name in state.contexts)) throw new Error("context not found");
      return state.contexts[name];
    };
    calls.push({ args: [...args], action, env, options: { ...options }, pinned });
    if (action[0] === "context" && action[1] === "show") {
      if (state.failShow) throw new Error("context show failed");
      state.afterShow?.();
      return `${context}\n`;
    }
    if (action[0] === "context" && action[1] === "inspect") {
      const name = action[2] && action[2] !== "--format" ? action[2] : context;
      return `${contextEndpoint(name)}\n`;
    }
    // This fake records routing but never invokes a CLI or opens any socket.
    calls.at(-1).effectiveEndpoint = pinned || contextEndpoint(context);
    switch (action[0]) {
      case "info": return "29.1.3\n";
      case "run": {
        state.name = action[action.indexOf("--name") + 1];
        state.nonce = action.find((value) => value.startsWith("satya-pulse.st04-test=")).split("=")[1];
        state.database = action.find((value) => value.startsWith("POSTGRES_DB=")).split("=")[1];
        assert.match(state.name, /^st04-pg-[0-9a-f]{32}$/);
        assert.equal(state.name, `st04-pg-${state.nonce}`);
        assert.equal(state.database, `st04_${state.nonce}`);
        assert.ok(action.includes("--rm"));
        assert.equal(action[action.indexOf("--publish") + 1], "127.0.0.1::5432");
        assert.ok(action.some((value) => value.includes("@sha256:")));
        state.containerExists = state.createOnRun !== false;
        state.afterRun?.();
        if (state.runError) throw state.runError;
        return "fake-container-id\n";
      }
      case "port": return `${state.port}\n`;
      case "inspect":
        assert.equal(action.at(-1), state.name);
        if (state.inspectError) throw state.inspectError;
        if (!state.containerExists) throw Object.assign(new Error("Docker inspect failed"), {
          status: 1, signal: null,
          stderr: Buffer.from(`Error: No such ${state.missingKind ?? "object"}: ${state.name}\n`),
        });
        return `${state.ownerOverride ?? state.nonce}\n`;
      case "rm":
        assert.deepEqual(action, ["rm", "--force", "--volumes", state.name]);
        if (state.removeError) throw state.removeError;
        state.containerExists = false;
        state.removed = true;
        return `${state.name}\n`;
      default: throw new Error(`Unexpected fake command: ${action.join(" ")}`);
    }
  };
  class FakePool {
    constructor(options) {
      assert.equal(options.database, state.database);
      assert.equal(options.host, "127.0.0.1");
      assert.equal(options.password, state.nonce);
      assert.equal(options.ssl, false);
      assert.equal(options.connectionTimeoutMillis, 2_000);
      assert.equal(options.max, 12);
      assert.equal(options.options, "-c timezone=UTC -c statement_timeout=5000 -c lock_timeout=4000");
    }
    on() {}
    async query() { return { rows: [{ db: state.database, version: "PostgreSQL fake" }] }; }
    async end() { state.ended = true; }
  }
  return {
    calls, state, environment,
    start: () => createIsolatedPostgres({ command, environment, Pool: FakePool }),
  };
}

const daemonCalls = (subject) => subject.calls.filter(({ action }) => action[0] !== "context");

async function rejectsBeforeDaemon(subject, error = /local Docker daemon/) {
  let cluster;
  try {
    await assert.rejects(async () => { cluster = await subject.start(); }, error);
    assert.deepEqual(daemonCalls(subject), [], "No info/run/port/inspect/rm may occur before validation");
  } finally { await cluster?.dispose(); }
}

function assertPinned(subject, endpoint) {
  assert.deepEqual(subject.calls.slice(0, 2).map(({ action }) => action.slice(0, 2)), [
    ["context", "show"], ["context", "inspect"],
  ]);
  assert.equal(daemonCalls(subject)[0].action[0], "info");
  for (const call of subject.calls) {
    assert.equal(call.options.timeout, 120_000);
    assert.equal(call.options.encoding, "utf8");
    assert.deepEqual(call.options.stdio, ["ignore", "pipe", "pipe"]);
  }
  for (const call of daemonCalls(subject)) {
    assert.equal(call.pinned, endpoint);
    assert.equal(call.effectiveEndpoint, endpoint);
    for (const name of overrides) assert.equal(Object.hasOwn(call.env, name), false, name);
  }
}

test("remote DOCKER_CONTEXT overrides a Unix DOCKER_HOST and is rejected before any daemon access", async () => {
  await rejectsBeforeDaemon(fixture({ environment: { DOCKER_CONTEXT: "remote", DOCKER_HOST: local } }));
});

test("a saved remote context without environment selectors is rejected before any daemon access", async () => {
  await rejectsBeforeDaemon(fixture({ selected: "remote" }));
});

test("an explicit Unix host overrides a saved remote context and pins the complete lifecycle", async () => {
  const subject = fixture({ selected: "remote", environment: {
    DOCKER_HOST: alternate, DOCKER_TLS: "1", DOCKER_TLS_VERIFY: "1", DOCKER_CERT_PATH: "/unused/certs",
    KEEP_FOR_TEST: "preserved",
  } });
  const cluster = await subject.start();
  try { assert.equal(cluster.database, subject.state.database); }
  finally { await cluster.dispose(); }
  assertPinned(subject, alternate);
  assert.deepEqual(daemonCalls(subject).map(({ action }) => action[0]), ["info", "run", "port", "inspect", "rm"]);
  assert.ok(subject.state.ended && subject.state.removed);
  assert.ok(subject.calls.every(({ env }) => env.KEEP_FOR_TEST === "preserved"));
});

test("a remote DOCKER_HOST is rejected even with a saved local context", async () => {
  await rejectsBeforeDaemon(fixture({ selected: "local", environment: { DOCKER_HOST: "tcp://uncontacted.invalid:2376" } }));
});

test("an explicit named local context takes precedence over a remote DOCKER_HOST", async () => {
  const subject = fixture({ environment: { DOCKER_CONTEXT: "local", DOCKER_HOST: remote } });
  const cluster = await subject.start();
  await cluster.dispose();
  assertPinned(subject, local);
});

test("default context uses Docker's locally resolved endpoint rather than assuming it is local", async () => {
  await rejectsBeforeDaemon(fixture({ environment: { DOCKER_CONTEXT: "default", DOCKER_HOST: remote } }));
});

test("a saved local context is inspected explicitly even if the selected context changes", async () => {
  const subject = fixture({ selected: "local" });
  subject.state.afterShow = () => { subject.state.selected = "remote"; };
  const cluster = await subject.start();
  await cluster.dispose();
  assert.equal(subject.calls[1].action[2], "local");
  assertPinned(subject, local);
});

test("unknown contexts and failed metadata commands fail closed before info/run/rm", async () => {
  await rejectsBeforeDaemon(fixture({ environment: { DOCKER_CONTEXT: "missing", DOCKER_HOST: local } }), /context not found/);
  const failedShow = fixture();
  failedShow.state.failShow = true;
  await rejectsBeforeDaemon(failedShow, /context show failed/);
});

test("empty, malformed and non-Unix endpoints fail closed before any daemon access", async () => {
  for (const endpoint of ["", "unix://", "unix://relative/socket", "unix:///", "unix:///socket\nextra",
    "https://uncontacted.invalid", "tcp://127.0.0.1:2375", "npipe:////./pipe/docker_engine"]) {
    await rejectsBeforeDaemon(fixture({ selected: "invalid", contexts: { invalid: endpoint } }));
  }
});

test("cleanup is pinned to the validated endpoint despite later environment and context changes", async () => {
  const subject = fixture({ environment: { DOCKER_CONTEXT: "local", DOCKER_CONFIG: "/unused/config" } });
  const cluster = await subject.start();
  Object.assign(subject.environment, {
    DOCKER_CONTEXT: "remote", DOCKER_HOST: remote, DOCKER_TLS: "1", DOCKER_TLS_VERIFY: "1",
    DOCKER_CERT_PATH: "/other/certs", DOCKER_CONFIG: "/changed/config",
  });
  subject.state.selected = "remote";
  subject.state.contexts.local = remote;
  await cluster.dispose();
  await cluster.dispose();
  assertPinned(subject, local);
  assert.equal(subject.calls.filter(({ action }) => action[0] === "context").length, 2);
  assert.equal(daemonCalls(subject).filter(({ action }) => action[0] === "rm").length, 1);
});

test("startup-failure cleanup uses the same pinned endpoint and ownership label guard", async () => {
  const subject = fixture({ environment: { DOCKER_CONTEXT: "local" }, port: "0.0.0.0:49123" });
  await assert.rejects(subject.start(), /Unexpected test port binding/);
  assertPinned(subject, local);
  assert.ok(subject.state.removed);
});

test("pinned cleanup refuses a mismatched container ownership label", async () => {
  const subject = fixture({ environment: { DOCKER_CONTEXT: "local" } });
  const cluster = await subject.start();
  try {
    subject.state.ownerOverride = "not-our-nonce";
    await assert.rejects(cluster.dispose(), /not owned by this test/);
    assert.equal(daemonCalls(subject).filter(({ action }) => action[0] === "rm").length, 0);
  } finally {
    subject.state.ownerOverride = null;
    await cluster.dispose();
  }
  assertPinned(subject, local);
});

test("creation followed by a lost CLI response removes the owned container on the pinned daemon", async () => {
  for (const code of ["ETIMEDOUT", "ECONNRESET"]) {
    const subject = fixture({ environment: { DOCKER_CONTEXT: "local" } });
    const original = Object.assign(new Error(`run response lost: ${code}`), { code });
    subject.state.runError = original;
    subject.state.afterRun = () => {
      subject.environment.DOCKER_CONTEXT = "remote";
      subject.state.contexts.local = remote;
      subject.state.selected = "remote";
    };
    await assert.rejects(subject.start(), (error) => error === original);
    assertPinned(subject, local);
    assert.deepEqual(daemonCalls(subject).map(({ action }) => action[0]), ["info", "run", "inspect", "rm"]);
    assert.equal(subject.state.containerExists, false);
    assert.equal(subject.state.removed, true);
  }
});

test("failed creation with an absent container preserves the original error without claiming removal", async (t) => {
  const logs = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  for (const missingKind of ["object", "container"]) {
    const subject = fixture();
    const original = new Error("creation did not complete");
    Object.assign(subject.state, { runError: original, createOnRun: false, missingKind });
    await assert.rejects(subject.start(), (error) => error === original);
    assertPinned(subject, local);
    assert.deepEqual(daemonCalls(subject).map(({ action }) => action[0]), ["info", "run", "inspect"]);
    assert.equal(subject.state.removed, undefined);
  }
  assert.deepEqual(logs, []);
});

test("failed creation never removes a foreign owner and reports both startup and cleanup errors", async (t) => {
  const logs = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  const subject = fixture();
  const original = new Error("run response lost");
  Object.assign(subject.state, { runError: original, ownerOverride: "foreign-owner" });
  const listeners = ["SIGINT", "SIGTERM"].map((signal) => process.listenerCount(signal));
  await assert.rejects(subject.start(), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.cause, original);
    assert.equal(error.errors[0], original);
    assert.match(error.errors[1].message, /not owned by this test/);
    return true;
  });
  assertPinned(subject, local);
  assert.deepEqual(daemonCalls(subject).map(({ action }) => action[0]), ["info", "run", "inspect"]);
  assert.equal(subject.state.containerExists, true);
  assert.deepEqual(["SIGINT", "SIGTERM"].map((signal) => process.listenerCount(signal)), listeners);
  assert.deepEqual(logs, []);
});

test("failed creation with inspection failure cannot mistake unknown ownership for absence", async (t) => {
  const logs = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  for (const stderr of ["daemon unavailable", "Error: No such object: some-other-container"]) {
    const subject = fixture();
    const original = new Error("run response lost");
    const cleanup = Object.assign(new Error("inspection failed"), { status: 1, stderr: Buffer.from(stderr) });
    Object.assign(subject.state, { runError: original, inspectError: cleanup });
    await assert.rejects(subject.start(), (error) => {
      assert.ok(error instanceof AggregateError);
      assert.equal(error.cause, original);
      assert.deepEqual(error.errors, [original, cleanup]);
      return true;
    });
    assertPinned(subject, local);
    assert.deepEqual(daemonCalls(subject).map(({ action }) => action[0]), ["info", "run", "inspect"]);
    assert.equal(subject.state.containerExists, true);
  }
  assert.deepEqual(logs, []);
});

test("failed creation with failed removal exposes the original and cleanup failures, never success", async (t) => {
  const logs = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  const subject = fixture();
  const original = new Error("run response lost");
  const cleanup = new Error("removal failed");
  Object.assign(subject.state, { runError: original, removeError: cleanup });
  const listeners = ["SIGINT", "SIGTERM"].map((signal) => process.listenerCount(signal));
  await assert.rejects(subject.start(), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.cause, original);
    assert.deepEqual(error.errors, [original, cleanup]);
    return true;
  });
  assertPinned(subject, local);
  assert.deepEqual(daemonCalls(subject).map(({ action }) => action[0]), ["info", "run", "inspect", "rm"]);
  assert.equal(subject.state.containerExists, true);
  assert.equal(subject.state.removed, undefined);
  assert.deepEqual(["SIGINT", "SIGTERM"].map((signal) => process.listenerCount(signal)), listeners);
  assert.deepEqual(logs, []);
});
