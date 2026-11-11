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

test("the refresh label says 24 hours only for the default lookback", () => {
  assert.deepEqual(refreshActionLabel("demo", 168), { message: "Sync now" });
  assert.equal(refreshActionLabel("live", 24).message, "Refresh last 24 hours");
  assert.equal(translate("zh", refreshActionLabel("live", 24).message), "刷新最近 24 小时");
  const week = refreshActionLabel("live", 168);
  assert.equal(translate("en", week.message, week.values), "Refresh last 168 hours");
  assert.equal(translate("zh", week.message, week.values), "刷新最近 168 小时");
  const copy = refreshWindowCopy(168);
  assert.equal(translate("en", copy.message, copy.values),
    "Browsing always reads the database. Signed-in refresh updates the recent 168-hour window; historical posts remain cached.");
  assert.equal(translate("zh", refreshWindowCopy(24).message),
    "浏览始终读取数据库。登录后刷新最近 24 小时窗口，历史帖子保留在缓存中。");
});
