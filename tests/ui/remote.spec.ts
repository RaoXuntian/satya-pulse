import net from "node:net";
import { expect, test } from "@playwright/test";
import { spawnOwned } from "../acceptance/processes.mjs";
import { createDemoSyncConfig } from "../../src/lib/sync/demo-config";
import { targets, overview, sync } from "./fixtures";

async function startRemote(mode: "demo" | "live", overrides: Partial<NodeJS.ProcessEnv> = {}) {
  const socket = net.createServer();
  await new Promise<void>(resolve => socket.listen(0, "127.0.0.1", resolve));
  const address = socket.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  const origin = `http://127.0.0.1:${address.port}`;
  const env: NodeJS.ProcessEnv = {
    ...process.env, PORT: String(address.port), SATYA_PULSE_MODE: mode,
    SATYA_PULSE_PUBLIC_ORIGIN: "https://synthetic.example",
    SATYA_PULSE_ADMIN_TOKEN: "synthetic-remote-admin-secret-0123456789",
  };
  for (const key of ["SATYA_PULSE_LOCAL_ISOLATION", "SATYA_PULSE_LIVE_SETTINGS", "SATYA_PULSE_X_SEND_ENABLED",
    "SATYA_PULSE_DEMO_SCENARIO", "DATABASE_URL", "X_BEARER_TOKEN", "NODE_OPTIONS",
    "X_OAUTH_CLIENT_ID", "X_OAUTH_CLIENT_SECRET", "SATYA_PULSE_AUTH_SECRET"]) delete env[key];
  const owned = spawnOwned(process.execPath, ["scripts/remote-server.mjs"],
    { env: { ...env, ...overrides }, stdio: ["ignore", "pipe", "pipe"] });
  try {
    await new Promise<void>((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error("Remote test startup timed out")), 30000);
      const receive = (chunk: Buffer) => {
        output += chunk;
        if (output.includes("Ready in")) { clearTimeout(timer); resolve(); }
      };
      owned.child.stdout!.on("data", receive); owned.child.stderr!.on("data", receive);
      void owned.completed.then(() => { clearTimeout(timer); reject(new Error("Remote test server exited")); });
    });
    return { origin, env, stop: () => owned.stop() };
  } catch (error) { await owned.stop(); throw error; }
}

for (const mode of ["demo", "live"] as const) {
  test(`remote ${mode} serves anonymous read-only UI without granting sync or exposing secrets`, async ({ page, request }) => {
    const server = await startRemote(mode);
    try {
      expect((await request.get(`${server.origin}/api/health`)).status()).toBe(200);
      await page.goto(server.origin);
      if (mode === "demo") {
        await expect(page.getByRole("heading", { name: "Confirmed feedback", exact: true })).toBeVisible();
        await expect(page.getByText("Public read-only view", { exact: true })).toBeVisible();
      } else {
        await expect(page.getByRole("heading", { name: "Live data unavailable" })).toBeVisible();
        await expect(page.getByText("[SYNTHETIC]", { exact: false })).toHaveCount(0);
      }
      await expect(page.getByRole("button", { name: "Sync now", exact: true })).toHaveCount(0);
      const denied = await request.post(`${server.origin}/api/sync`, { data: { mode, targetId: "11111111-1111-4111-8111-111111111111" } });
      expect(denied.status()).toBe(403);
      expect(await page.content()).not.toContain(server.env.SATYA_PULSE_ADMIN_TOKEN);
      await page.getByRole("button", { name: "切换到中文" }).click();
      await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
      if (mode === "demo") await expect(page.getByText("公开只读视图", { exact: true })).toBeVisible();
      else await expect(page.getByRole("heading", { name: "实时数据不可用" })).toBeVisible();
    } finally { await server.stop(); }
  });
}

test("remote Live requires X sign-in before exposing recent refresh and keeps cached reads anonymous", async ({ page }) => {
  const scope = {
    designRevision: "synthetic-ui", environmentId: "synthetic-ui", targetId: targets.data.targets[0].id,
    databaseIdentity: "synthetic-no-database", accountId: "synthetic-app", applicationVersion: "synthetic-ui",
    acceptedRunId: null, dataSnapshotId: null,
  };
  const settings = {
    scope, operator: "synthetic-ui", config: { ...createDemoSyncConfig(), mode: "live" },
    credits: { id: "synthetic-ui-grant", totalUnits: 1600, dailyUnits: 200 },
    http: { taskId: "synthetic-ui", operator: "synthetic-ui", kind: "sync", endpoints: ["/2/users/:id/tweets"],
      fields: ["id"], requestTypes: ["GET"], maxRequests: 10 },
    publicReadApproved: true, publicReadReference: "synthetic-ui-only",
    hostRequestLimitMs: 30000, transactionTimeoutMs: 50, retentionDays: 2,
    initialReplyFrom: new Date(Date.now() - 86400_000).toISOString(),
    evidence: ["read_approval", "database_identity", "content_policy"].map(permission => ({
      ...scope, permission, approved: true, revoked: false, approver: "synthetic-ui-only",
      approvedAt: new Date(Date.now() - 60000).toISOString(), expiresAt: null,
      reviewCondition: "synthetic UI only", references: ["synthetic-ui-only"],
    })),
  };
  let signedIn = false;
  let syncRequests = 0;
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/session") return route.fulfill({ json: { enabled: true, signedIn } });
    if (url.pathname === "/api/auth/logout") { signedIn = false; return route.fulfill({ status: 204 }); }
    if (url.pathname === "/api/sync") { syncRequests++; return route.fulfill({ json: { ...sync, mode: "live", usedSampleData: false } }); }
    const payload = url.pathname === "/api/targets" ? targets : overview;
    return route.fulfill({ json: { ...payload, mode: "live", usedSampleData: false } });
  });
  const server = await startRemote("live", {
    DATABASE_URL: "synthetic-unused-database", SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(settings),
  });
  try {
    await page.goto(`${server.origin}/`);
    await expect(page.getByRole("heading", { name: "Confirmed feedback", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in with X to refresh" })).toHaveAttribute("href", "/api/auth/x/start");
    await expect(page.getByRole("button", { name: "Refresh last 24 hours" })).toHaveCount(0);
    expect(syncRequests).toBe(0);
    signedIn = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByRole("button", { name: "Refresh last 24 hours", exact: true }).click();
    await expect(page.getByText("Job partial", { exact: true })).toBeVisible();
    expect(syncRequests).toBe(1);
    await page.getByRole("button", { name: "切换到中文" }).click();
    await expect(page.getByRole("button", { name: "刷新最近 24 小时", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "退出 X 登录" }).click();
    await expect(page.getByRole("link", { name: "登录 X 后刷新" })).toBeVisible();
    await expect(page.getByRole("button", { name: "刷新最近 24 小时", exact: true })).toHaveCount(0);
    expect(syncRequests).toBe(1);
  } finally { await server.stop(); }
});

test("remote Live refresh stays the last 24 hours when collection lookback is longer", async ({ page }) => {
  const scope = {
    designRevision: "synthetic-ui", environmentId: "synthetic-ui", targetId: targets.data.targets[0].id,
    databaseIdentity: "synthetic-no-database", accountId: "synthetic-app", applicationVersion: "synthetic-ui",
    acceptedRunId: null, dataSnapshotId: null,
  };
  const settings = {
    scope, operator: "synthetic-ui", config: { ...createDemoSyncConfig(), mode: "live" },
    credits: { id: "synthetic-ui-grant", totalUnits: 1600, dailyUnits: 200 },
    http: { taskId: "synthetic-ui", operator: "synthetic-ui", kind: "sync", endpoints: ["/2/users/:id/tweets"],
      fields: ["id"], requestTypes: ["GET"], maxRequests: 10 },
    publicReadApproved: true, publicReadReference: "synthetic-ui-only",
    hostRequestLimitMs: 30000, transactionTimeoutMs: 50, retentionDays: 2,
    initialReplyFrom: new Date(Date.now() - 8 * 86400_000).toISOString(),
    collectionLookbackHours: 168,
    evidence: ["read_approval", "database_identity", "content_policy"].map(permission => ({
      ...scope, permission, approved: true, revoked: false, approver: "synthetic-ui-only",
      approvedAt: new Date(Date.now() - 60000).toISOString(), expiresAt: null,
      reviewCondition: "synthetic UI only", references: ["synthetic-ui-only"],
    })),
  };
  let signedIn = false;
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/session") return route.fulfill({ json: { enabled: true, signedIn } });
    const payload = url.pathname === "/api/targets" ? targets : overview;
    return route.fulfill({ json: { ...payload, mode: "live", usedSampleData: false } });
  });
  const server = await startRemote("live", {
    DATABASE_URL: "synthetic-unused-database", SATYA_PULSE_LIVE_SETTINGS: JSON.stringify(settings),
  });
  try {
    await page.goto(`${server.origin}/`);
    await expect(page.getByText("Signed-in refresh updates the recent 24-hour window", { exact: false })).toBeVisible();
    await expect(page.getByText("168-hour", { exact: false })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Refresh last 24 hours" })).toHaveCount(0);
    signedIn = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByRole("button", { name: "Refresh last 24 hours", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh last 168 hours" })).toHaveCount(0);
    await page.getByRole("button", { name: "切换到中文" }).click();
    await expect(page.getByRole("button", { name: "刷新最近 24 小时", exact: true })).toBeVisible();
    await expect(page.getByText("登录后刷新最近 24 小时窗口", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "刷新最近 168 小时" })).toHaveCount(0);
  } finally { await server.stop(); }
});
