import { expect, test } from "@playwright/test";

for (const [view, endpoint] of [["/", "/api/overview"], ["/feed", "/api/posts"]]) {
  test(`200-character search boundary is shared by form and API on ${view}`, async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === endpoint) requests.push(request.url());
    });
    const boundary = "s".repeat(200);
    const response = page.waitForResponse((response) =>
      new URL(response.url()).pathname === endpoint &&
      new URL(response.url()).searchParams.get("search") === boundary);
    await page.goto(`${view}?search=${boundary}`);
    expect((await response).status()).toBe(200);
    await expect(page.getByRole("textbox", { name: "Search observations" })).toHaveAttribute("maxlength", "200");
    await expect(page.getByRole("heading", { name: "We couldn’t load this view" })).toHaveCount(0);
    requests.length = 0;
    await page.goto(`${view}?search=${boundary}s`);
    await expect(page.getByRole("heading", { name: "We couldn’t load this view" })).toBeVisible();
    expect(requests).toEqual([]);
  });
}

test("real Demo routes drive all four pages and manual persisted sync", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => { if (request.method() === "POST") requests.push(new URL(request.url()).pathname); });
  await page.goto("/");
  await expect(page.getByText("Sample Data", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("main").getByRole("heading", { name: "The conversation, in context.", exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByRole("heading", { name: "We couldn’t load this view" })).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Daily confirmed feedback volume" })).toBeVisible();
  await expect(page.getByText("product API is not connected", { exact: false })).toHaveCount(0);
  await page.goto("/feed");
  await expect(page.getByText("[SYNTHETIC]", { exact: false }).first()).toBeVisible();
  await page.goto("/posts/100");
  await expect(page.getByText("[SYNTHETIC]", { exact: false }).first()).toBeVisible();
  await page.goto("/targets");
  await expect(page.getByText("Satya Nadella — SYNTHETIC DEMO", { exact: true })).toBeVisible();
  expect(requests).toEqual([]);
  await page.goto("/");
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.getByText("Job succeeded", { exact: true })).toBeVisible();
  expect(requests).toEqual(["/api/sync"]);
  await page.getByRole("button", { name: "Check job status", exact: true }).click();
  await expect(page.getByText("Job succeeded", { exact: true })).toBeVisible();
  expect(requests).toEqual(["/api/sync"]);
});
