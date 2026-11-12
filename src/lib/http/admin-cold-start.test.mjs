import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test, { after } from "node:test";
import { syntheticAdminCookie, syntheticAdminEnvironment } from "../../../tests/http/admin-fixture.mjs";

const build = path.join(process.cwd(), ".test-build", `admin-cold-${randomUUID()}`);
mkdirSync(build, { recursive: true });
after(() => rmSync(build, { recursive: true, force: true }));
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--target", "ES2022", "--module", "commonjs",
  "--moduleResolution", "node", "--strict", "--skipLibCheck", "--rootDir", "src", "--outDir", build,
  "src/lib/http/admin-cold-start.ts", "src/lib/http/admin-live-service.ts"], { stdio: "inherit" });
const { createColdStartHandlers } = createRequire(import.meta.url)(path.join(build, "lib/http/admin-cold-start.js"));
const { adminLiveService } = createRequire(import.meta.url)(path.join(build, "lib/http/admin-live-service.js"));
const origin = "https://synthetic.example";
const environment = { ...syntheticAdminEnvironment, SATYA_PULSE_MODE: "live", SATYA_PULSE_DEPLOYMENT: "remote", SATYA_PULSE_PUBLIC_ORIGIN: origin };
const runId = "11111111-1111-4111-8111-111111111111";
const req = (body, headers = {}, signal) => new Request(`${origin}/api/admin/cold-start`, {
  method: body === undefined ? "GET" : "POST", headers: { origin, cookie: syntheticAdminCookie(), "content-type": "application/json", ...headers },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal,
});
function fixture() {
  const calls = [];
  const scheduled = [];
  const service = {
    status: async () => { calls.push(["status"]); return { options: [], run: null }; },
    start: async days => { calls.push(["start", days]); return { runId }; },
    resume: async id => { calls.push(["resume", id]); return { runId: id }; },
    run: async (...args) => { calls.push(["run", ...args]); },
  };
  const handlers = createColdStartHandlers({ environment, service: () => service, after: task => scheduled.push(task) });
  return { calls, scheduled, service, handlers };
}
test("every admin API rejects anonymous requests before service access", async () => {
  const f = fixture();
  for (const action of ["status", "start", "resume"]) {
    const response = await f.handlers[action](req(action === "status" ? undefined : {}, { cookie: "" }));
    assert.equal(response.status, 401);
  }
  assert.deepEqual(f.calls, []);
});
test("status only reads; malformed windows, unconfirmed starts and cross-origin mutations never admit", async () => {
  const f = fixture();
  assert.equal((await f.handlers.status(req())).status, 200);
  for (const body of [{ days: 1, confirmed: true }, { days: "3", confirmed: true }, { days: 3 }, { days: 3, confirmed: false }, { days: 3, confirmed: true, maxReads: 9999 }]) {
    assert.equal((await f.handlers.start(req(body))).status, 400);
  }
  assert.equal((await f.handlers.start(req({ days: 3, confirmed: true }, { origin: "https://elsewhere.example" }))).status, 403);
  assert.equal((await f.handlers.resume(req({ runId: "not-an-id" }))).status, 400);
  assert.deepEqual(f.calls, [["status"]]);
  assert.equal(f.scheduled.length, 0);
});
test("confirmed start/resume durably admit before 202 and chain survives request cancellation", async () => {
  const f = fixture();
  const controller = new AbortController();
  const response = await f.handlers.start(req({ days: 5, confirmed: true }, {}, controller.signal));
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { runId });
  assert.deepEqual(f.calls, [["start", 5]]);
  controller.abort();
  await f.scheduled[0]();
  assert.deepEqual(f.calls.at(-1), ["run", runId]);
  assert.equal((await f.handlers.resume(req({ runId }))).status, 202);
  assert.deepEqual(f.calls.at(-1), ["resume", runId]);
  await f.scheduled[1]();
  assert.deepEqual(f.calls.at(-1), ["run", runId]);
});
test("concurrency, budgets and server failures are sanitized without scheduling work", async () => {
  for (const [code, status, expected] of [["active_lease", 409, "active_lease"], ["read_budget_exhausted", 429, "read_budget_exhausted"],
    ["rate_limited", 429, "rate_limited"], ["SYNTHETIC_PRIVATE_DETAIL", 503, "live_unavailable"]]) {
    const f = fixture();
    f.service.start = async () => { throw new Error(code); };
    const response = await f.handlers.start(req({ days: 7, confirmed: true }));
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: { code: expected } });
    assert.equal(f.scheduled.length, 0);
  }
});

test("Live HTTP bridge delegates to the authoritative application cold-start service", async () => {
  const f = fixture();
  const bridge = adminLiveService(environment, received => {
    assert.equal(received, environment);
    return { app: { coldStart: f.service } };
  });
  assert.equal(bridge, f.service);
  assert.deepEqual(await bridge.start(3), { runId });
  await bridge.run(runId);
  assert.deepEqual(f.calls, [["start", 3], ["run", runId]]);
});
