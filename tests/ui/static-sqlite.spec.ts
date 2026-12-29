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

  // Open a tweet conversation thread
  await page.getByRole("link", { name: "View Thread" }).first().click();
  await expect(page).toHaveURL(/\/post\/\?id=(?:\d+|xhs)/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Conversation Thread");

  // Open Data & Sync page and verify clean product-facing status without SQLite or SQL playground
  await page.getByRole("link", { name: "Data & Sync" }).first().click();
  await expect(page).toHaveURL(/\/database\/?/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Data Coverage & Sync History");
  await expect(page.getByRole("button", { name: /Run Query|Refresh Data/i })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/SQLite|npm run sync|sync_cursors|sync_runs/i);
});
