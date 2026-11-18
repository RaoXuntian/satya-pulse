import { expect, test } from "@playwright/test";
import { syntheticAdminCookie, syntheticAdminPassword } from "../http/admin-fixture.mjs";

test("admin login is password-only, protected server page redirects and logout clears access", async ({ page, context }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/login$/);
  await expect(page.getByRole("heading", { name: "管理员登录", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: /username|用户名/i })).toHaveCount(0);
  await page.getByLabel("管理员密码", { exact: true }).fill("synthetic wrong password");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("密码错误");
  await page.getByLabel("管理员密码", { exact: true }).fill(syntheticAdminPassword);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { name: "管理员控制台" })).toBeVisible();
  const cookie = (await context.cookies()).find(value => value.name === "satya-admin-session");
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
  await page.getByRole("button", { name: "退出管理员登录" }).click();
  await expect(page).toHaveURL(/\/admin\/login$/);
  expect((await context.cookies()).some(value => value.name === "satya-admin-session")).toBe(false);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/login$/);
});

test("cold-start confirms estimates without a monetary cap, preserves unsettled visibility and resumes only on click", async ({ page }) => {
  const origin = "http://127.0.0.1:3177";
  const [name, value] = syntheticAdminCookie().split("=");
  await page.context().addCookies([{ name, value, url: origin }]);
  const id = "11111111-1111-4111-8111-111111111111";
  let run: object | null = null;
  const mutations: unknown[] = [];
  let reads = 0;
  await page.route("**/api/admin/cold-start**", async route => {
    if (route.request().method() === "GET") {
      reads++;
      return route.fulfill({ json: { options: [3, 5, 7].map(days => ({ days, maxPagesPerStream: 20,
        windowStart: `2026-11-${String(12 - days).padStart(2, "0")}T00:00:00.000Z`, windowEnd: "2026-11-12T00:00:00.000Z" })), run } });
    }
    mutations.push(route.request().postDataJSON());
    run = { id, days: 5, status: "paused", from: "2026-11-07T00:00:00.000Z", to: "2026-11-12T00:00:00.000Z",
      finishedSlices: 1, totalSlices: 5, reads: 100, spendUsd: 1, reservedUsd: 0.1, stopReason: "rate_limited", resumable: true,
      storedPosts: 90, ledger: [{ day: "2026-11-12", posts: 100, authors: 50, chargedUsd: 1, reservedUsd: 0.1 }],
      slices: [{ index: 0, key: "authored_timeline", from: "2026-11-07", to: "2026-11-08", status: "outside_7d_window", reads: 100, resultCount: 100, storedCount: 90, pages: 2,
        partialErrors: [{ httpStatus: 200, errorTitle: "Partial provider warning" }], authorErrors: [] },
        { index: 1, key: "author_lookup", from: "2026-11-07", to: "2026-11-12", status: "exhausted", reads: 5, resultCount: 5, storedCount: 5, pages: 1,
          partialErrors: [], authorErrors: [{ externalId: "760", problem: { httpStatus: 200, errorTitle: "Profile unresolved" } }] }] };
    return route.fulfill({ status: 202, json: { runId: id } });
  });
  await page.goto(`${origin}/admin`);
  await page.getByRole("combobox", { name: "历史范围" }).selectOption("5");
  await expect(page.getByRole("option", { name: "最近 7 天（接口上限）" })).toHaveCount(1);
  await page.getByRole("button", { name: "冷启动采集", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("5 天");
  await expect(dialog).toContainText("20 页");
  await expect(dialog).toContainText("估算不是 X 实际账单或账户余额");
  await expect(page.getByRole("main")).not.toContainText(/费用硬上限|最高成本|剩余.*USD|达到预算上限/);
  await expect(dialog).toContainText("2026-11-07T00:00:00.000Z → 2026-11-12T00:00:00.000Z");
  await expect(dialog).toContainText("搜索接口最多支持最近 7 天");
  expect(mutations).toEqual([]);
  await dialog.getByRole("button", { name: "取消" }).click();
  expect(mutations).toEqual([]);
  await page.getByRole("button", { name: "冷启动采集", exact: true }).click();
  await page.getByRole("button", { name: "确认并开始" }).click();
  await expect(page.getByRole("region", { name: "冷启动进度" })).toContainText("rate_limited");
  expect(mutations).toEqual([{ days: 5, confirmed: true }]);
  await expect(page.getByRole("progressbar", { name: "已结束数据流" })).toHaveAttribute("value", "1");
  await expect(page.getByText("已保存去重帖子：90")).toBeVisible();
  await expect(page.getByRole("table", { name: "共享每日费用估算台账（UTC）" })).toContainText("2026-11-12");
  await expect(page.getByRole("region", { name: "冷启动进度" })).toContainText("未结算预留（费用不确定）$0.10 USD");
  const slices = page.getByRole("table", { name: "冷启动分片详情" });
  await expect(slices.getByRole("columnheader", { name: "页数", exact: true })).toBeVisible();
  await expect(slices.getByRole("columnheader", { name: "已保存条数", exact: true })).toBeVisible();
  await expect(slices).toContainText("Partial provider warning");
  await expect(slices).toContainText("760: Profile unresolved");
  await expect(slices).toContainText("已超出 7 天窗口，无法补齐");
  await expect(slices).toContainText("作者资料补全（author_lookup）");
  await expect(slices.getByRole("row").nth(1).getByRole("cell").nth(3)).toHaveText("2");
  await expect(slices.getByRole("row").nth(1).getByRole("cell").nth(4)).toHaveText("100");
  await expect(slices.getByRole("row").nth(1).getByRole("cell").nth(5)).toHaveText("90");
  run = Object.assign({}, run, { stopReason: "stopped_http_authorization" });
  await page.getByRole("button", { name: "刷新进度" }).click();
  await expect(page.getByRole("region", { name: "冷启动进度" })).toContainText("旧版请求次数或当前接口授权未通过，继续前请核对授权");
  expect(mutations.length).toBe(1);
  run = Object.assign({}, run, { stopReason: "stopped_budget_cap" });
  await page.getByRole("button", { name: "刷新进度" }).click();
  await expect(page.getByRole("region", { name: "冷启动进度" })).toContainText("旧版任务暂停，可手动继续");
  expect(mutations.length).toBe(1);
  await page.getByRole("button", { name: "继续采集", exact: true }).click();
  await expect.poll(() => mutations.length).toBe(2);
  expect(mutations[1]).toEqual({ runId: id });
  await page.reload();
  await expect(page.getByRole("region", { name: "冷启动进度" })).toContainText(id);
  await expect.poll(() => reads).toBeGreaterThan(3);
  expect(mutations.length).toBe(2);
  run = Object.assign({}, run, { status: "incomplete", stopReason: "incomplete_coverage", resumable: false });
  await page.getByRole("button", { name: "刷新进度" }).click();
  await expect(page.getByRole("region", { name: "冷启动进度" })).toContainText("已结束（覆盖不完整）");
  await expect(page.getByRole("region", { name: "冷启动进度" })).toContainText("存在截断或窗口缺口");
  run = Object.assign({}, run, { status: "running", resumable: false });
  await page.getByRole("button", { name: "刷新进度" }).click();
  await expect(page.getByRole("button", { name: "继续采集", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "冷启动采集", exact: true })).toBeDisabled();
});

test("public local pages never expose mutation controls, even when an admin is signed in", async ({ page }) => {
  const [name, value] = syntheticAdminCookie().split("=");
  await page.context().addCookies([{ name, value, url: "http://127.0.0.1:3176" }]);
  for (const path of ["/", "/feed", "/posts/100", "/targets"]) {
    await page.goto(path);
    await expect(page.getByRole("link", { name: "管理员登录", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Sync now|Sync status|Refresh last|冷启动/ })).toHaveCount(0);
  }
});

test("X credit exhaustion is explicit and retains recovery without clearing cached reads", async ({ page }) => {
  const [name, value] = syntheticAdminCookie().split("=");
  await page.context().addCookies([{ name, value, url: "http://127.0.0.1:3176" }]);
  await page.route("**/api/sync", route => route.fulfill({ status: 429, json: {
    mode: "demo", usedSampleData: true, jobId: "synthetic-exhausted-job", error: { code: "x_credits_exhausted" },
  } }));
  await page.goto("/admin");
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.getByRole("region", { name: "Sync status", exact: true }).getByRole("alert")).toContainText("X credits are exhausted");
  await expect(page.getByLabel("Persisted job ID")).toHaveValue("synthetic-exhausted-job");
  await page.getByRole("button", { name: "切换到中文" }).click();
  await expect(page.getByRole("region", { name: "同步状态", exact: true }).getByRole("alert")).toContainText("X 额度已用尽");
  await page.getByRole("link", { name: "动态", exact: true }).click();
  await expect(page.getByRole("article").first()).toBeVisible();
});

test("cold-start contention never supplies a fake incremental job ID for recovery", async ({ page }) => {
  const [name, value] = syntheticAdminCookie().split("=");
  await page.context().addCookies([{ name, value, url: "http://127.0.0.1:3176" }]);
  const jobReads: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname.startsWith("/api/sync/")) jobReads.push(request.url());
  });
  await page.route("**/api/sync", route => route.fulfill({ status: 409, json: {
    mode: "demo", usedSampleData: true, error: { code: "active_lease" },
  } }));
  await page.goto("/admin");
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.getByRole("region", { name: "Sync status", exact: true }).getByRole("alert")).toContainText("Check admin progress");
  await expect(page.getByLabel("Persisted job ID")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Check job status", exact: true })).toBeDisabled();
  expect(jobReads).toEqual([]);
});
