import { expect, test, type Page } from "@playwright/test";
import { chinese, languageCookie, parseLanguage, translate } from "../../src/components/dashboard/messages";
import { detail, emptyOverview, feed, observation, overview, rootId, sync, targetId, targets } from "./fixtures";

async function mockApi(page: Page) {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const payload = url.pathname === "/api/targets" ? targets
      : url.pathname === "/api/overview" ? overview
      : url.pathname === "/api/posts" ? feed
      : url.pathname.startsWith("/api/posts/") ? detail
      : url.pathname.startsWith("/api/sync") ? sync : undefined;
    if (!payload) return route.continue();
    return route.fulfill({ contentType: "application/json", body: JSON.stringify(payload) });
  });
}

test("language catalog keeps interpolation and treats unsupported preferences as English", () => {
  for (const [english, chineseMessage] of Object.entries(chinese)) {
    expect(chineseMessage.trim(), english).not.toBe("");
    const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
    expect(placeholders(chineseMessage), english).toEqual(placeholders(english));
  }
  expect(parseLanguage(undefined)).toBe("en");
  expect(parseLanguage("zh")).toBe("zh");
  expect(parseLanguage("fr")).toBe("en");
  expect(parseLanguage("__proto__")).toBe("en");
  expect(translate("zh", "{count} observed", { count: 3 })).toBe("已观察到 3 条");
  expect(translate("en", "{count} observed", { count: 3 })).toBe("3 observed");
  expect(translate("zh", "unrecognized_diagnostic_id")).toBe("unrecognized_diagnostic_id");
});

test("one-click switching preserves filters, source text, URL and recovery state without requests", async ({ page }) => {
  await mockApi(page);
  await page.goto(`/feed?targetId=${targetId}&filter=unknown_identity&cursor=synthetic-next-cursor`);
  await expect(page.getByRole("article").first()).toBeVisible();
  await page.getByLabel("Search observations").fill("unsaved query");
  await page.getByRole("button", { name: "Sync status and recovery" }).click();
  await page.getByLabel("Persisted job ID").fill("synthetic-existing-job");
  const url = page.url();
  const requests: string[] = [];
  page.on("request", request => { if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.method()); });
  await page.getByRole("button", { name: "切换到中文" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.getByRole("heading", { name: "追踪讨论信号。" })).toBeVisible();
  await expect(page.getByLabel("搜索观察数据")).toHaveValue("unsaved query");
  await expect(page.getByRole("combobox", { name: "显示", exact: true })).toHaveValue("unknown_identity");
  await expect(page.getByLabel("已保存的任务 ID")).toHaveValue("synthetic-existing-job");
  await expect(page.getByRole("heading", { name: "手动有界同步" })).toBeVisible();
  await expect(page.getByRole("article", { name: `观察数据 ${rootId}`, exact: true })).toContainText(observation().text!);
  expect(page.url()).toBe(url);
  expect(requests).toEqual([]);
  await page.getByRole("button", { name: "Switch to English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { name: "Follow the signal." })).toBeVisible();
  await expect(page.getByLabel("Persisted job ID")).toHaveValue("synthetic-existing-job");
  expect(requests).toEqual([]);
});

test("Chinese preference persists across pages and server-rendered reloads", async ({ page, context }) => {
  await mockApi(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Conversation volume" })).toBeVisible();
  await page.getByRole("button", { name: "切换到中文" }).click();
  await expect(page.getByRole("heading", { name: "讨论数量" })).toBeVisible();
  await expect(page.getByRole("img", { name: "每日确认反馈数量" })).toBeVisible();
  await page.getByText("以表格查看图表数据").click();
  await expect(page.getByRole("table", { name: "每日确认反馈（UTC）" })).toBeVisible();
  await page.getByRole("link", { name: "动态", exact: true }).click();
  await expect(page.getByRole("heading", { name: "追踪讨论信号。" })).toBeVisible();
  await page.getByRole("link", { name: `打开观察数据 ${rootId}`, exact: true }).click();
  await expect(page.getByRole("heading", { name: "已采集的焦点内关系" })).toBeVisible();
  await expect(page.getByText("缺少父帖 · 未解析")).toBeVisible();
  await expect(page.getByText("身份未解析 · 非确认反馈")).toBeVisible();
  await page.getByRole("link", { name: "监控目标", exact: true }).click();
  await expect(page.getByRole("heading", { name: "聚焦一个目标，看得更清楚。" })).toBeVisible();
  await expect(page.getByRole("button", { name: "未来目标 02（已禁用的占位目标）" })).toBeDisabled();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.getByRole("heading", { name: "聚焦一个目标，看得更清楚。" })).toBeVisible();
  const cookie = (await context.cookies()).find(item => item.name === languageCookie);
  expect(cookie).toMatchObject({ value: "zh", path: "/", sameSite: "Lax" });
  const rendered = await (await context.request.get("/targets")).text();
  expect(rendered).toContain('<html lang="zh-CN">');
  expect(rendered).toContain("聚焦一个目标，看得更清楚。");
  await page.getByRole("button", { name: "Switch to English" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { name: "One target. A clearer picture." })).toBeVisible();
});

test("translated filters and theme labels retain canonical API values and cursors", async ({ page }) => {
  await mockApi(page);
  await page.goto("/feed");
  await page.getByRole("button", { name: "切换到中文" }).click();
  await page.getByRole("combobox", { name: "显示", exact: true }).selectOption("feedback");
  await page.getByRole("combobox", { name: "关系", exact: true }).selectOption("replied_to");
  await page.getByRole("combobox", { name: "文本情绪", exact: true }).selectOption("positive");
  await page.getByRole("combobox", { name: "主题", exact: true }).selectOption("security");
  const requested = page.waitForRequest(request => request.url().includes("/api/posts?") && request.url().includes("theme=security"));
  await page.getByRole("button", { name: "应用", exact: true }).click();
  const values = Object.fromEntries(new URL((await requested).url()).searchParams);
  expect(values).toMatchObject({ mode: "demo", targetId, filter: "feedback", relation: "replied_to", sentiment: "positive", theme: "security", pageSize: "20" });
  await page.getByRole("link", { name: "下一页", exact: true }).click();
  await expect(page).toHaveURL(/cursor=synthetic-next-cursor/);
  await expect(page.getByRole("combobox", { name: "主题", exact: true })).toHaveValue("security");
});

test("language changes during pending sync do not restart it or lose its result", async ({ page }) => {
  await mockApi(page);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let posts = 0;
  await page.route("**/api/sync", async route => {
    posts++;
    await pending;
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(sync) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.getByRole("button", { name: "Syncing…" })).toBeDisabled();
  await page.getByRole("button", { name: "切换到中文" }).click();
  await expect(page.getByRole("button", { name: "正在同步…" })).toBeDisabled();
  release();
  await expect(page.getByRole("region", { name: "同步状态", exact: true })).toContainText("任务部分完成");
  await expect(page.getByLabel("已保存的任务 ID")).toHaveValue("synthetic-job-001");
  await expect(page.getByRole("button", { name: "立即同步", exact: true })).toBeEnabled();
  expect(posts).toBe(1);
});

test("Chinese translates loading, error, empty and Live-fail-closed states", async ({ page, context }) => {
  await context.addCookies([{ name: languageCookie, value: "zh", url: "http://127.0.0.1:3176" }]);
  await mockApi(page);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/overview?**", async route => {
    await pending;
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ mode: "demo", usedSampleData: true, error: { code: "database_unavailable" } }) });
  });
  await page.goto("/");
  await expect(page.getByRole("status").filter({ hasText: "正在加载最新快照" })).toBeVisible();
  release();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("数据存储不可用。这不是空结果。");
  await page.route("**/api/overview?**", route => route.fulfill({ contentType: "application/json", body: JSON.stringify(emptyOverview) }));
  await page.getByRole("button", { name: "重试读取" }).click();
  await expect(page.getByRole("heading", { name: "此时间范围内没有反馈" })).toBeVisible();
  await expect(page.getByText("没有可评分样本", { exact: true })).toBeVisible();
  await page.goto("http://127.0.0.1:3177/");
  await expect(page.getByRole("heading", { name: "实时数据不可用" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("不会以示例数据替代");
  await expect(page.getByText("示例数据", { exact: true })).toHaveCount(0);
});

test("mobile keyboard switching works with the actual Demo and makes no sync request", async ({ page, context }) => {
  await context.addCookies([{ name: languageCookie, value: "unsupported", url: "http://127.0.0.1:3176" }]);
  await page.setViewportSize({ width: 375, height: 812 });
  const mutations: string[] = [];
  page.on("request", request => { if (request.method() !== "GET") mutations.push(request.url()); });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Confirmed feedback", exact: true })).toBeVisible();
  const toggle = page.getByRole("button", { name: "切换到中文" });
  await toggle.focus();
  await toggle.press("Enter");
  await expect(page.getByRole("button", { name: "Switch to English" })).toBeFocused();
  await expect(page.getByRole("heading", { name: "已确认反馈", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "动态", exact: true }).click();
  await expect(page.getByRole("article").first()).toBeVisible();
  const bodies = await page.locator(".post-body").allTextContents();
  await page.getByRole("button", { name: "Switch to English" }).click();
  expect(await page.locator(".post-body").allTextContents()).toEqual(bodies);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(mutations).toEqual([]);
  expect(errors).toEqual([]);
});
