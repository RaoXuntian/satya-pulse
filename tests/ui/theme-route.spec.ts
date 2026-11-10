import { expect, scope, sync, test } from "../acceptance/browser/fixtures";

test("canonical theme selector submits every supported key and clears through real routes", async ({ page, request, start }) => {
  const server = await start();
  await sync(server);
  await page.goto(`${server.origin}/feed`);
  const theme = page.getByRole("combobox", { name: "Theme", exact: true });
  const keys = ["ai/copilot", "windows", "azure/cloud", "security", "layoffs/org",
    "gaming/xbox", "openai", "regulation", "other"];
  await expect(theme).toBeVisible();
  expect(await theme.locator("option").evaluateAll((options) =>
    options.map((option) => option.getAttribute("value")))).toEqual(["", ...keys]);

  for (const key of [...keys, ""]) {
    await theme.selectOption(key);
    const responsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/posts" &&
        (key ? url.searchParams.get("theme") === key : !url.searchParams.has("theme"));
    });
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    const result = await response.json();
    expect(result.mode).toBe("demo");
    expect(result.usedSampleData).toBe(true);
    await expect(theme).toHaveValue(key);
    expect(new URL(page.url()).searchParams.get("theme")).toBe(key || null);
  }

  for (const unsupported of ["cloud", "AI", "all"]) {
    expect((await request.get(`${server.origin}/api/posts?${scope}&theme=${unsupported}`)).status()).toBe(400);
  }
});
