import { existsSync, mkdirSync, readFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { chromium, type BrowserContext, type Cookie, type Page, type Response as PwResponse } from "@playwright/test";

function parseArgs(argv: readonly string[]): { port: number; headed: boolean; profileDir: string } {
  let port = Number(process.env.XHS_MCP_PORT ?? "18060") || 18060;
  let headed = false;
  let profileDir = path.resolve(process.cwd(), ".tools/xhs-browser-profile");

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--port" && next) {
      port = Number(next) || port;
      i++;
    } else if (arg === "--headed") {
      headed = true;
    } else if (arg === "--profile-dir" && next) {
      profileDir = path.resolve(process.cwd(), next);
      i++;
    } else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: npm run xhs:mcp -- [options]
  --port <N>             Listen port on 127.0.0.1 (default: 18060)
  --headed               Run browser with a visible window (useful for manual verification)
  --profile-dir <path>   Persistent browser profile directory (default: .tools/xhs-browser-profile)`);
      process.exit(0);
    }
  }
  return { port, headed, profileDir };
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isVerificationPage(url: string): boolean {
  return /captcha|website-login\/error|sec\/verify/i.test(url);
}

class PlaywrightXhsBridge {
  private readonly headed: boolean;
  private readonly profileDir: string;
  private readonly storageStatePath: string;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private mutex: Promise<void> = Promise.resolve();
  private loginWatchTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: { headed: boolean; profileDir: string }) {
    this.headed = options.headed;
    this.profileDir = options.profileDir;
    this.storageStatePath = path.resolve(path.dirname(options.profileDir), "xhs-storage-state.json");
  }

  private stopLoginWatcher(): void {
    if (this.loginWatchTimer) {
      clearInterval(this.loginWatchTimer);
      this.loginWatchTimer = null;
    }
  }

  private async saveStorageState(): Promise<void> {
    if (!this.context) return;
    try {
      mkdirSync(path.dirname(this.storageStatePath), { recursive: true });
      await this.context.storageState({ path: this.storageStatePath });
      console.log(`[xhs-mcp] Persisted storageState to ${this.storageStatePath}`);
    } catch (err) {
      console.warn(
        `[xhs-mcp] Failed to save storageState: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private startLoginWatcher(durationMs = 300_000): void {
    this.stopLoginWatcher();
    const deadline = Date.now() + durationMs;
    this.loginWatchTimer = setInterval(() => {
      if (Date.now() > deadline || !this.page || this.page.isClosed()) {
        this.stopLoginWatcher();
        return;
      }
      void this.readLoginState(this.page)
        .then(async (state) => {
          if (state.is_logged_in) {
            console.log(`[xhs-mcp] QR login confirmed (${state.nickname ?? state.user_id ?? "ok"})!`);
            await this.saveStorageState();
            this.stopLoginWatcher();
          }
        })
        .catch(() => {
          // Ignore transient navigation errors while polling
        });
    }, 2000);
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.mutex;
    let release!: () => void;
    this.mutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private async ensurePage(): Promise<Page> {
    if (this.context && this.page && !this.page.isClosed()) {
      return this.page;
    }

    mkdirSync(this.profileDir, { recursive: true });
    const bundledChrome = path.join(
      process.env.LOCALAPPDATA ?? "",
      "xiaohongshu-mcp",
      "browser",
      "150.0.7871.186",
      "browser",
      "chrome.exe",
    );

    const commonOpts = {
      headless: !this.headed,
      viewport: { width: 1280, height: 860 },
      locale: "zh-CN",
      args: [
        "--disable-blink-features=AutomationControlled",
        "--no-first-run",
        "--no-default-browser-check",
      ],
    };

    const attempts: (() => Promise<BrowserContext>)[] = [];
    if (bundledChrome && existsSync(bundledChrome)) {
      attempts.push(() =>
        chromium.launchPersistentContext(this.profileDir, {
          ...commonOpts,
          executablePath: bundledChrome,
        }),
      );
    }
    attempts.push(() =>
      chromium.launchPersistentContext(this.profileDir, {
        ...commonOpts,
        channel: "msedge",
      }),
    );
    attempts.push(() =>
      chromium.launchPersistentContext(this.profileDir, {
        ...commonOpts,
        channel: "chrome",
      }),
    );

    let lastErr: unknown;
    for (const attempt of attempts) {
      try {
        this.context = await attempt();
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!this.context) {
      throw new Error(
        `Failed to launch browser (bundled Chrome / Edge / Chrome): ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
      );
    }

    if (existsSync(this.storageStatePath)) {
      try {
        const raw = JSON.parse(readFileSync(this.storageStatePath, "utf8")) as {
          cookies?: Cookie[];
        };
        if (Array.isArray(raw.cookies) && raw.cookies.length > 0) {
          await this.context.addCookies(raw.cookies);
          console.log(`[xhs-mcp] Restored ${raw.cookies.length} cookie(s) from ${this.storageStatePath}`);
        }
      } catch (err) {
        console.warn(
          `[xhs-mcp] Could not restore storageState: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const existing = this.context.pages();
    this.page = existing[0] ?? (await this.context.newPage());
    this.page.setDefaultTimeout(15_000);
    if (this.headed) {
      await this.page.bringToFront().catch(() => {});
    }
    return this.page;
  }

  private async readLoginState(page: Page): Promise<{
    is_logged_in: boolean;
    user_id: string | null;
    nickname: string | null;
  }> {
    const evaluated = await page.evaluate(() => {
      const unwrap = (v: unknown): unknown => {
        if (!v || typeof v !== "object") return v;
        const rec = v as Record<string, unknown>;
        if (rec.value !== undefined) return rec.value;
        if (rec._value !== undefined) return rec._value;
        return v;
      };

      const hasProfileLink = Boolean(
        document.querySelector('a[href*="/user/profile/"], .main-container .user .link-wrapper'),
      );
      const loginModalEl = document.querySelector(".login-container") as HTMLElement | null;
      const loginModalVisible = Boolean(loginModalEl && loginModalEl.offsetParent !== null);
      const searchInput = document.querySelector(
        "#search-input, input.search-input",
      ) as HTMLInputElement | null;
      const hasGuestSearchPlaceholder = Boolean(
        searchInput?.placeholder && /登录探索更多内容|Log\s*in\s*to\s*explore/i.test(searchInput.placeholder),
      );

      const state = (window as unknown as { __INITIAL_STATE__?: Record<string, unknown> }).__INITIAL_STATE__;
      const userSlice = state?.user as Record<string, unknown> | undefined;
      const userInfo = unwrap(userSlice?.userInfo) as Record<string, unknown> | undefined;
      const rawUserId = userInfo?.userId ?? userInfo?.user_id ?? null;
      const rawNickname = userInfo?.nickname ?? userInfo?.nickName ?? userInfo?.nick_name ?? null;
      const hasNickname = typeof rawNickname === "string" && rawNickname.trim().length > 0;

      const hasLoginBtn = Array.from(
        document.querySelectorAll("#login-btn, .side-bar button, button"),
      ).some(
        (el) =>
          /^(登录|Log\s*in)$/i.test((el.textContent || "").trim()) &&
          (el as HTMLElement).offsetParent !== null,
      );

      const isLoggedIn =
        !loginModalVisible &&
        !hasGuestSearchPlaceholder &&
        !hasLoginBtn &&
        (hasProfileLink || hasNickname);
      return {
        is_logged_in: isLoggedIn,
        user_id: typeof rawUserId === "string" && rawUserId.length > 0 ? rawUserId : null,
        nickname: hasNickname ? (rawNickname as string).trim() : null,
      };
    });
    return evaluated;
  }

  private getActiveOrigin(page: Page): string {
    const url = page.url();
    if (/^https?:\/\/[^/]*rednote\.com\b/i.test(url)) {
      return "https://www.rednote.com";
    }
    if (/^https?:\/\/[^/]*xiaohongshu\.com\b/i.test(url)) {
      return "https://www.xiaohongshu.com";
    }
    return "https://www.xiaohongshu.com";
  }

  async getDebugInfo(): Promise<{ statusCode: number; body: Record<string, unknown> }> {
    return this.withLock(async () => {
      const page = await this.ensurePage();
      const loginState = await this.readLoginState(page).catch(() => ({
        is_logged_in: false,
        user_id: null,
        nickname: null,
      }));
      const domHints = await page.evaluate(() => {
        const inputs = Array.from(document.querySelectorAll("input")).map((el) => ({
          id: el.id,
          cls: el.className,
          placeholder: el.placeholder,
          visible: el.offsetParent !== null,
        }));
        const noteCards = document.querySelectorAll("section.note-item, [class*='note-item']").length;
        const bodyText = (document.body?.innerText ?? "").slice(0, 400);
        return { inputs, noteCards, bodyText };
      }).catch(() => null);
      const cookies = this.context
        ? await this.context
            .cookies(["https://www.xiaohongshu.com", "https://www.rednote.com"])
            .catch(() => [])
        : [];
      return {
        statusCode: 200,
        body: {
          success: true,
          data: {
            url: page.url(),
            loginState,
            domHints,
            cookieNames: Array.from(new Set(cookies.map((c) => c.name))),
          },
        },
      };
    });
  }

  async captureScreenshot(outPath: string): Promise<{ statusCode: number; body: Record<string, unknown> }> {
    return this.withLock(async () => {
      const page = await this.ensurePage();
      mkdirSync(path.dirname(outPath), { recursive: true });
      await page.screenshot({ path: outPath, type: "png" });
      return { statusCode: 200, body: { success: true, path: outPath, url: page.url() } };
    });
  }

  async openInteractiveLogin(): Promise<{
    statusCode: number;
    body: Record<string, unknown>;
  }> {
    return this.withLock(async () => {
      const page = await this.ensurePage();
      await page.goto(
        "https://www.xiaohongshu.com/search_result/?keyword=Microsoft&source=web_explore_feed&type=51",
        { waitUntil: "domcontentloaded", timeout: 25_000 },
      );
      await page.bringToFront().catch(() => {});
      await sleep(1800);

      const state = await this.readLoginState(page);
      if (state.is_logged_in) {
        await this.saveStorageState();
        return { statusCode: 200, body: { success: true, data: state } };
      }

      const loginVisible = await page.locator(".login-container").first().isVisible().catch(() => false);
      if (!loginVisible) {
        const trigger = page.locator('#login-btn, button:has-text("登录"), .side-bar button:has-text("登录")').first();
        if (await trigger.isVisible().catch(() => false)) {
          await trigger.click().catch(() => {});
        }
      }

      this.startLoginWatcher(600_000);
      return { statusCode: 200, body: { success: true, data: state } };
    });
  }

  async checkLoginStatus(): Promise<{
    statusCode: number;
    body: Record<string, unknown>;
  }> {
    return this.withLock(async () => {
      const page = await this.ensurePage();
      const onXhs = /^https?:\/\/[^/]*(xiaohongshu|rednote)\.com\b/i.test(page.url());
      if (onXhs) {
        const current = await this.readLoginState(page).catch(() => null);
        if (current?.is_logged_in) {
          await this.saveStorageState();
          return { statusCode: 200, body: { success: true, data: current } };
        }
      }

      await page.goto(
        "https://www.xiaohongshu.com/search_result/?keyword=Microsoft&source=web_explore_feed&type=51",
        { waitUntil: "domcontentloaded", timeout: 25_000 },
      );
      await sleep(1800);
      if (isVerificationPage(page.url())) {
        return {
          statusCode: 429,
          body: {
            success: false,
            error: "Xiaohongshu requested verification; please complete verification manually in --headed mode.",
          },
        };
      }
      const state = await this.readLoginState(page);
      if (state.is_logged_in) {
        await this.saveStorageState();
      }
      return {
        statusCode: 200,
        body: { success: true, data: state },
      };
    });
  }

  async getLoginQrcode(): Promise<{
    statusCode: number;
    body: Record<string, unknown>;
  }> {
    return this.withLock(async () => {
      const page = await this.ensurePage();
      await page.goto(
        "https://www.xiaohongshu.com/search_result/?keyword=Microsoft&source=web_explore_feed&type=51",
        { waitUntil: "domcontentloaded", timeout: 25_000 },
      );
      await sleep(2000);

      if (isVerificationPage(page.url())) {
        return {
          statusCode: 429,
          body: {
            success: false,
            error: "Xiaohongshu requested verification; please complete verification manually in --headed mode.",
          },
        };
      }

      const initialState = await this.readLoginState(page);
      if (initialState.is_logged_in) {
        await this.saveStorageState();
        return {
          statusCode: 200,
          body: {
            success: true,
            data: { is_logged_in: true, timeout: "300", img: null },
          },
        };
      }

      // Open login modal if it did not pop up automatically
      const loginVisible = await page.locator(".login-container").first().isVisible().catch(() => false);
      if (!loginVisible) {
        const trigger = page.locator('#login-btn, button:has-text("登录"), .side-bar button:has-text("登录")').first();
        if (await trigger.isVisible().catch(() => false)) {
          await trigger.click().catch(() => {});
          await sleep(1500);
        }
      }

      // RedNote / overseas modal shows SSO buttons first — click "使用手机号或扫码登录" to reveal the QR code
      const qrEntry = page.locator('button:has-text("使用手机号或扫码登录"), :text-is("使用手机号或扫码登录"), :text-is("扫码登录")').first();
      if (await qrEntry.isVisible({ timeout: 2500 }).catch(() => false)) {
        await qrEntry.click().catch(() => {});
        await sleep(1500);
      }

      const candidates = [
        ".login-container img.qrcode-img",
        'img.qrcode-img',
        '.login-container img[src^="data:image"]',
        'img[src^="data:image"]',
        ".login-container .qrcode-box",
        ".qrcode-box",
        ".login-container",
      ];

      let chosen = null as ReturnType<Page["locator"]> | null;
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline && !chosen) {
        for (const selector of candidates) {
          const loc = page.locator(selector).first();
          if (await loc.isVisible().catch(() => false)) {
            const box = await loc.boundingBox().catch(() => null);
            if (box && box.width >= 60 && box.height >= 60) {
              chosen = loc;
              break;
            }
          }
        }
        if (!chosen) await sleep(500);
      }

      if (!chosen) {
        const shot = await page.screenshot({ type: "png" });
        return {
          statusCode: 200,
          body: {
            success: true,
            data: {
              is_logged_in: false,
              timeout: "300",
              img: `data:image/png;base64,${shot.toString("base64")}`,
            },
          },
        };
      }

      const tagName = await chosen.evaluate((el) => el.tagName.toLowerCase()).catch(() => "");
      if (tagName === "img") {
        const src = await chosen.getAttribute("src").catch(() => null);
        if (src && src.startsWith("data:image/")) {
          this.startLoginWatcher(300_000);
          return {
            statusCode: 200,
            body: {
              success: true,
              data: { is_logged_in: false, timeout: "300", img: src },
            },
          };
        }
      }

      const buf = await chosen.screenshot({ type: "png" });
      this.startLoginWatcher(300_000);
      return {
        statusCode: 200,
        body: {
          success: true,
          data: {
            is_logged_in: false,
            timeout: "300",
            img: `data:image/png;base64,${buf.toString("base64")}`,
          },
        },
      };
    });
  }

  async searchFeeds(
    keyword: string,
    filters?: { sort_by?: string; publish_time?: string; note_type?: string },
  ): Promise<{ statusCode: number; body: Record<string, unknown> }> {
    return this.withLock(async () => {
      const page = await this.ensurePage();
      let capturedItems: unknown[] = [];

      const onResponse = async (res: PwResponse) => {
        try {
          const url = res.url();
          if (url.includes("/search/notes") || url.includes("/search/recommend")) {
            const status = res.status();
            const json = (await res.json()) as {
              code?: number;
              msg?: string;
              data?: { items?: unknown[] };
            };
            const count = Array.isArray(json?.data?.items) ? json.data.items.length : 0;
            console.log(
              `[xhs-mcp] XHR ${new URL(url).pathname} status=${status} code=${json?.code ?? "?"} msg="${json?.msg ?? ""}" items=${count}`,
            );
            if (url.includes("/search/notes") && status === 200 && count > 0) {
              capturedItems = json.data!.items!;
            }
          } else if (url.includes("/api/sns/") && res.status() !== 200) {
            console.log(`[xhs-mcp] XHR non-200 ${url} -> ${res.status()}`);
          }
        } catch {
          // Ignore non-JSON or aborted responses
        }
      };

      page.on("response", onResponse);
      try {
        const origin = this.getActiveOrigin(page);
        // Only reuse #search-input when already on /search_result for the exact same keyword;
        // switching keywords via SPA input risks reading stale cards/state from the previous keyword.
        let usedSpaInput = false;
        let sameKeywordOnSearchPage = false;
        try {
          const parsedUrl = new URL(page.url());
          sameKeywordOnSearchPage =
            /^https?:\/\/[^/]*(xiaohongshu|rednote)\.com$/i.test(parsedUrl.origin) &&
            parsedUrl.pathname.startsWith("/search_result") &&
            parsedUrl.searchParams.get("keyword") === keyword;
        } catch {
          sameKeywordOnSearchPage = false;
        }
        if (sameKeywordOnSearchPage) {
          const input = page.locator("#search-input, input.search-input").first();
          if (await input.isVisible({ timeout: 2500 }).catch(() => false)) {
            try {
              await input.click();
              await input.fill(keyword);
              await input.press("Enter");
              usedSpaInput = true;
            } catch {
              usedSpaInput = false;
            }
          }
        }

        if (!usedSpaInput) {
          const searchUrl = `${origin}/search_result/?keyword=${encodeURIComponent(keyword)}&source=web_explore_feed&type=51`;
          try {
            await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });
          } catch (navErr) {
            const msg = navErr instanceof Error ? navErr.message : String(navErr);
            if (!/interrupted by another navigation/i.test(msg)) {
              throw navErr;
            }
            await page.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {});
          }
        }
        console.log(
          `[xhs-mcp] search "${keyword}" (${usedSpaInput ? "SPA input" : `goto ${origin}`}) url: ${page.url()}`,
        );

        const deadline = Date.now() + 18_000;
        const fallbackUnlockAt = Date.now() + 3_500;
        while (Date.now() < deadline) {
          if (isVerificationPage(page.url())) {
            return {
              statusCode: 429,
              body: {
                success: false,
                error: "Xiaohongshu requested verification; please complete verification manually in --headed mode.",
              },
            };
          }
          if (capturedItems.length > 0) break;

          // Wait exclusively for the live /search/notes XHR before falling back to
          // __INITIAL_STATE__ or DOM cards so rich metadata (publish_time, counts) is preferred.
          if (Date.now() < fallbackUnlockAt) {
            await sleep(250);
            continue;
          }

          let stateItems: unknown[] = [];
          try {
            stateItems = await page.evaluate(() => {
              try {
                const unwrap = (v: unknown): unknown => {
                  if (!v || typeof v !== "object") return v;
                  const rec = v as Record<string, unknown>;
                  if (rec.value !== undefined) return rec.value;
                  if (rec._value !== undefined) return rec._value;
                  return v;
                };
                const st = (window as unknown as { __INITIAL_STATE__?: Record<string, unknown> }).__INITIAL_STATE__;
                const search = st?.search as Record<string, unknown> | undefined;
                const feeds = unwrap(search?.feeds);
                if (Array.isArray(feeds) && feeds.length > 0) {
                  return JSON.parse(JSON.stringify(feeds)) as unknown[];
                }
                return [];
              } catch {
                return [];
              }
            });
          } catch {
            // Execution context may briefly reset during Xiaohongshu redirects; retry on next tick.
            await sleep(400);
            continue;
          }
          if (Array.isArray(stateItems) && stateItems.length > 0) {
            capturedItems = stateItems;
            break;
          }

          // 3rd fallback: scrape visible DOM note cards (section.note-item) with xsec_token links.
          let domItems: unknown[] = [];
          try {
            domItems = await page.evaluate(() => {
              const cards = Array.from(document.querySelectorAll("section.note-item"));
              const out: Record<string, unknown>[] = [];
              for (const card of cards) {
                const anchor = (
                  card.querySelector('a[href*="xsec_token="]') ??
                  card.querySelector('a[href*="/search_result/"], a[href*="/explore/"]')
                ) as HTMLAnchorElement | null;
                if (!anchor?.href) continue;
                let parsed: URL;
                try {
                  parsed = new URL(anchor.href, location.origin);
                } catch {
                  continue;
                }
                const idMatch = /\/([0-9a-f]{24})(?:[/?#]|$)/i.exec(parsed.pathname);
                if (!idMatch) continue;
                const id = idMatch[1];
                const xsecToken = parsed.searchParams.get("xsec_token") ?? "";
                const titleEl = card.querySelector(".title span, .title");
                const displayTitle = (titleEl?.textContent ?? "").trim();
                const authorEl = card.querySelector(".author-wrapper a, .author a") as HTMLAnchorElement | null;
                let userId = "";
                if (authorEl?.href) {
                  const uMatch = /\/user\/profile\/([^/?#]+)/i.exec(authorEl.href);
                  if (uMatch) userId = uMatch[1];
                }
                const nickname = (
                  card.querySelector(".author-wrapper .name, .author .name, .name")?.textContent ?? ""
                ).trim();
                const likedCount = (
                  card.querySelector(".like-wrapper .count, .count")?.textContent ?? ""
                ).trim();
                out.push({
                  id,
                  xsec_token: xsecToken,
                  noteCard: {
                    displayTitle,
                    user: { userId, nickname },
                    interactInfo: { likedCount },
                  },
                });
              }
              return out;
            });
          } catch {
            domItems = [];
          }
          if (Array.isArray(domItems) && domItems.length > 0) {
            capturedItems = domItems;
            console.log(`[xhs-mcp] search "${keyword}" extracted ${domItems.length} DOM note cards`);
            break;
          }
          await sleep(400);
        }
        console.log(`[xhs-mcp] search "${keyword}" captured ${capturedItems.length} initial items`);

        const wantSort = Boolean(filters?.sort_by && filters.sort_by !== "综合");
        const wantTime = Boolean(filters?.publish_time && filters.publish_time !== "不限");
        if (wantSort || wantTime) {
          const prevCount = capturedItems;
          let refreshedItems: unknown[] = [];
          const prevListener = onResponse;
          page.off("response", prevListener);
          const filterListener = async (res: PwResponse) => {
            try {
              if (
                res.url().includes("/search/notes") &&
                res.status() === 200
              ) {
                const json = (await res.json()) as { data?: { items?: unknown[] } };
                if (Array.isArray(json?.data?.items)) {
                  refreshedItems = json.data.items;
                }
              }
            } catch {
              // ignore
            }
          };
          page.on("response", filterListener);
          try {
            const filterBtn = page.locator("div.filter, .filter-box, button:has-text('筛选')").first();
            if (await filterBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
              await filterBtn.hover().catch(() => {});
              await sleep(500);
              if (wantSort && filters?.sort_by) {
                const opt = page.locator(`.filter-panel :text-is("${filters.sort_by}"), .tags :text-is("${filters.sort_by}")`).first();
                if (await opt.isVisible({ timeout: 2000 }).catch(() => false)) {
                  await opt.click().catch(() => {});
                  await sleep(1000);
                }
              }
              if (wantTime && filters?.publish_time) {
                const opt = page.locator(`.filter-panel :text-is("${filters.publish_time}"), .tags :text-is("${filters.publish_time}")`).first();
                if (await opt.isVisible({ timeout: 2000 }).catch(() => false)) {
                  await opt.click().catch(() => {});
                  await sleep(1200);
                }
              }
            }
            const waitEnd = Date.now() + 2500;
            while (Date.now() < waitEnd && refreshedItems.length === 0) {
              await sleep(300);
            }
            capturedItems = refreshedItems.length > 0 ? refreshedItems : prevCount;
          } finally {
            page.off("response", filterListener);
          }
        }

        return {
          statusCode: 200,
          body: { success: true, data: capturedItems },
        };
      } finally {
        page.off("response", onResponse);
      }
    });
  }

  async getFeedDetail(
    feedId: string,
    xsecToken: string,
    loadAllComments: boolean,
  ): Promise<{ statusCode: number; body: Record<string, unknown> }> {
    return this.withLock(async () => {
      const page = await this.ensurePage();
      let capturedNote: Record<string, unknown> | null = null;
      const commentMap = new Map<string, Record<string, unknown>>();

      const addComments = (list: unknown) => {
        if (!Array.isArray(list)) return;
        for (const item of list) {
          if (item && typeof item === "object") {
            const rec = item as Record<string, unknown>;
            const id = typeof rec.id === "string" ? rec.id : null;
            if (id) commentMap.set(id, rec);
          }
        }
      };

      const onResponse = async (res: PwResponse) => {
        try {
          if (res.status() !== 200) return;
          if (res.url().includes("/api/sns/web/v1/feed")) {
            const json = (await res.json()) as {
              data?: { items?: { note_card?: Record<string, unknown> }[] };
            };
            const firstCard = json?.data?.items?.[0]?.note_card;
            if (firstCard && typeof firstCard === "object") {
              capturedNote = firstCard;
            }
          } else if (res.url().includes("/api/sns/web/v2/comment/page")) {
            const json = (await res.json()) as { data?: { comments?: unknown[] } };
            addComments(json?.data?.comments);
          }
        } catch {
          // ignore
        }
      };

      page.on("response", onResponse);
      try {
        const origin = this.getActiveOrigin(page);
        const detailUrl = `${origin}/explore/${encodeURIComponent(feedId)}?xsec_token=${encodeURIComponent(xsecToken)}&xsec_source=pc_search`;
        try {
          await page.goto(detailUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });
        } catch (navErr) {
          const msg = navErr instanceof Error ? navErr.message : String(navErr);
          if (!/interrupted by another navigation/i.test(msg)) {
            throw navErr;
          }
          await page.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {});
        }

        const deadline = Date.now() + 15_000;
        while (Date.now() < deadline) {
          if (isVerificationPage(page.url())) {
            return {
              statusCode: 429,
              body: {
                success: false,
                error: "Xiaohongshu requested verification; please complete verification manually in --headed mode.",
              },
            };
          }
          if (capturedNote) break;

          let stateDetail: Record<string, unknown> | null = null;
          try {
            stateDetail = await page.evaluate((id: string) => {
              try {
                const unwrap = (v: unknown): unknown => {
                  if (!v || typeof v !== "object") return v;
                  const rec = v as Record<string, unknown>;
                  if (rec.value !== undefined) return rec.value;
                  if (rec._value !== undefined) return rec._value;
                  return v;
                };
                const st = (window as unknown as { __INITIAL_STATE__?: Record<string, unknown> }).__INITIAL_STATE__;
                const noteSlice = st?.note as Record<string, unknown> | undefined;
                const detailMap = unwrap(noteSlice?.noteDetailMap) as Record<string, unknown> | undefined;
                const entry = detailMap?.[id] as Record<string, unknown> | undefined;
                if (!entry) return null;
                return JSON.parse(JSON.stringify(entry)) as Record<string, unknown>;
              } catch {
                return null;
              }
            }, feedId);
          } catch {
            await sleep(400);
            continue;
          }

          if (stateDetail && stateDetail.note) {
            capturedNote = stateDetail.note as Record<string, unknown>;
            const stateComments = stateDetail.comments as { list?: unknown[] } | undefined;
            addComments(stateComments?.list);
            break;
          }
          await sleep(400);
        }

        if (loadAllComments) {
          for (let i = 0; i < 2; i++) {
            await page.evaluate(() => {
              const scroller =
                document.querySelector(".note-scroller") ??
                document.querySelector(".comments-container") ??
                document.scrollingElement;
              if (scroller) scroller.scrollTop = scroller.scrollHeight;
            }).catch(() => {});
            await sleep(800);
          }
          if (commentMap.size === 0) {
            const commentWaitEnd = Date.now() + 2500;
            while (Date.now() < commentWaitEnd && commentMap.size === 0) {
              await sleep(300);
            }
          }
          if (commentMap.size === 0) {
            const hydratedComments = await page.evaluate((id: string) => {
              try {
                const unwrap = (v: unknown): unknown => {
                  if (!v || typeof v !== "object") return v;
                  const rec = v as Record<string, unknown>;
                  if (rec.value !== undefined) return rec.value;
                  if (rec._value !== undefined) return rec._value;
                  return v;
                };
                const st = (window as unknown as { __INITIAL_STATE__?: Record<string, unknown> }).__INITIAL_STATE__;
                const noteSlice = st?.note as Record<string, unknown> | undefined;
                const detailMap = unwrap(noteSlice?.noteDetailMap) as Record<string, unknown> | undefined;
                const entry = detailMap?.[id] as Record<string, unknown> | undefined;
                const comments = entry?.comments as { list?: unknown[] } | undefined;
                return Array.isArray(comments?.list)
                  ? (JSON.parse(JSON.stringify(comments.list)) as unknown[])
                  : [];
              } catch {
                return [];
              }
            }, feedId).catch(() => [] as unknown[]);
            addComments(hydratedComments);
          }
        }

        if (!capturedNote) {
          return {
            statusCode: 404,
            body: { success: false, error: `Could not load note detail for ${feedId}` },
          };
        }

        return {
          statusCode: 200,
          body: {
            success: true,
            data: {
              feed_id: feedId,
              xsec_token: xsecToken,
              data: {
                noteCard: capturedNote,
                comments: {
                  list: Array.from(commentMap.values()),
                },
              },
            },
          },
        };
      } finally {
        page.off("response", onResponse);
      }
    });
  }

  async close(): Promise<void> {
    this.stopLoginWatcher();
    if (this.context) {
      await this.context.close().catch(() => {});
      this.context = null;
      this.page = null;
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const bridge = new PlaywrightXhsBridge({ headed: args.headed, profileDir: args.profileDir });

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${args.port}`);
    try {
      if (req.method === "GET" && reqUrl.pathname === "/api/v1/debug") {
        const result = await bridge.getDebugInfo();
        sendJson(res, result.statusCode, result.body);
        return;
      }
      if (req.method === "POST" && reqUrl.pathname === "/api/v1/screenshot") {
        const body = await readJsonBody(req);
        const outPath = typeof body.path === "string" && body.path.trim()
          ? path.resolve(body.path.trim())
          : path.resolve(process.cwd(), ".tools/debug-shot.png");
        const result = await bridge.captureScreenshot(outPath);
        sendJson(res, result.statusCode, result.body);
        return;
      }
      if (req.method === "POST" && reqUrl.pathname === "/api/v1/shutdown") {
        sendJson(res, 200, { success: true, message: "Shutting down gracefully" });
        setTimeout(() => void shutdown(), 100);
        return;
      }
      if (req.method === "POST" && reqUrl.pathname === "/api/v1/login/open") {
        const result = await bridge.openInteractiveLogin();
        sendJson(res, result.statusCode, result.body);
        return;
      }
      if (req.method === "GET" && reqUrl.pathname === "/api/v1/login/status") {
        const result = await bridge.checkLoginStatus();
        sendJson(res, result.statusCode, result.body);
        return;
      }
      if (req.method === "GET" && reqUrl.pathname === "/api/v1/login/qrcode") {
        const result = await bridge.getLoginQrcode();
        sendJson(res, result.statusCode, result.body);
        return;
      }
      if (req.method === "POST" && reqUrl.pathname === "/api/v1/feeds/search") {
        const body = await readJsonBody(req);
        const keyword = typeof body.keyword === "string" ? body.keyword.trim() : "";
        if (!keyword) {
          sendJson(res, 400, { success: false, error: "keyword is required" });
          return;
        }
        const filters = body.filters && typeof body.filters === "object"
          ? (body.filters as { sort_by?: string; publish_time?: string; note_type?: string })
          : undefined;
        const result = await bridge.searchFeeds(keyword, filters);
        sendJson(res, result.statusCode, result.body);
        return;
      }
      if (req.method === "POST" && reqUrl.pathname === "/api/v1/feeds/detail") {
        const body = await readJsonBody(req);
        const feedId = typeof body.feed_id === "string" ? body.feed_id.trim() : "";
        const xsecToken = typeof body.xsec_token === "string" ? body.xsec_token : "";
        const loadAllComments = body.load_all_comments !== false;
        if (!feedId || !xsecToken) {
          sendJson(res, 400, { success: false, error: "feed_id and xsec_token are required" });
          return;
        }
        const result = await bridge.getFeedDetail(feedId, xsecToken, loadAllComments);
        sendJson(res, result.statusCode, result.body);
        return;
      }
      sendJson(res, 404, { success: false, error: `Not found: ${req.method} ${reqUrl.pathname}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[xhs-mcp] ${req.method} ${reqUrl.pathname} error:`, msg);
      sendJson(res, 500, { success: false, error: msg });
    }
  });

  const shutdown = async () => {
    await bridge.close();
    server.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  server.listen(args.port, "127.0.0.1", () => {
    console.log(`Playwright Xiaohongshu REST bridge listening on http://127.0.0.1:${args.port}`);
    console.log(`Persistent profile directory: ${args.profileDir}`);
  });
}

main().catch((err) => {
  console.error("Failed to start xhs-mcp-server:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
