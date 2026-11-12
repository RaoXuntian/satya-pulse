import { expect, test } from "@playwright/test";
import { syntheticAdminCookie, syntheticAdminPassword } from "../http/admin-fixture.mjs";

test("admin login is password-only, protected server page redirects and logout clears access", async ({ page, context }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/login$/);
  await expect(page.getByRole("heading", { name: "管理员登录", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: /username|用户名/i })).toHaveCount(0);
  await page.getByLabel("管理员密码", { exact: true }).fill("synthetic wrong password");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("密码错误");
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

test("cold-start requires cost/cap confirmation, polls progress and resumes the same run", async ({ page }) => {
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
      return route.fulfill({ json: { options: [3, 5, 7].map(days => ({ days, maxPagesPerStream: 20, budgetUsd: 2.5, estimatedCostUsd: 2.5 })), run } });
    }
    mutations.push(route.request().postDataJSON());
    run = { id, days: 5, status: "paused", from: "2026-11-07T00:00:00.000Z", to: "2026-11-12T00:00:00.000Z",
      completedSlices: 1, totalSlices: 5, reads: 100, spendUsd: 1, reservedUsd: 0.1, remainingUsd: 1.4, budgetUsd: 2.5, stopReason: "rate_limited", resumable: true,
      slices: [{ index: 0, key: "authored_timeline", from: "2026-11-07", to: "2026-11-08", status: "complete", reads: 100 }] };
    return route.fulfill({ status: 202, json: { runId: id } });
  });
  await page.goto(`${origin}/admin`);
  await page.getByRole("combobox", { name: "历史范围" }).selectOption("5");
  await page.getByRole("button", { name: "准备冷启动" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("5 天");
  await expect(dialog).toContainText("20 页");
  await expect(dialog).toContainText("$2.50 USD");
  expect(mutations).toEqual([]);
  await dialog.getByRole("button", { name: "取消" }).click();
  expect(mutations).toEqual([]);
  await page.getByRole("button", { name: "准备冷启动" }).click();
  await page.getByRole("button", { name: "确认并开始" }).click();
  await expect(page.getByRole("region", { name: "冷启动进度" })).toContainText("rate_limited");
  expect(mutations).toEqual([{ days: 5, confirmed: true }]);
  await expect(page.getByRole("progressbar", { name: "已完成分片" })).toHaveAttribute("value", "1");
  await page.getByRole("button", { name: "恢复冷启动" }).click();
  await expect.poll(() => mutations.length).toBe(2);
  expect(mutations[1]).toEqual({ runId: id });
  await page.reload();
  await expect(page.getByRole("region", { name: "冷启动进度" })).toContainText(id);
  await expect.poll(() => reads).toBeGreaterThan(3);
  expect(mutations.length).toBe(2);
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
