import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";
import type { ModeReadSuccessDto, SyncJobData } from "../../../src/lib/contracts";
import { spawnOwned, type OwnedProcess } from "../processes.mjs";
import { syntheticAdminCookie, syntheticAdminEnvironment } from "../../http/admin-fixture.mjs";

export const targetId = "11111111-1111-4111-8111-111111111111";
export const scope = `mode=demo&targetId=${targetId}`;
type Server = { origin: string; sync: () => ReturnType<APIRequestContext["post"]> };
type Start = (scenario?: string, fault?: string, mode?: "demo" | "live") => Promise<Server>;
export const test = base.extend<{ start: Start }, { compiled: string }>({
  compiled: [async ({}, use) => {
    const build = path.resolve(".test-build", `browser-runtime-${randomUUID()}`);
    mkdirSync(build, { recursive: true });
    try {
      execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--target", "ES2022",
        "--module", "commonjs", "--moduleResolution", "node", "--strict", "--skipLibCheck",
        "--rootDir", "src", "--outDir", build, "src/lib/runtime/application.ts"], { stdio: "inherit" });
      await use(build);
    } finally { rmSync(build, { recursive: true, force: true }); }
  }, { scope: "worker" }],
  start: async ({ compiled, request }, use) => {
    const children: OwnedProcess[] = [];
    try {
      await use(async (scenario = "standard", fault = "", mode = "demo") => {
        const socket = net.createServer();
        await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
        const port = (socket.address() as net.AddressInfo).port;
        await new Promise<void>((resolve, reject) => socket.close((error) => error ? reject(error) : resolve()));
        const origin = `http://127.0.0.1:${port}`;
        const env: NodeJS.ProcessEnv = { ...process.env, ...syntheticAdminEnvironment, SATYA_PULSE_MODE: mode, SATYA_PULSE_DEMO_SCENARIO: scenario,
          SATYA_ACCEPTANCE_BUILD: compiled, SATYA_ACCEPTANCE_FAULT: fault,
          NODE_OPTIONS: `--require=${path.resolve("tests/acceptance/runtime-preload.cjs")}`,
        };
        delete env.SATYA_PULSE_LOCAL_ISOLATION;
        delete env.DATABASE_URL;
        delete env.X_BEARER_TOKEN;
        const owned = spawnOwned(process.execPath, ["scripts/local-server.mjs", "start", "--port", `${port}`],
          { env, stdio: ["ignore", "pipe", "pipe"] });
        children.push(owned);
        const child = owned.child;
        let output = "";
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => reject(Error(`Next startup timeout: ${output}`)), 30000);
          const ready = (chunk: Buffer) => {
            output += chunk;
            if (output.includes("Ready in")) { clearTimeout(timeout); resolve(); }
          };
          child.stdout!.on("data", ready); child.stderr!.on("data", ready);
          child.once("error", (e) => { clearTimeout(timeout); reject(e); });
          void owned.completed.then(({ exitCode, error }) => {
            clearTimeout(timeout); reject(error ?? Error(`Next exit ${exitCode}: ${output}`));
          });
        });
        expect([200, 503]).toContain((await request.get(`${origin}/api/status`)).status());
        return { origin, sync: () => request.post(`${origin}/api/sync`, {
          headers: { origin, cookie: syntheticAdminCookie() }, data: { mode: "demo", targetId },
        }) };
      });
    } finally {
      for (const child of children) await child.stop();
    }
  },
});
export { expect };
export async function openAdmin(page: Page, origin: string) {
  const [name, value] = syntheticAdminCookie().split("=");
  await page.context().addCookies([{ name, value, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.goto(`${origin}/admin`);
  await expect(page.getByRole("heading", { name: "管理员控制台" })).toBeVisible();
}
export async function read(request: APIRequestContext, origin: string, url: string, status = 200) {
  const response = await request.get(`${origin}${url}`);
  expect(response.status()).toBe(status);
  const value = await response.json();
  expect(value.mode).toBe("demo"); expect(value.usedSampleData).toBe(true);
  return value;
}
export async function sync(server: Server, status = "succeeded", httpStatus = 200) {
  const response = await server.sync();
  expect(response.status()).toBe(httpStatus);
  const result = await response.json() as ModeReadSuccessDto<SyncJobData>;
  expect(result.mode).toBe("demo"); expect(result.usedSampleData).toBe(true);
  expect(result.data.status).toBe(status);
  return result;
}
export async function banner(page: Page, live = false) {
  await expect(page.getByText(live ? "Live unavailable" : "Sample Data", { exact: true }).first()).toBeVisible();
}
export async function openCoverage(page: Page) {
  const details = page.locator("details").filter({ has: page.locator("summary", { hasText: "Collection & coverage" }) });
  if (await details.getAttribute("open") === null) await details.locator("summary").click();
  await expect(page.getByText("Even a succeeded job is not full coverage.", { exact: false })).toBeVisible();
}
