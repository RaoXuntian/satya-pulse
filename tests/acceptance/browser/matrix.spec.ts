import { test, expect, banner, openAdmin, openCoverage, read, sync, scope } from "./fixtures";

test("ST17 actual four-page loading masks values until real API reads finish", async ({ start, page }) => {
  const server = await start("standard", "slow-read");
  for (const [view, endpoint] of [["/", "/api/overview"], ["/feed", "/api/posts"],
    ["/posts/100", "/api/posts/100"], ["/targets", "/api/targets"]]) {
    const response = page.waitForResponse((r) => new URL(r.url()).pathname === endpoint);
    await page.goto(`${server.origin}${view}`);
    await banner(page);
    await expect(page.locator("main [aria-busy=true]").first()).toBeVisible();
    await expect(page.getByText("0 collected", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("img", { name: "Daily confirmed feedback volume" })).toHaveCount(0);
    const result = await (await response).json();
    expect(result.mode).toBe("demo"); expect(result.usedSampleData).toBe(true);
    await expect(page.locator("main [aria-busy=true]")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "We couldn’t load this view" })).toHaveCount(0);
  }
});

test("ST17 actual four-page read errors remain errors with mode labels and no fabricated zero", async ({ start, page, request }) => {
  const server = await start("standard", "read-error");
  for (const view of ["/", "/feed", "/posts/100", "/targets"]) {
    await page.goto(`${server.origin}${view}`); await banner(page);
    await expect(page.getByRole("heading", { name: "We couldn’t load this view" })).toBeVisible();
    await expect(page.getByText("0 collected", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("article")).toHaveCount(0);
    const response = await read(request, server.origin, "/api/targets?mode=demo", 500);
    expect(response.error.code).toBe("unexpected_internal");
    expect(response.correlationId).toBeTruthy();
    expect(JSON.stringify(response)).not.toContain("synthetic_read_failure");
  }
});

test("ST17 actual Live is empty and fail-closed on all pages and all six product APIs", async ({ start, page, request }) => {
  const server = await start("standard", "", "live");
  const mutations: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST") mutations.push(r.url()); });
  for (const view of ["/", "/feed", "/posts/100", "/targets"]) {
    await page.goto(`${server.origin}${view}`); await banner(page, true);
    await expect(page.getByRole("heading", { name: "Live data unavailable" })).toBeVisible();
    await expect(page.getByText("Sample Data", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("article")).toHaveCount(0);
  }
  for (const endpoint of ["/api/targets?mode=live", `/api/overview?${scope}`, `/api/posts?${scope}`,
    `/api/posts/100?${scope}`, `/api/sync/11111111-1111-4111-8111-111111111111?${scope}`]) {
    const response = await request.get(`${server.origin}${endpoint}`);
    expect(response.status()).toBe(503);
    const result = await response.json();
    expect(result.mode).toBe("live"); expect(result.usedSampleData).toBe(false);
    expect(result.error.code).toBe("live_unavailable");
    expect(JSON.stringify(result)).not.toContain("[SYNTHETIC]");
    for (const collection of Object.values(result.data ?? {})) {
      if (Array.isArray(collection)) expect(collection).toEqual([]);
    }
    expect(result.coverage).toBeUndefined();
  }
  const denied = await server.sync();
  expect(denied.status()).toBe(503);
  expect((await denied.json() as { usedSampleData: boolean }).usedSampleData).toBe(false);
  expect(mutations).toEqual([]);
});

test("ST17 genuine empty differs from not-run masks after an actual completed empty sync", async ({ start, page, request }) => {
  const server = await start("empty");
  await page.goto(server.origin); await banner(page);
  await expect(page.getByRole("heading", { name: "Daily volume is not established" })).toBeVisible();
  await expect(page.getByText("A dash means not established", { exact: false })).toBeVisible();
  const result = await sync(server);
  expect(result.coverage.streams.every((s: { status: string }) => s.status === "complete")).toBe(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "No feedback in this interval" })).toBeVisible();
  await expect(page.getByText("No scorable samples", { exact: true })).toBeVisible();
  const overview = await read(request, server.origin, `/api/overview?${scope}`);
  expect(overview.data.feedbackCount).toBe(0);
  expect(overview.data.sentimentCounts).toEqual({ positive: 0, neutral: 0, negative: 0 });
  await page.goto(`${server.origin}/feed?filter=feedback`); await banner(page);
  await expect(page.getByRole("heading", { name: "No matching observations" })).toBeVisible();
  await page.goto(`${server.origin}/posts/100`); await banner(page);
  await expect(page.getByRole("heading", { name: "No collected thread items" })).toBeVisible();
  await expect(page.getByText("0 collected", { exact: true })).toHaveCount(2);
  await page.goto(`${server.origin}/targets`); await banner(page);
  await expect(page.getByText("Satya Nadella — SYNTHETIC DEMO", { exact: true })).toBeVisible();
});

test("ST17 real structural thread exposes unknown author missing parent depth and unavailable content", async ({ start, page, request }) => {
  const server = await start("missing-parent");
  await page.goto(`${server.origin}/posts/100`); await banner(page);
  await expect(page.getByText("Missing parent · unresolved", { exact: true })).toBeVisible();
  await expect(page.getByText("180 → 179", { exact: true })).toBeVisible();
  await expect(page.getByRole("article", { name: "Observation 113", exact: true }).getByText("Depth cap reached")).toBeVisible();
  await expect(page.getByRole("article", { name: "Observation 160", exact: true }).getByText("Identity unresolved · not confirmed feedback")).toBeVisible();
  await expect(page.getByRole("article", { name: "Observation 170", exact: true }).getByText("Content unavailable")).toBeVisible();
  const before = await read(request, server.origin, `/api/posts/100?${scope}`);
  expect(before.data.thread.find((p: { externalId: string }) => p.externalId === "170").text).toBeNull();
  expect(before.coverage.pendingAncestorCount).toBeGreaterThan(0);
  expect(before.coverage.beyondDepthCount).toBeGreaterThan(0);
  await sync(server);
  await page.reload(); await banner(page);
  await expect(page.getByText("Missing parent · unresolved", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Observation 179", exact: true })).toBeVisible();
  await expect(page.getByRole("article", { name: "Observation 113", exact: true }).getByText("Depth cap reached")).toBeVisible();
  const after = await read(request, server.origin, `/api/posts/100?${scope}`);
  expect(after.coverage.openAncestorLookupCount).toBe(0);
  expect(after.data.thread.find((p: { externalId: string }) => p.externalId === "180").attribution).toBe("in_focal");
  await openCoverage(page);
});

test("ST17 actual manual sync and persisted GET never restart and succeeded never promises full coverage", async ({ start, page, request }) => {
  const server = await start();
  const posts: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST") posts.push(new URL(r.url()).pathname); });
  await page.goto(server.origin); await banner(page);
  await expect(page.getByRole("button", { name: "Sync now", exact: true })).toHaveCount(0);
  await openAdmin(page, server.origin);
  await expect(page.getByRole("button", { name: "Sync now", exact: true })).toBeEnabled();
  expect(posts).toEqual([]);
  const response = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/sync");
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  const finished = await (await response).json();
  expect(finished.mode).toBe("demo"); expect(finished.usedSampleData).toBe(true);
  expect(finished.data.status).toBe("succeeded");
  await expect(page.getByText("Job succeeded", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Sync status", exact: true })
    .getByText("A succeeded job is not full coverage.", { exact: false })).toBeVisible();
  const persisted = await read(request, server.origin, `/api/sync/${finished.data.jobId}?${scope}`);
  expect(persisted).toEqual(finished);
  await page.getByRole("button", { name: "Check job status", exact: true }).click();
  await expect(page.getByText("Job succeeded", { exact: true })).toBeVisible();
  expect(posts).toEqual(["/api/sync"]);
  const snapshot = await read(request, server.origin, `/api/posts?${scope}`);
  await page.goto(`${server.origin}/feed`); await banner(page);
  await expect(page.getByRole("article", { name: "Observation 500", exact: true })).toBeVisible();
  expect(await read(request, server.origin, `/api/posts?${scope}`)).toEqual(snapshot);
  expect(posts).toEqual(["/api/sync"]);
});

test("ST17 permission partial stays partial in UI API and persisted job", async ({ start, page, request }) => {
  const server = await start("partial");
  await openAdmin(page, server.origin);
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.getByText("Job partial", { exact: true })).toBeVisible();
  await expect(page.getByText("Job succeeded", { exact: true })).toHaveCount(0);
  await expect(page.getByText("permission denied", { exact: true }).first()).toBeVisible();
  const id = await page.getByRole("textbox", { name: "Persisted job ID" }).inputValue();
  const result = await read(request, server.origin, `/api/sync/${id}?${scope}`);
  expect(result.data.status).toBe("partial");
  expect(result.coverage.streams.some((s: { stream: string; status: string }) => s.stream === "mentions" && s.status === "failed")).toBe(true);
  await page.getByRole("button", { name: "Check job status", exact: true }).click();
  await expect(page.getByText("Job partial", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close status" }).click();
  await page.goto(server.origin);
  await openCoverage(page);
  await expect(page.getByText("Collection issue: permission denied", { exact: true })).toBeVisible();
});

test("ST17 truncated real pagination retains token and resumes without UI success laundering", async ({ start, page, request }) => {
  const server = await start("pagination");
  const first = await sync(server, "partial");
  const open = first.coverage.streams.find((s: { truncated: boolean }) => s.truncated);
  expect(open).toBeTruthy(); expect(open?.windowId).toBeTruthy();
  await page.goto(`${server.origin}/posts/100`); await banner(page);
  await openCoverage(page);
  await expect(page.getByRole("cell", { name: /truncated/ }).first()).toBeVisible();
  const second = await sync(server);
  const resumed = second.coverage.streams.find((s: { stream: string }) => s.stream === open?.stream);
  expect(resumed?.status).toBe("complete"); expect(resumed?.truncated).toBe(false);
  expect(resumed?.completedThrough?.value).toBeTruthy();
  expect((await read(request, server.origin, `/api/sync/${first.data.jobId}?${scope}`)).data.status).toBe("partial");
});

test("ST17 unknown identity remains outside real feedback sentiment themes and UTC volume", async ({ start, page, request }) => {
  const server = await start("unknown-identity");
  await sync(server);
  const filter = "&search=Unidentified";
  const overview = await read(request, server.origin, `/api/overview?${scope}${filter}`);
  const unknown = await read(request, server.origin, `/api/posts?${scope}&filter=unknown_identity${filter}`);
  expect(overview.data.feedbackCount).toBe(0); expect(overview.data.unknownIdentityCount).toBe(1);
  expect(overview.data.dailyFeedback).toEqual([]); expect(overview.data.themeCounts).toEqual({});
  expect(Object.values(overview.data.unscoredCounts).every((count) => count === 0)).toBe(true);
  expect(unknown.data.posts).toHaveLength(1);
  expect(unknown.data.posts[0].effectiveAnalysis).not.toBeNull();
  await page.goto(`${server.origin}/feed?filter=unknown_identity`); await banner(page);
  await expect(page.getByRole("article", { name: "Observation 160", exact: true }).getByText("Unknown author identity", { exact: true })).toBeVisible();
  await page.goto(`${server.origin}/feed?filter=feedback`); await banner(page);
  await expect(page.getByRole("heading", { name: "Confirmed other-user feedback" })).toBeVisible();
  await expect(page.getByRole("article", { name: "Observation 160", exact: true })).toHaveCount(0);
});

for (const identity of ["other", "target"]) {
  test(`ST17 real identity enrichment to ${identity} refreshes Feed Overview Detail consistently`, async ({ start, page, request }) => {
    const server = await start(`identity-${identity}`);
    const before = await read(request, server.origin, `/api/posts?${scope}&filter=unknown_identity`);
    const old = before.data.posts.find((p: { externalId: string }) => p.externalId === "160");
    expect(old.authorIdentity).toBe("unknown");
    await page.goto(`${server.origin}/feed?filter=unknown_identity`); await banner(page);
    await expect(page.getByRole("article", { name: "Observation 160", exact: true })).toBeVisible();
    await openAdmin(page, server.origin);
    await page.getByRole("button", { name: "Sync now", exact: true }).click();
    await expect(page.getByText("Job succeeded", { exact: true })).toBeVisible();
    await page.goto(`${server.origin}/feed?filter=unknown_identity`); await banner(page);
    await expect(page.getByRole("article", { name: "Observation 160", exact: true })).toHaveCount(0);
    const overview = await read(request, server.origin, `/api/overview?${scope}&search=Unidentified`);
    expect(overview.data.unknownIdentityCount).toBe(0);
    expect(overview.data.feedbackCount).toBe(identity === "other" ? 1 : 0);
    expect(overview.data.authoredCount).toBe(identity === "target" ? 1 : 0);
    const detail = await read(request, server.origin, `/api/posts/100?${scope}`);
    const item = detail.data.thread.find((p: { externalId: string }) => p.externalId === "160");
    expect(item.id).toBe(old.id); expect(item.text).toBe(old.text);
    expect(item.authorIdentity).toBe(identity); expect(detail.data.unknownIdentityCount).toBe(0);
    await page.goto(`${server.origin}/posts/100`); await banner(page);
    await expect(page.getByRole("article", { name: "Observation 160", exact: true })
      .getByRole("heading", { name: identity === "other" ? "Other author" : "Target account" })).toBeVisible();
    await page.goto(`${server.origin}/feed?filter=${identity === "other" ? "feedback" : "authored"}`); await banner(page);
    await expect(page.getByRole("article", { name: "Observation 160", exact: true })).toBeVisible();
  });
}

test("ST17 real unavailable observation removes previously displayed body from Feed and Detail", async ({ start, page, request }) => {
  const server = await start("unavailable");
  await page.goto(`${server.origin}/posts/150`); await banner(page);
  await expect(page.getByText("[SYNTHETIC] Great cloud innovation!", { exact: true })).toBeVisible();
  await sync(server);
  for (const view of ["/posts/150", "/feed?filter=withheld"]) {
    await page.goto(`${server.origin}${view}`); await banner(page);
    await expect(page.getByRole("article", { name: "Observation 150", exact: true }).getByText("Content unavailable")).toBeVisible();
    await expect(page.getByText("[SYNTHETIC] Great cloud innovation!", { exact: true })).toHaveCount(0);
  }
  const result = await read(request, server.origin, `/api/posts/150?${scope}`);
  expect(result.data.post.text).toBeNull(); expect(result.data.post.effectiveAnalysis).toBeNull();
});

test("ST17 real backlog shows partial debt and bounded browser pages with distinct statistics", async ({ start, page, request }) => {
  const server = await start("backlog");
  const result = await sync(server, "partial");
  expect(result.coverage.analysisBacklogCount).toBeGreaterThan(0);
  const overview = await read(request, server.origin, `/api/overview?${scope}`);
  const feedback: { id: string; authorIdentity: string }[] = [];
  let cursor: string | null = null;
  const cursors = new Set<string>();
  do {
    const value = await read(request, server.origin, `/api/posts?${scope}&filter=feedback&pageSize=20${cursor ? `&cursor=${cursor}` : ""}`);
    expect(value.data.posts.length).toBeLessThanOrEqual(20);
    feedback.push(...value.data.posts);
    cursor = value.nextCursor;
    if (cursor) { expect(cursors.has(cursor)).toBe(false); cursors.add(cursor); }
  } while (cursor);
  expect(new Set(feedback.map((p) => p.id)).size).toBe(feedback.length);
  expect(feedback.every((p) => p.authorIdentity === "other")).toBe(true);
  expect(overview.data.feedbackCount).toBe(feedback.length);
  expect([...Object.values(overview.data.sentimentCounts), ...Object.values(overview.data.unscoredCounts)]
    .reduce<number>((sum, count) => sum + (count as number), 0)).toBe(feedback.length);
  await page.goto(`${server.origin}/feed`); await banner(page);
  await expect(page.getByRole("article")).toHaveCount(20);
  const firstIds = await page.getByRole("article").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label")));
  await page.getByRole("link", { name: /Next page/ }).click();
  await expect(page.getByRole("article").first()).not.toHaveAttribute("aria-label", firstIds[0]!);
  await expect(page.getByRole("article")).toHaveCount(20);
  const nextIds = await page.getByRole("article").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label")));
  expect(nextIds.some((id) => firstIds.includes(id))).toBe(false);
  await openCoverage(page);
  await expect(page.getByText("Collection issue: analysis backlog", { exact: true })).toBeVisible();
  const firstThread = await read(request, server.origin, `/api/posts/100?${scope}&pageSize=20`);
  expect(firstThread.data.thread).toHaveLength(20);
  expect(firstThread.nextCursor).toBeTruthy();
  const nextThread = await read(request, server.origin,
    `/api/posts/100?${scope}&pageSize=20&cursor=${firstThread.nextCursor}`);
  expect(nextThread.data.thread).toHaveLength(20);
  const threadIds = new Set(firstThread.data.thread.map((p: { id: string }) => p.id));
  expect(nextThread.data.thread.some((p: { id: string }) => threadIds.has(p.id))).toBe(false);
  await page.goto(`${server.origin}/posts/100`); await banner(page);
  const thread = page.getByRole("list", { name: "Focal thread observations", exact: true });
  await expect(thread.getByRole("article")).toHaveCount(20);
  await page.getByRole("link", { name: /Next page/ }).click();
  await expect(thread.getByRole("article")).toHaveCount(20);
  await expect(thread.getByRole("article").first()).toHaveAttribute("aria-label", `Observation ${nextThread.data.thread[0].externalId}`);
});

test("ST17 synthetic deadline is an explicit failed job not a success or measured host limit", async ({ start, page, request }) => {
  const server = await start("standard", "deadline");
  await openAdmin(page, server.origin);
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.getByText("Job succeeded", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Persisted job ID" })).not.toHaveValue("");
  const id = await page.getByRole("textbox", { name: "Persisted job ID" }).inputValue();
  const job = await read(request, server.origin, `/api/sync/${id}?${scope}`);
  expect(job.data.status).toBe("failed");
  expect(job.coverage.errors.some((e: { code: string }) => e.code === "deadline_exceeded")).toBe(true);
  expect(job.coverage.analysisBacklogCount).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Check job status", exact: true }).click();
  await expect(page.getByText("Job failed", { exact: true })).toBeVisible();
});
