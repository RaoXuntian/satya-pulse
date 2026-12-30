import { defineConfig } from "@playwright/test";

// Set a local URL to test the exact static export being reviewed.
const preview = process.env.PLAYWRIGHT_BASE_URL;
const baseURL = preview || "http://127.0.0.1:3188";

export default defineConfig({
  testDir: "./tests/ui",
  timeout: 30_000,
  fullyParallel: true,
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    trace: "on-first-retry",
  },
  webServer: preview ? undefined : {
    command: "npm run dev -- --hostname 127.0.0.1 --port 3188",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
