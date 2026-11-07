// Trusted test process preload only. Product routes never import this or inspect its environment.
const path = require("node:path");
const load = (name) => require(path.join(process.env.SATYA_HTTP_TEST_BUILD, "lib", `${name}.js`));
const marker = require.resolve("server-only");
require.cache[marker] = { id: marker, filename: marker, loaded: true, exports: {} };
const { createDemoStore } = load("store/index");
const { DemoLeaseStore } = load("sync/lease");
const { DemoSyncRunner, demoCoverage } = load("sync/job");
const { createDemoSyncConfig } = load("sync/demo-config");
const { createSyntheticFixture, DEMO_TARGET_ID } = load("runtime/fixtures");
const store = createDemoStore();
const config = createDemoSyncConfig();
const lease = new DemoLeaseStore(store, { transactionTimeoutMs: 2000 });
const failed = process.env.SATYA_HTTP_TEST_FAILURE === "1";
const runner = new DemoSyncRunner({
  store, lease, config,
  adapter: {
    async resolveTarget(handle, context) {
      process.stdout.write("HTTP_TEST_ADAPTER_ENTERED\n");
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 750);
        context.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
      });
      return context.signal.aborted
        ? { ok: false, error: { code: "request_cancelled", httpStatus: null, retryAfter: null } }
        : failed ? { ok: false, error: { code: "permission_denied", httpStatus: 403, retryAfter: null } }
          : { ok: true, value: { handle, externalId: "1" } };
    },
    async fetchPage(input) {
      return { ok: true, value: { posts: [], nextToken: null, candidateBoundary: input.lowerBound } };
    },
    async lookupPosts() { throw Error("Unexpected test lookup"); },
  },
});
const initializing = store.transaction((tx) => {
  tx.addTarget({ id: DEMO_TARGET_ID, externalId: null, handle: "satyanadella" });
  const root = createSyntheticFixture().seededPosts.find((post) => post.externalId === "100");
  tx.upsertPost(root);
  tx.upsertTargetLink({ targetId: DEMO_TARGET_ID, postExternalId: "100", relations: ["authored"], discoveredVia: "timeline" });
});
const app = {
  mode: "demo", scenario: "standard",
  initialize: () => initializing,
  listTargets: () => store.snapshot().targets.map((target) => ({ ...target, enabled: true, displayName: "SYNTHETIC HTTP TEST" })),
  readJob: (id) => store.snapshot().metadata.jobs.find(([key]) => key === id)?.[1] ?? null,
  readSnapshot: () => {
    const snapshot = store.snapshot();
    const job = snapshot.metadata.jobs.at(-1)?.[1];
    return {
      mode: "demo", target: snapshot.targets[0], store: snapshot, analyzerVersion: config.analyzerVersion,
      analyses: snapshot.analyses, postIds: new Map(snapshot.storedPosts.map((row) => [row.value.externalId, row.id])),
      coverage: job?.coverage ?? demoCoverage(snapshot, DEMO_TARGET_ID, config, new Date().toISOString(), job),
    };
  },
  runSync: (id, input) => runner.run(id, input),
};
globalThis[Symbol.for("satya-pulse.http.demo-application.v1")] = {
  entry: { scenario: "standard", promise: initializing.then(() => app) },
};
