import { expect, test } from "@playwright/test";

test("loads local SQLite via WASM and renders Overview, Feed, Thread, and SQLite Inspector", async ({ page }) => {
  await page.goto("/");

  // Overview KPIs load from /data/satya.sqlite
  await expect(page.getByText("data/satya.sqlite")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/Satya Nadella/);

  // Navigate to Feed and run an instant local SQLite filter
  await page.getByRole("link", { name: /推文流|Feed/ }).first().click();
  await expect(page).toHaveURL(/\/feed\/?/);
  await expect(page.locator("article.post-card").first()).toBeVisible();

  // Switch language to English and verify immediate UI translation without reload
  await page.getByRole("button", { name: /English|中文/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Tweet Feed & SQL Explorer");

  // Open a tweet conversation thread
  await page.getByRole("link", { name: "View Thread" }).first().click();
  await expect(page).toHaveURL(/\/post\/\?id=\d+/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Conversation Thread");

  // Open SQLite Inspector and run a read-only SQL query in browser
  await page.getByRole("link", { name: "SQLite Inspector" }).click();
  await expect(page).toHaveURL(/\/database\/?/);
  await page.getByRole("button", { name: "Run Query" }).click();
  await expect(page.getByText(/row\(s\) in/)).toBeVisible();
});
