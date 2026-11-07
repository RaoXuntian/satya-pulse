import { expect, test, type Page, type Route } from "@playwright/test";
import {
  completeCoverage, detail, emptyOverview, feed, notRunCoverage, observation,
  overview, partialCoverage, rootId, sample, sync, targetId, targets,
} from "./fixtures";

async function reply(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function mockApi(page: Page) {
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/targets") return reply(route, targets);
    if (url.pathname === "/api/overview") return reply(route, overview);
    if (url.pathname === "/api/posts") return reply(route, feed);
    if (url.pathname.startsWith("/api/posts/")) return reply(route, detail);
    if (url.pathname.startsWith("/api/sync")) return reply(route, sync);
    return route.continue();
  });
}

test("overview displays shared aggregates, separate identity and accessible chart", async ({ page }) => {
  await mockApi(page);
  const external: string[] = [];
  page.on("request", (request) => { if (!request.url().startsWith("http://127.0.0.1:3176")) external.push(request.url()); });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "The conversation, in context." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Confirmed feedback", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Unknown author identity", exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "Daily confirmed feedback volume" })).toBeVisible();
  await page.getByText("View chart data as a table").click();
  await expect(page.getByRole("table", { name: "Daily confirmed feedback, UTC" })).toBeVisible();
  await expect(page.getByText("55.6")).toBeVisible();
  await expect(page.getByText("Analysis integrity issue:", { exact: false })).toBeVisible();
  await expect(page.getByText("Sample Data", { exact: true }).first()).toBeVisible();
  await page.getByRole("link", { name: "View unknown author identity" }).click();
  await expect(page).toHaveURL(/filter=unknown_identity/);
  await expect(page).toHaveURL(new RegExp(`targetId=${targetId}`));
  expect(external).toEqual([]);
});

test("URL filters reach API and reset cursor; bounded next page retains filters", async ({ page }) => {
  await mockApi(page);
  await page.goto("/feed");
  await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("unknown_identity");
  await page.getByRole("combobox", { name: "Relation", exact: true }).selectOption("replied_to");
  await page.getByRole("combobox", { name: "Text emotion", exact: true }).selectOption("uncertain");
  await page.getByLabel("Theme", { exact: true }).fill("developer tools");
  await page.getByLabel("From · UTC").fill("2026-11-01");
  await page.getByLabel("Through · UTC").fill("2026-11-06");
  await page.getByLabel("Search observations").fill("synthetic & accessible");
  const request = page.waitForRequest((req) => req.url().includes("/api/posts?") && req.url().includes("filter=unknown_identity"));
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const query = new URL((await request).url()).searchParams;
  expect(Object.fromEntries(query)).toMatchObject({
    mode: "demo", targetId, pageSize: "20", filter: "unknown_identity", relation: "replied_to",
    sentiment: "uncertain", theme: "developer tools", from: "2026-11-01", through: "2026-11-06", search: "synthetic & accessible",
  });
  await page.getByRole("link", { name: "Next page", exact: true }).click();
  await expect(page).toHaveURL(/cursor=synthetic-next-cursor/);
  await expect(page.getByLabel("Theme", { exact: true })).toHaveValue("developer tools");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).not.toHaveURL(/cursor=/);
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Show", exact: true })).toHaveValue("unknown_identity");
  await page.getByRole("link", { name: "Reset filters" }).click();
  await expect(page).not.toHaveURL(/filter=/);
});

test("detail suppresses unavailable text and exposes keyboard-accessible structural gaps", async ({ page }) => {
  await mockApi(page);
  await page.goto(`/posts/${rootId}`);
  await expect(page.getByRole("heading", { name: "Collected in-focal relationships" })).toBeVisible();
  await expect(page.getByText("1 observed").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Platform-reported metrics" })).toBeVisible();
  await expect(page.getByText("SYNTHETIC_WITHHELD_BODY_MUST_NEVER_RENDER")).toHaveCount(0);
  await expect(page.getByText("Content unavailable", { exact: true })).toBeVisible();
  const gap = page.getByRole("note").filter({ hasText: "Missing parent · unresolved" });
  await gap.focus();
  await expect(gap).toBeFocused();
  await expect(gap).toContainText("900000099");
  await expect(page.getByText("Depth cap reached", { exact: true })).toBeVisible();
  await expect(page.getByText("Identity unresolved · not confirmed feedback", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Next page", exact: true }).click();
  await expect(page).toHaveURL(/cursor=synthetic-thread-cursor/);
  await page.getByRole("link", { name: "First page", exact: true }).click();
  await expect(page).not.toHaveURL(/cursor=/);
});

test("targets permits only configured Satya and keeps future controls disabled", async ({ page }) => {
  await mockApi(page);
  await page.goto("/targets");
  await expect(page.getByText("Enabled", { exact: true })).toBeVisible();
  const placeholders = page.getByRole("button", { name: /disabled placeholder/ });
  await expect(placeholders).toHaveCount(2);
  await expect(placeholders.nth(0)).toBeDisabled();
  await expect(placeholders.nth(1)).toBeDisabled();
  await page.getByRole("link", { name: "Open overview" }).click();
  await expect(page).toHaveURL(new RegExp(`targetId=${targetId}`));
});

test("loading never shows invented zeros and resolves to explicit error", async ({ page }) => {
  await mockApi(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/overview?**", async (route) => {
    await gate;
    await reply(route, { mode: "demo", usedSampleData: true, error: { code: "database_unavailable" } }, 503);
  });
  await page.goto("/");
  await expect(page.getByRole("status", { name: "" }).filter({ hasText: "Loading the latest snapshot" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Confirmed feedback", exact: true })).toHaveCount(0);
  release();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("This is not an empty result.");
  await expect(page.getByRole("button", { name: "Retry read" })).toBeVisible();
  await page.route("**/api/overview?**", (route) => reply(route, overview));
  await page.getByRole("button", { name: "Retry read" }).click();
  await expect(page.getByRole("heading", { name: "Conversation volume" })).toBeVisible();
});

test("genuine empty and no scorable samples are distinct from not-run", async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/overview?**", (route) => reply(route, emptyOverview));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "No feedback in this interval", exact: true })).toBeVisible();
  await expect(page.getByText("No scorable samples", { exact: true })).toBeVisible();
  await expect(page.getByText("0%", { exact: true })).toHaveCount(0);
  await page.route("**/api/overview?**", (route) => reply(route, { ...emptyOverview, coverage: notRunCoverage }));
  await page.getByRole("button", { name: "Refresh snapshot" }).click();
  await expect(page.getByRole("heading", { name: "Daily volume is not established", exact: true })).toBeVisible();
  await expect(page.getByText("No stream coverage reported. Not run is not zero replies.", { exact: true })).toBeVisible();
});

test("empty Feed is genuine only after a successful complete bounded read", async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/posts?**", (route) => reply(route, sample({ targetId, posts: [], unknownIdentityCount: 0 })));
  await page.goto("/feed");
  await expect(page.getByRole("heading", { name: "No matching observations", exact: true })).toBeVisible();
  await page.route("**/api/posts?**", (route) => reply(route, sample({ targetId, posts: [], unknownIdentityCount: 0 }, notRunCoverage)));
  await page.getByRole("button", { name: "Refresh snapshot" }).click();
  await expect(page.getByRole("heading", { name: "No observations available yet", exact: true })).toBeVisible();
});

for (const reason of ["not_run", "permission_denied", "pending_ancestor", "missing_conversation_id"] as const) {
  test(`${reason} never renders zero collected replies`, async ({ page }) => {
    await mockApi(page);
    const coverage = reason === "not_run" ? notRunCoverage : {
      ...partialCoverage,
      streams: completeCoverage.streams.map((stream) => ({ ...stream, status: "failed" as const, reasons: [{ code: reason }], collectedCount: 0 })),
    };
    await page.route(`**/api/posts/${rootId}?**`, (route) => reply(route, sample({ ...detail.data, thread: [], collectedReplyCount: 0, collectedQuoteCount: 0 }, coverage)));
    await page.goto(`/posts/${rootId}`);
    await expect(page.getByText("Not established", { exact: true })).toHaveCount(2);
    await expect(page.getByText("0 collected", { exact: true })).toHaveCount(0);
  });
}

test("manual sync sends only mode and target; status read never starts sync", async ({ page }) => {
  await mockApi(page);
  const posts: string[] = [];
  page.on("request", (request) => { if (request.method() === "POST") posts.push(request.url()); });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Confirmed feedback", exact: true })).toBeVisible();
  expect(posts).toHaveLength(0);
  const syncRequest = page.waitForRequest((request) => request.url().endsWith("/api/sync") && request.method() === "POST");
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  expect((await syncRequest).postDataJSON()).toEqual({ mode: "demo", targetId });
  await expect(page.getByText("Job partial", { exact: true })).toBeVisible();
  await expect(page.getByText("A succeeded job is not full coverage.", { exact: false }).first()).toBeVisible();
  await page.getByRole("button", { name: "Check job status" }).click();
  await expect(page.getByLabel("Persisted job ID")).toHaveValue("synthetic-job-001");
  expect(posts).toHaveLength(1);
});

test("lease conflict retains persisted job ID and succeeded never claims full coverage", async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/sync", (route) => reply(route, { mode: "demo", usedSampleData: true, jobId: "synthetic-existing", leaseExpiresAt: "2026-11-06T12:01:00Z", error: { code: "active_lease" } }, 409));
  await page.route("**/api/sync/synthetic-existing?**", (route) => reply(route, sample({ jobId: "synthetic-existing", status: "succeeded" }, completeCoverage)));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Sync now", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.getByRole("region", { name: "Sync status", exact: true }).getByRole("alert")).toContainText("no second sync was started");
  await expect(page.getByLabel("Persisted job ID")).toHaveValue("synthetic-existing");
  await page.getByRole("button", { name: "Check job status" }).click();
  await expect(page.getByText("Job succeeded", { exact: true })).toBeVisible();
  await expect(page.getByText("A succeeded job is not full coverage.", { exact: false }).first()).toBeVisible();
});

test("in-flight sync is disabled and upstream failure keeps a recoverable job ID", async ({ page }) => {
  await mockApi(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let requests = 0;
  await page.route("**/api/sync", async (route) => {
    requests++;
    await gate;
    await reply(route, { mode: "demo", usedSampleData: true, jobId: "synthetic-failed", error: { code: "transient_upstream" } }, 502);
  });
  await page.route("**/api/sync/synthetic-failed?**", (route) => reply(route, sample({ jobId: "synthetic-failed", status: "failed" }, { ...partialCoverage, jobStatus: "failed" })));
  await page.goto("/");
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.getByRole("button", { name: "Syncing…", exact: true })).toBeDisabled();
  await expect(page.getByText("Completion is not yet confirmed.", { exact: false })).toBeVisible();
  release();
  await expect(page.getByLabel("Persisted job ID")).toHaveValue("synthetic-failed");
  await page.getByRole("button", { name: "Check job status" }).click();
  await expect(page.getByText("Job failed", { exact: true })).toBeVisible();
  expect(requests).toBe(1);
});

test("invalid URL filters are explicit and a different target is never activated", async ({ page }) => {
  await mockApi(page);
  const reads: string[] = [];
  page.on("request", (request) => { if (new URL(request.url()).pathname === "/api/posts") reads.push(request.url()); });
  for (const query of ["sentiment=made_up", "from=2026-02-31", "from=2026-11-06&through=2026-11-01", "targetId=not-configured"]) {
    await page.goto(`/feed?${query}`);
    await expect(page.getByRole("main").getByRole("alert")).toContainText("invalid_input");
  }
  expect(reads).toEqual([]);
});

test("completed empty relationship streams can show bounded collected zero", async ({ page }) => {
  await mockApi(page);
  await page.route(`**/api/posts/${rootId}?**`, (route) => reply(route, sample({ ...detail.data, thread: [], scopedEdges: [], collectedReplyCount: 0, collectedQuoteCount: 0 }, completeCoverage)));
  await page.goto(`/posts/${rootId}`);
  await expect(page.getByText("0 collected", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("heading", { name: "No collected thread items", exact: true })).toBeVisible();
  await expect(page.getByText("This is not a platform-wide absence claim.", { exact: false })).toBeVisible();
});

test("unwired real route fails explicitly rather than substituting fixtures", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("product API is not connected");
  await expect(page.getByRole("img", { name: "Daily confirmed feedback volume" })).toHaveCount(0);
  await expect(page.getByText("Sample Data", { exact: true }).first()).toBeVisible();
});

test("Live runtime fails closed across all four pages with no API side effects", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url()); });
  for (const route of ["/", "/feed", `/posts/${rootId}`, "/targets"]) {
    await page.goto(`http://127.0.0.1:3177${route}?mode=demo`);
    await expect(page.getByText("Live unavailable", { exact: true })).toBeVisible();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("No sample data is substituted.");
    await expect(page.getByText("Sample Data", { exact: true })).toHaveCount(0);
    await expect(page.getByText("[Synthetic observation]", { exact: false })).toHaveCount(0);
  }
  expect(requests).toEqual([]);
});

test("mode mismatch, oversized pages and malformed success are withheld", async ({ page }) => {
  await mockApi(page);
  for (const response of [
    { ...feed, mode: "live", usedSampleData: false },
    { ...feed, data: { ...feed.data, posts: Array.from({ length: 21 }, (_, index) => observation({ id: `too-many-${index}` })) } },
    { mode: "demo", usedSampleData: true, data: {} },
  ]) {
    await page.route("**/api/posts?**", (route) => reply(route, response));
    await page.goto("/feed");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("shared contract or runtime mode");
    await expect(page.getByRole("article")).toHaveCount(0);
  }
});

test("identity enrichment refresh displays server reclassification without client aggregation", async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/posts?**", (route) => reply(route, sample({ targetId, unknownIdentityCount: 1, posts: [observation({ authorIdentity: "unknown", relations: ["mention"] })] })));
  await page.goto("/feed");
  await expect(page.getByText("Identity unresolved · not confirmed feedback", { exact: true })).toBeVisible();
  await page.route("**/api/posts?**", (route) => reply(route, sample({ targetId, unknownIdentityCount: 0, posts: [observation({ authorIdentity: "other", relations: ["mention"] })] })));
  await page.getByRole("button", { name: "Refresh snapshot" }).click();
  await expect(page.getByRole("heading", { name: "Other author", exact: true })).toBeVisible();
  await expect(page.getByText("Identity unresolved · not confirmed feedback", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(1);
});

test("keyboard skip link, mobile layouts and local fonts remain usable", async ({ page }) => {
  await mockApi(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
  await expect(page.getByRole("heading", { name: "Conversation volume" })).toBeVisible();
  const font = await page.evaluate(async () => { await document.fonts.ready; return { loaded: document.fonts.check('400 14px "IBM Plex Sans"'), width: document.documentElement.scrollWidth, viewport: innerWidth }; });
  expect(font.loaded).toBe(true);
  expect(font.width).toBeLessThanOrEqual(font.viewport);
  for (const path of ["/feed", `/posts/${rootId}`, "/targets"]) {
    await page.goto(path);
    await expect(page.getByText("Sample Data", { exact: true }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

function feedWithPost(overrides: Record<string, unknown>) {
  return { ...feed, data: { ...feed.data, posts: [{ ...feed.data.posts[0], ...overrides }] } };
}

for (const scenario of [
  {
    name: "coverage stream status", path: "/feed", endpoint: "**/api/posts?**",
    response: { ...feed, coverage: { ...feed.coverage, streams: [{ ...completeCoverage.streams[0], status: ["complete"] }] } },
  },
  {
    name: "coverage job status", path: "/feed", endpoint: "**/api/posts?**",
    response: { ...feed, coverage: { ...feed.coverage, jobStatus: ["succeeded"] } },
  },
  {
    name: "post author identity", path: "/feed", endpoint: "**/api/posts?**",
    response: feedWithPost({ authorIdentity: ["target"] }),
  },
  {
    name: "post availability", path: "/feed", endpoint: "**/api/posts?**",
    response: feedWithPost({ availability: ["available"] }),
  },
  {
    name: "post reference type", path: "/feed", endpoint: "**/api/posts?**",
    response: feedWithPost({ references: [{ type: ["replied_to"], externalId: rootId }] }),
  },
  {
    name: "post attribution", path: "/feed", endpoint: "**/api/posts?**",
    response: feedWithPost({ attribution: ["in_focal"] }),
  },
  {
    name: "analysis sentiment", path: "/feed", endpoint: "**/api/posts?**",
    response: feedWithPost({ effectiveAnalysis: { ...feed.data.posts[0].effectiveAnalysis, sentiment: ["positive"] } }),
  },
  {
    name: "analysis validity", path: "/feed", endpoint: "**/api/posts?**",
    response: feedWithPost({ effectiveAnalysis: { ...feed.data.posts[0].effectiveAnalysis, validity: ["ok"] } }),
  },
  {
    name: "detail edge type", path: `/posts/${rootId}`, endpoint: `**/api/posts/${rootId}?**`,
    response: { ...detail, data: { ...detail.data, scopedEdges: [{ ...detail.data.scopedEdges[0], type: ["replied_to"] }] } },
  },
  {
    name: "detail edge attribution", path: `/posts/${rootId}`, endpoint: `**/api/posts/${rootId}?**`,
    response: { ...detail, data: { ...detail.data, scopedEdges: [{ ...detail.data.scopedEdges[0], attribution: ["in_focal"] }] } },
  },
]) {
  test(`review enum guard rejects array-valued ${scenario.name}`, async ({ page }) => {
    await mockApi(page);
    await page.route(scenario.endpoint, (route) => reply(route, scenario.response));
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(scenario.path);
    await expect(page.getByRole("main").getByRole("alert")).toContainText("invalid_response");
    await expect(page.getByRole("article")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test("review enum guard rejects array-valued sync status", async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/sync", (route) => reply(route, {
    ...sync, data: { ...sync.data, status: ["partial"] },
    coverage: { ...sync.coverage, jobStatus: undefined },
  }));
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.getByRole("region", { name: "Sync status", exact: true }).getByRole("alert")).toContainText("invalid_response");
  await expect(page.getByText("Job partial", { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const field of ["windowId", "lowerBound", "completedThrough"] as const) {
  test(`review coverage guard validates required nullable ${field}`, async ({ page }) => {
    await mockApi(page);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const malformed = field === "windowId"
      ? [undefined, {}, [], 0]
      : [
        undefined, {}, [], "not-a-boundary",
        { kind: "time" },
        { kind: ["time"], value: null },
        { kind: "unsupported", value: null },
        { kind: "time", value: {} },
        { kind: "snowflake", value: ["900000001"] },
      ];
    for (const value of malformed) {
      await test.step(value === undefined ? "missing required field" : JSON.stringify(value), async () => {
        await page.route("**/api/posts?**", (route) => reply(route, {
          ...feed, coverage: { ...feed.coverage, streams: [{ ...completeCoverage.streams[0], [field]: value }] },
        }));
        await page.goto("/feed");
        await expect(page.getByRole("main").getByRole("alert")).toContainText("invalid_response");
        await expect(page.getByRole("article")).toHaveCount(0);
        expect(errors).toEqual([]);
      });
    }
  });
}

test("review coverage guard still permits null and valid boundary fields", async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/posts?**", (route) => reply(route, {
    ...feed, coverage: {
      ...completeCoverage,
      streams: [
        { ...completeCoverage.streams[0], windowId: null, lowerBound: null, completedThrough: null },
        { ...completeCoverage.streams[1], lowerBound: { kind: "time", value: null }, completedThrough: { kind: "snowflake", value: "900000001" } },
      ],
    },
  }));
  await page.goto("/feed");
  await expect(page.getByRole("article")).toHaveCount(feed.data.posts.length);
  await page.getByText("Collection & coverage", { exact: true }).click();
  await expect(page.getByText("authored_timeline · window not reported", { exact: false })).toBeVisible();
  await expect(page.getByText("mentions · window synthetic-window-1 · lower unknown → completed 900000001", { exact: false })).toBeVisible();
});

for (const path of ["/feed", "/"] as const) {
  test(`review literal all survives ${path === "/feed" ? "Feed theme/search" : "Overview search"} filters`, async ({ page }) => {
    await mockApi(page);
    await page.goto(path === "/feed" ? "/feed?filter=feedback&cursor=synthetic-old-cursor" : "/");
    if (path === "/feed") {
      await page.getByRole("combobox", { name: "Show", exact: true }).selectOption("all");
      await page.getByLabel("Theme", { exact: true }).fill("all");
    }
    await page.getByLabel("Search observations").fill("all");
    const request = page.waitForRequest((req) => new URL(req.url()).pathname === (path === "/feed" ? "/api/posts" : "/api/overview"));
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    const query = new URL((await request).url()).searchParams;
    expect(query.get("search")).toBe("all");
    expect(query.has("filter")).toBe(false);
    expect(query.has("cursor")).toBe(false);
    expect(new URL(page.url()).searchParams.get("search")).toBe("all");
    if (path === "/feed") {
      expect(query.get("theme")).toBe("all");
      expect(new URL(page.url()).searchParams.get("theme")).toBe("all");
    }
    await page.reload();
    await expect(page.getByLabel("Search observations")).toHaveValue("all");
    if (path === "/feed") await expect(page.getByLabel("Theme", { exact: true })).toHaveValue("all");
  });
}

test("review2 placeholders meet actual WCAG AA contrast", async ({ page }) => {
  await mockApi(page);
  await page.goto("/feed");
  await page.getByRole("button", { name: "Sync status and recovery" }).click();
  await expect(page.getByLabel("Persisted job ID")).toBeVisible();
  const measurements = await page.locator("input[placeholder]").evaluateAll((inputs) => {
    const rgb = (color: string) => color.match(/[\d.]+/g)!.map(Number);
    const luminance = (channels: number[]) => {
      const linear = channels.slice(0, 3).map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    };
    return inputs.map((input) => {
      const placeholder = getComputedStyle(input, "::placeholder");
      const background = getComputedStyle(input).backgroundColor;
      const foregroundRgb = rgb(placeholder.color);
      const backgroundRgb = rgb(background);
      const opacity = Number(placeholder.opacity) * (foregroundRgb[3] ?? 1);
      const visibleRgb = foregroundRgb.slice(0, 3).map((value, index) => value * opacity + backgroundRgb[index] * (1 - opacity));
      const foregroundLuminance = luminance(visibleRgb);
      const backgroundLuminance = luminance(backgroundRgb);
      return {
        hint: input.getAttribute("placeholder"), foreground: placeholder.color, background,
        ratio: (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05),
      };
    });
  });
  expect(measurements).toHaveLength(3);
  console.log("Computed placeholder contrast:", JSON.stringify(measurements));
  for (const measurement of measurements) {
    expect(measurement.ratio, `${measurement.hint}: ${measurement.foreground} on ${measurement.background}`).toBeGreaterThanOrEqual(4.5);
  }
});

test("review2 mobile expanded sync recovery stays inside viewport", async ({ page }) => {
  await mockApi(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/feed");
  await page.getByRole("button", { name: "Sync status and recovery" }).click();
  const panel = page.getByRole("region", { name: "Sync status", exact: true });
  for (const viewport of [
    { width: 320, height: 640 }, { width: 360, height: 640 },
    { width: 390, height: 844 }, { width: 760, height: 800 }, { width: 390, height: 320 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(panel).toBeVisible();
    const bounds = await panel.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
    const input = page.getByLabel("Persisted job ID");
    await input.scrollIntoViewIfNeeded();
    await input.fill("synthetic-job-001");
    const inputBounds = await input.boundingBox();
    expect(inputBounds!.x).toBeGreaterThanOrEqual(0);
    expect(inputBounds!.x + inputBounds!.width).toBeLessThanOrEqual(viewport.width);
    await page.getByRole("button", { name: "Check job status" }).click();
    await expect(page.getByText("Job partial", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

for (const code of ["__proto__", "constructor"]) {
  test(`review2 unknown error ${code} preserves read and sync recovery`, async ({ page }) => {
    await mockApi(page);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/posts?**", (route) => reply(route, { mode: "demo", usedSampleData: true, error: { code } }, 503));
    await page.goto("/feed");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("The request failed. The view is unavailable");
    await expect(page.getByRole("button", { name: "Retry read" })).toBeVisible();
    await page.route("**/api/posts?**", (route) => reply(route, feed));
    await page.getByRole("button", { name: "Retry read" }).click();
    await expect(page.getByRole("article")).toHaveCount(feed.data.posts.length);
    await page.route("**/api/sync", (route) => reply(route, { mode: "demo", usedSampleData: true, error: { code }, jobId: "synthetic-unknown-error" }, 502));
    await page.getByRole("button", { name: "Sync now", exact: true }).click();
    await expect(page.getByRole("region", { name: "Sync status", exact: true }).getByRole("alert")).toContainText("Sync was not confirmed");
    await expect(page.getByLabel("Persisted job ID")).toHaveValue("synthetic-unknown-error");
    await expect(page.getByRole("button", { name: "Check job status" })).toBeEnabled();
    expect(errors).toEqual([]);
  });
}

test("review2 undated feedback is not labeled no feedback", async ({ page }) => {
  await mockApi(page);
  for (const coverage of [completeCoverage, partialCoverage]) {
    await page.route("**/api/overview?**", (route) => reply(route, sample({
      ...emptyOverview.data, feedbackCount: 5, feedbackWithoutTimestampCount: 5,
      unscoredCounts: { ...emptyOverview.data.unscoredCounts, missing: 5 },
    }, coverage)));
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "No dated feedback", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No feedback in this interval", exact: true })).toHaveCount(0);
    await expect(page.getByText("Confirmed feedback exists", { exact: false })).toBeVisible();
    await expect(page.getByText("5 feedback posts without a source timestamp", { exact: false })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Confirmed feedback", exact: true }).locator("..").locator("..")).toContainText("5");
  }
});

test.describe("review2 UTC chart", () => {
  test.use({ timezoneId: "America/New_York" });
  test("review2 sparse UTC buckets use elapsed dates without fabricated days", async ({ page }) => {
    await mockApi(page);
    await page.route("**/api/overview?**", (route) => reply(route, sample({
      ...emptyOverview.data, feedbackCount: 21,
      unscoredCounts: { ...emptyOverview.data.unscoredCounts, missing: 21 },
      dailyFeedback: [
        { utcDay: "2026-11-06", count: 7 }, { utcDay: "2026-10-31", count: 6 }, { utcDay: "2026-11-01", count: 8 },
      ],
    })));
    await page.goto("/");
    const chart = page.getByRole("img", { name: "Daily confirmed feedback volume" });
    await expect(chart).toBeVisible();
    const points = await chart.locator("circle").evaluateAll((circles) => circles.map((circle) => ({
      date: circle.querySelector("title")!.textContent!.split(":")[0], x: Number(circle.getAttribute("cx")),
    })));
    expect(points.map((point) => point.date)).toEqual(["2026-10-31", "2026-11-01", "2026-11-06"]);
    expect((points[2].x - points[1].x) / (points[1].x - points[0].x)).toBeCloseTo(5, 6);
    await page.getByText("View chart data as a table").click();
    const table = page.getByRole("table", { name: "Daily confirmed feedback, UTC" });
    await expect(table.locator("tbody tr")).toHaveCount(3);
    await expect(table.getByText("2026-11-02", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Missing dates have no inferred counts", { exact: false })).toBeVisible();
  });
});

test("review2 single UTC bucket keeps finite chart geometry", async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/overview?**", (route) => reply(route, sample({
    ...emptyOverview.data, feedbackCount: 2,
    unscoredCounts: { ...emptyOverview.data.unscoredCounts, missing: 2 },
    dailyFeedback: [{ utcDay: "2026-11-06", count: 2 }],
  })));
  await page.goto("/");
  const chart = page.getByRole("img", { name: "Daily confirmed feedback volume" });
  await expect(chart.locator("circle")).toHaveCount(1);
  await expect(chart.locator("circle")).toHaveAttribute("cx", "488");
  expect(await chart.locator("polyline").getAttribute("points")).not.toMatch(/NaN|Infinity/);
});

test("review2 malformed UTC days are withheld before plotting", async ({ page }) => {
  await mockApi(page);
  for (const utcDay of ["not-a-day", "2026-02-31", "2026-11-06T00:00:00Z"]) {
    await page.route("**/api/overview?**", (route) => reply(route, {
      ...overview, data: { ...overview.data, dailyFeedback: [{ utcDay, count: 2 }] },
    }));
    await page.goto("/");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("invalid_response");
    await expect(page.getByRole("img", { name: "Daily confirmed feedback volume" })).toHaveCount(0);
  }
});

test("review2 sync completion survives navigation while request is pending", async ({ page }) => {
  await mockApi(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let posts = 0;
  await page.route("**/api/sync", async (route) => {
    posts++;
    await gate;
    await reply(route, sync);
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.getByRole("button", { name: "Syncing…", exact: true })).toBeDisabled();
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Feed", exact: true }).click();
  await expect(page).toHaveURL(/\/feed$/);
  await expect(page.getByRole("button", { name: "Syncing…", exact: true })).toBeDisabled();
  await expect(page.getByText("Completion is not yet confirmed.", { exact: false })).toBeVisible();
  release();
  await expect(page.getByText("Job partial", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Persisted job ID")).toHaveValue(sync.data.jobId);
  await page.getByRole("link", { name: `Open observation ${rootId}`, exact: true }).click();
  await expect(page.getByText("Job partial", { exact: true })).toBeVisible();
  const statusRequest = page.waitForRequest((request) => new URL(request.url()).pathname === `/api/sync/${sync.data.jobId}`);
  await page.getByRole("button", { name: "Check job status" }).click();
  expect((await statusRequest).method()).toBe("GET");
  expect(posts).toBe(1);
});

test("review2 failed sync job ID survives a page without sync controls", async ({ page }) => {
  await mockApi(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const jobId = "synthetic-navigation-failure";
  await page.route("**/api/sync", async (route) => {
    await gate;
    await reply(route, { mode: "demo", usedSampleData: true, error: { code: "transient_upstream" }, jobId }, 502);
  });
  await page.route(`**/api/sync/${jobId}?**`, (route) => reply(route, sample({ jobId, status: "failed" }, { ...partialCoverage, jobStatus: "failed" })));
  await page.goto("/");
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "Targets", exact: true }).click();
  await expect(page.getByRole("button", { name: "Syncing…", exact: true })).toHaveCount(0);
  const failure = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/sync");
  release();
  await failure;
  await nav.getByRole("link", { name: "Feed", exact: true }).click();
  await expect(page.getByLabel("Persisted job ID")).toHaveValue(jobId);
  await expect(page.getByRole("region", { name: "Sync status", exact: true }).getByRole("alert")).toContainText("transient_upstream");
  await page.getByRole("button", { name: "Check job status" }).click();
  await expect(page.getByText("Job failed", { exact: true })).toBeVisible();
  await nav.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByText("Job failed", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Persisted job ID")).toHaveValue(jobId);
});
