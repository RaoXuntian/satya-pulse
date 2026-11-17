import net from "node:net";
import { expect, test } from "@playwright/test";
import { spawnOwned } from "../acceptance/processes.mjs";
import { syntheticAdminEnvironment, syntheticAdminCookie } from "../http/admin-fixture.mjs";

async function startRemote(mode: "demo" | "live") {
  const socket = net.createServer();
  await new Promise<void>(resolve => socket.listen(0, "127.0.0.1", resolve));
  const address = socket.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  const origin = `http://127.0.0.1:${address.port}`;
  const env: NodeJS.ProcessEnv = {
    ...process.env, ...syntheticAdminEnvironment, PORT: String(address.port), SATYA_PULSE_MODE: mode,
    SATYA_PULSE_PUBLIC_ORIGIN: "https://synthetic.example",
  };
  for (const key of ["SATYA_PULSE_LOCAL_ISOLATION", "SATYA_PULSE_LIVE_SETTINGS", "SATYA_PULSE_LIVE_SETTINGS_FILE",
    "SATYA_PULSE_X_SEND_ENABLED", "SATYA_PULSE_DEMO_SCENARIO", "DATABASE_URL", "X_BEARER_TOKEN", "NODE_OPTIONS"]) delete env[key];
  const owned = spawnOwned(process.execPath, ["scripts/remote-server.mjs"], { env, stdio: ["ignore", "pipe", "pipe"] });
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
  test(`remote ${mode} public pages stay read-only even with an administrator session`, async ({ page, request }) => {
    const server = await startRemote(mode);
    try {
      expect((await request.get(`${server.origin}/api/health`)).status()).toBe(200);
      const denied = await request.post(`${server.origin}/api/sync`, { data: { mode, targetId: "11111111-1111-4111-8111-111111111111" } });
      expect(denied.status()).toBe(401);
      for (const authenticated of [false, true]) {
        if (authenticated) {
          const [name, value] = syntheticAdminCookie().split("=");
          await page.context().addCookies([{ name, value, url: server.origin }]);
        }
        for (const path of ["/", "/feed", "/posts/100", "/targets"]) {
          await page.goto(`${server.origin}${path}`);
          await expect(page.getByRole("link", { name: "管理员登录", exact: true })).toHaveAttribute("href", "/admin/login");
          await expect(page.getByRole("button", { name: /Sync now|Refresh last|冷启动/ })).toHaveCount(0);
          await expect(page.getByRole("link", { name: /Sign in with X|登录 X/ })).toHaveCount(0);
          expect(await page.content()).not.toContain(syntheticAdminEnvironment.SATYA_PULSE_AUTH_SECRET);
          expect(await page.content()).not.toContain(syntheticAdminEnvironment.SATYA_PULSE_ADMIN_PASSWORD_HASH);
        }
      }
      for (const route of ["/api/admin/cold-start", "/api/admin/cold-start/resume"]) {
        expect((await request.post(`${server.origin}${route}`, { data: {} })).status()).toBe(401);
      }
      expect((await request.get(`${server.origin}/api/admin/cold-start`)).status()).toBe(401);
      expect((await request.get(`${server.origin}/api/auth/x/start`)).status()).toBe(404);
      expect((await request.get(`${server.origin}/api/auth/x/callback`)).status()).toBe(404);
    } finally { await server.stop(); }
  });
}
