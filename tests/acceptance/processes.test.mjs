import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { spawnOwned, runBoundStage } from "./processes.mjs";

async function fixture(t, nested = false, graceful = false, independent = false) {
  const owned = spawnOwned(process.execPath, ["tests/acceptance/process-fixture.cjs",
    independent ? "orphan-detached" : nested ? "nested" : "parent", graceful ? "graceful" : "ignore"],
  { stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => owned.stop({ graceMs: 100 }));
  let output = "";
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Fixture did not become ready")), 5000);
    owned.child.stdout.on("data", (chunk) => {
      output += chunk;
      const line = output.split("\n").find((value) => value.startsWith("{"));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line)); }
    });
    owned.child.once("error", (error) => { clearTimeout(timer); reject(error); });
  });
  const url = `http://127.0.0.1:${ready.port}`;
  assert.equal(await (await fetch(url)).text(), "synthetic process fixture");
  return { owned, url, output: () => output };
}

test("ST17 review: final stage rejects build identity changed during successful execution", async (t) => {
  const file = path.resolve(".test-build", `build-identity-${randomUUID()}`);
  mkdirSync(".test-build", { recursive: true }); writeFileSync(file, "expected");
  t.after(() => rmSync(file, { force: true }));
  let checks = 0, active;
  await assert.rejects(runBoundStage(process.execPath,
    ["-e", "require('node:fs').writeFileSync(process.argv[1], 'changed')", file], {
      options: { stdio: "ignore" },
      checkIdentity: () => { checks++; assert.equal(readFileSync(file, "utf8"), "expected", "build identity changed"); },
      onActive: (owned) => { active = owned; },
    }), /build identity changed/);
  assert.equal(checks, 2, "the only/final stage must recheck after execution");
  assert.equal(active, undefined);
});

test("ST17 review: exited launcher cannot hide a live SIGTERM-ignoring descendant or inherited stdio", async (t) => {
  const { owned, url, output } = await fixture(t);
  owned.child.kill("SIGTERM");
  await owned.completed;
  assert.equal((await fetch(url)).status, 200, "reproduce the old immediate-process-only leak");
  const result = await owned.stop({ graceMs: 100 });
  assert.equal(result.escalated, true);
  assert.match(output(), /LEAF_SIGTERM/);
  await assert.rejects(fetch(url), /fetch failed/);
  assert.deepEqual(await owned.stop(), result, "shutdown is awaited and idempotent");
});

test("ST17 review: stage shutdown owns nested server groups and waits before identity check or lock release", async () => {
  let url, stopped = false, checks = 0;
  const code = await runBoundStage(process.execPath, ["tests/acceptance/process-fixture.cjs", "nested"], {
    options: { stdio: ["ignore", "pipe", "pipe"] }, graceMs: 100,
    checkIdentity: () => { if (++checks === 2) assert.equal(stopped, true); },
    onActive: (owned) => {
      if (!owned) { stopped = true; return; }
      let output = "";
      owned.child.stdout.on("data", (chunk) => {
        output += chunk;
        const line = output.split("\n").find((value) => value.startsWith("{"));
        if (!line || url) return;
        url = `http://127.0.0.1:${JSON.parse(line).port}`;
        void owned.stop({ graceMs: 100 });
      });
    },
  });
  assert.equal(code, 0);
  assert.equal(stopped, true); assert.equal(checks, 2); assert.ok(url);
  await assert.rejects(fetch(url), /fetch failed/);
});

test("ST17 review: graceful group termination permits cleanup hooks without force killing", async (t) => {
  const { owned, url, output } = await fixture(t, false, true);
  const result = await owned.stop({ graceMs: 2000 });
  assert.equal(result.escalated, false);
  assert.match(output(), /LEAF_SIGTERM/);
  await assert.rejects(fetch(url), /fetch failed/);
});

test("ST17 review: detached independent-stdio server remains owned after its launcher has exited", async (t) => {
  const { owned, url } = await fixture(t, true, false, true);
  assert.equal((await owned.completed).exitCode, 0, "launcher has already exited, not merely received a signal");
  assert.equal((await fetch(url)).status, 200, "detached server survives without inherited stdio or launcher ancestry");
  const result = await owned.stop({ graceMs: 100 });
  assert.equal(result.escalated, true, "the SIGTERM-ignoring orphan must be found and killed");
  await assert.rejects(fetch(url), /fetch failed/);
  assert.deepEqual(await owned.stop(), result);
});
