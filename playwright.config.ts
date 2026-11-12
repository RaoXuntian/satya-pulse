import { defineConfig, devices } from "@playwright/test";
import { syntheticAdminEnvironment } from "./tests/http/admin-fixture.mjs";

export default defineConfig({
  testDir: "./tests/ui",
  outputDir: "./.test-build/playwright-results",
  fullyParallel: true,
  // Keep browser/fixture compilation serial to avoid unnecessary host contention.
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:3176",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: [
    { command: "npm start -- --hostname 127.0.0.1 --port 3176", url: "http://127.0.0.1:3176/api/status", env: { SATYA_PULSE_MODE: "demo", ...syntheticAdminEnvironment }, reuseExistingServer: false },
    { command: "npm start -- --hostname 127.0.0.1 --port 3177", url: "http://127.0.0.1:3177", env: { SATYA_PULSE_MODE: "live", ...syntheticAdminEnvironment }, reuseExistingServer: false },
  ],
});
