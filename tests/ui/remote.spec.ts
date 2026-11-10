import net from "node:net";
import { expect, test } from "@playwright/test";
import { spawnOwned } from "../acceptance/processes.mjs";

for (const mode of ["demo", "live"] as const) {
  test(`remote ${mode} serves anonymous read-only UI without granting sync or exposing secrets`, async ({ page, request }) => {
    const socket = net.createServer();
    await new Promise<void>(resolve => socket.listen(0, "127.0.0.1", resolve));
    const address = socket.address();
    if (!address || typeof address === "string") throw new Error("Missing test port");
    const port = address.port;
    await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
    const origin = `http://127.0.0.1:${port}`;
    const env: NodeJS.ProcessEnv = {
      ...process.env, PORT: String(port), SATYA_PULSE_MODE: mode,
      SATYA_PULSE_PUBLIC_ORIGIN: "https://synthetic.example",
      SATYA_PULSE_ADMIN_TOKEN: "synthetic-remote-admin-secret-0123456789",
    };
    for (const key of ["SATYA_PULSE_LOCAL_ISOLATION", "SATYA_PULSE_LIVE_SETTINGS", "SATYA_PULSE_X_SEND_ENABLED",
      "SATYA_PULSE_DEMO_SCENARIO", "DATABASE_URL", "X_BEARER_TOKEN", "NODE_OPTIONS"]) delete env[key];
    const owned = spawnOwned(process.execPath, ["scripts/remote-server.mjs"],
      { env, stdio: ["ignore", "pipe", "pipe"] });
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
      expect((await request.get(`${origin}/api/health`)).status()).toBe(200);
      await page.goto(origin);
      if (mode === "demo") {
        await expect(page.getByRole("heading", { name: "Confirmed feedback", exact: true })).toBeVisible();
        await expect(page.getByText("Public read-only view", { exact: true })).toBeVisible();
      } else {
        await expect(page.getByRole("heading", { name: "Live data unavailable" })).toBeVisible();
        await expect(page.getByText("[SYNTHETIC]", { exact: false })).toHaveCount(0);
      }
      await expect(page.getByRole("button", { name: "Sync now", exact: true })).toHaveCount(0);
      const denied = await request.post(`${origin}/api/sync`, { data: { mode, targetId: "11111111-1111-4111-8111-111111111111" } });
      expect(denied.status()).toBe(403);
      const html = await page.content();
      expect(html).not.toContain(env.SATYA_PULSE_ADMIN_TOKEN);
      await page.getByRole("button", { name: "切换到中文" }).click();
      await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
      if (mode === "demo") await expect(page.getByText("公开只读视图", { exact: true })).toBeVisible();
      else await expect(page.getByRole("heading", { name: "实时数据不可用" })).toBeVisible();
    } finally { await owned.stop(); }
  });
}
