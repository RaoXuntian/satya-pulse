import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test, { after } from "node:test";

const root = process.cwd();
const output = path.join(root, ".test-build", `messages-${randomUUID()}`);
mkdirSync(output, { recursive: true });
after(() => rmSync(output, { recursive: true, force: true }));
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--target", "ES2022", "--module", "commonjs",
  "--moduleResolution", "node", "--strict", "--skipLibCheck", "--rootDir", "src", "--outDir", output,
  "src/components/dashboard/messages.ts"], { stdio: "inherit" });
const { refreshActionLabel, refreshWindowCopy, translate } = createRequire(import.meta.url)(
  path.join(output, "components/dashboard/messages.js"));

const windowCopy = "Browsing always reads the database. Administrator sync updates the recent 24-hour window; historical posts remain cached.";

test("the dashboard refresh is always the last 24 hours", () => {
  assert.equal(refreshActionLabel("demo"), "Sync now");
  assert.equal(refreshActionLabel("live"), "Refresh last 24 hours");
  assert.equal(refreshWindowCopy(), windowCopy);
  assert.equal(translate("zh", refreshActionLabel("live")), "刷新最近 24 小时");
  assert.equal(translate("zh", refreshWindowCopy()), "浏览始终读取数据库。管理员同步最近 24 小时窗口，历史帖子保留在缓存中。");
  assert.equal(translate("en", "Refresh last 168 hours"), "Refresh last 168 hours");
  assert.equal(translate("zh", "Refresh last 168 hours"), "Refresh last 168 hours");
});
