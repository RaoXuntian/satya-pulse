// Trusted test process only. No product import or HTTP scenario/budget override.
// Frozen injected clocks make success reproducible; these are NOT host measurements.
const path = require("node:path");
if (!process.argv[1]?.endsWith(path.join("next", "dist", "bin", "next"))) return;
if (process.env.SATYA_PULSE_MODE === "live") return;
const marker = require.resolve("server-only");
require.cache[marker] = { id: marker, filename: marker, loaded: true, exports: {} };
const { createDemoApplication } = require(path.join(process.env.SATYA_ACCEPTANCE_BUILD, "lib/runtime/application.js"));
const scenario = process.env.SATYA_PULSE_DEMO_SCENARIO || "standard";
const fault = process.env.SATYA_ACCEPTANCE_FAULT;
let running = false, reads = 0;
const clocks = {
  wallNow: () => Date.parse("2026-11-08T00:00:00Z"),
  monotonicNow: () => fault === "deadline" && running && reads++ > 0 ? 24001 : 0,
};
const application = createDemoApplication({ scenario, clocks });
function read(fn) {
  if (fault === "read-error") throw Error("synthetic_read_failure_not_for_transport");
  if (fault === "slow-read") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
  return fn();
}
const app = {
  ...application,
  listTargets: () => read(() => application.listTargets()),
  readSnapshot: (...args) => read(() => application.readSnapshot(...args)),
  runSync: (...args) => { running = true; reads = 0; return application.runSync(...args); },
};
globalThis[Symbol.for("satya-pulse.http.demo-application.v1")] = {
  entry: { scenario, promise: app.initialize().then(() => app) },
};
