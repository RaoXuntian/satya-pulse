import { expect, test } from "@playwright/test";

test("renders Overview, Feed, Thread, and Data & Sync with source switching and without exposing SQLite", async ({ page }) => {
  await page.goto("/");

  // Overview loads cleanly without exposing SQLite or refresh controls
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Satya Nadella/);
  await expect(page.getByRole("button", { name: /Refresh Data|刷新数据|Reload SQLite/i })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/SQLite/i);

  // Switch to Xiaohongshu source and verify clean UI rendering
  await page.getByRole("button", { name: /小红书|RedNote/ }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/小红书|RedNote/);
  await expect(page.locator("body")).not.toContainText(/SQLite|npm run sync/i);

  // Switch back to All sources
  await page.getByRole("button", { name: /全部|All/ }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Satya Nadella/);

  // Navigate to Feed
  await page.getByRole("link", { name: /推文流|Feed/ }).first().click();
  await expect(page).toHaveURL(/\/feed\/?/);
  await expect(page.locator("article.post-card").first()).toBeVisible();

  // Switch language to English and verify immediate UI translation without reload
  await page.getByRole("button", { name: /English|中文/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Tweet Feed & Explorer");

  // A community X post has a single-post view. Original posts and notes have a thread.
  const card = page.locator("article.post-card").first();
  const thread = await card.getByText(/^(Authored|RedNote)$/).count() > 0;
  await card.getByRole("link", { name: thread ? "View Thread" : "View details" }).click();
  await expect(page).toHaveURL(/\/post\/\?id=(?:\d+|xhs)/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(thread ? "Conversation Thread" : "Post details");

  // Open Data & Sync page and verify clean product-facing status without SQLite or SQL playground
  await page.getByRole("link", { name: "Data & Sync" }).first().click();
  await expect(page).toHaveURL(/\/database\/?/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Data Coverage & Sync History");
  await expect(page.getByRole("button", { name: /Run Query|Refresh Data/i })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/SQLite|npm run sync|sync_cursors|sync_runs/i);
});


test("a Satya thread ranks two unique lists and summarizes more than the displayed sample", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/post/?id=2137211713187713495");
  const summary = page.getByRole("region", { name: "回复与评论的情感倾向", exact: true });
  await expect(summary).toContainText("加权净情绪");
  const match = (await summary.innerText()).match(/有效\s*([\d,]+)\s*条/);
  expect(Number(match?.[1].replaceAll(",", ""))).toBeGreaterThan(50);
  const replies = page.getByRole("region", { name: "回复与评论", exact: true });
  const reposts = page.getByRole("region", { name: "转帖与引用", exact: true });
  for (const block of [replies, reposts]) {
    const items = block.locator("ol > li");
    await expect(items).toHaveCount(50);
    const scores = (await items.allTextContents()).map(text =>
      Number(text.match(/热度\s*([\d,]+)/)?.[1].replaceAll(",", "")),
    );
    expect(scores.every(Number.isFinite)).toBeTruthy();
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  }
  const links = await page.locator("ol").getByRole("link", { name: "查看详情" }).evaluateAll(nodes => nodes.map(a => a.getAttribute("href")));
  expect(new Set(links).size).toBe(100);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(replies).toBeVisible();
  await expect(reposts).toBeHidden();
  await page.getByRole("button", { name: /转帖与引用/ }).click();
  await expect(reposts).toBeVisible();
  await expect(replies).toBeHidden();
  await expect(page.locator("main article:visible")).toHaveCount(51);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", await page.locator("body").evaluate(el => el.clientWidth));
  await reposts.getByRole("link", { name: "查看详情" }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("帖子详情");
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0);
});

test("market chart keeps weekend discussion and drills down by New York day", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  const panel = page.getByRole("region", { name: "MSFT 股价与情绪" });
  const dates = panel.getByRole("slider");
  await expect(dates).toBeVisible();
  const feedCount = page.locator(".overview-kpis section").filter({ hasText: "内容流总数" });
  await expect(feedCount.locator("p.tabular-nums")).toHaveText(/^\d{1,3}(,\d{3})+$/);
  expect(await page.locator("body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  await panel.getByRole("button", { name: "涨跌幅" }).click();
  await expect(panel).toContainText("日涨跌幅");
  await panel.getByRole("button", { name: "全部", exact: true }).click();
  await panel.getByText("样本、算法与行情来源").click();
  await expect(panel).toContainText(/\d+ 条帖子的实测点赞数低于 20/);
  await dates.press("Home");
  await expect(panel).toContainText("2026-10-28");
  for (let i = 0; i < 3; i++) await dates.press("ArrowRight");
  await expect(panel).toContainText("2026-10-31");
  await expect(panel).toContainText("无收盘价");
  await expect(panel.getByRole("link", { name: /^有效/ })).toHaveAttribute("href", /marketDay=2026-10-31/);
  await expect(dates).toHaveAttribute("aria-valuetext", /净情绪 0 · 5 条有效样本/);
  await dates.press("Home");
  const drill = panel.getByRole("link", { name: /^有效/ });
  const count = (await drill.innerText()).match(/\/\s*(\d+)\s*条/)?.[1];
  expect(Number(count)).toBeGreaterThan(0);
  await drill.click();
  await expect(page).toHaveURL(/role=msft&marketDay=2026-10-28/);
  await expect(page.getByRole("heading", { name: `共匹配 ${count} 条内容` })).toBeVisible();
  await page.getByRole("button", { name: /2026-10-28 美东日/ }).click();
  await expect(page.getByRole("button", { name: /2026-10-28 美东日/ })).toHaveCount(0);
  await expect(page).not.toHaveURL(/marketDay=/);
  await page.reload();
  await expect(page.getByRole("button", { name: /美东日/ })).toHaveCount(0);
  await page.goto("/feed/?source=x&role=msft&marketDay=2026-10-28");
  await page.getByRole("button", { name: "近 7 天" }).click();
  await expect(page).toHaveURL(/role=msft.*from=.*through=/);
  await expect(page).not.toHaveURL(/marketDay=/);
  await expect(page.getByRole("button", { name: /美东日/ })).toHaveCount(0);
  await page.goto("/feed/?source=x&role=msft&marketDay=2026-12-28");
  await expect(page.getByRole("button", { name: /2026-12-28 美东日/ })).toBeVisible();
  await page.getByRole("button", { name: /小红书/ }).first().click();
  await expect(page).toHaveURL(/source=xhs/);
  await expect(page).not.toHaveURL(/marketDay=|role=msft/);
  await expect(page.getByRole("button", { name: /美东日/ })).toHaveCount(0);
  await expect(page.locator("article.post-card").first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("小红书");
  await expect(page.locator("article.post-card").first()).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("小红书");
  await expect(panel).toHaveCount(0);
});

test("a market day without posts has no score or drill-down link", async ({ page }) => {
  // Extend only this test's market response beyond the archived posts.
  await page.route("**/data/msft.json", async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    const prior = snapshot.sessions.at(-1);
    const date = new Date(Date.parse(prior.date) + 7 * 86_400_000).toISOString().slice(0, 10);
    snapshot.sessions.push({ date, close: prior.close });
    snapshot.intraday = null;
    await route.fulfill({ response, json: snapshot });
  });
  await page.goto("/?source=x");
  const panel = page.getByRole("region", { name: "MSFT 股价与情绪" });
  await expect(panel.getByRole("slider")).toBeVisible();
  await panel.getByRole("slider").press("End");
  await expect(panel).toContainText("当天未收录样本");
  await expect(panel.getByRole("slider")).toHaveAttribute("aria-valuetext", /净情绪 —/);
  await expect(panel.getByRole("link", { name: /^有效/ })).toHaveCount(0);
});
