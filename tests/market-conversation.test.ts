import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { observationForm } from "../scripts/observation-form.ts";
import { heat } from "../src/lib/analyze/engagement.ts";
import { parsePrices } from "../src/lib/market/prices.ts";
import { isMsftPost, loadMarketSeries, marketBounds, marketDay } from "../src/lib/market/series.ts";
import { LocalSqliteStore, type UpsertPostInput } from "../src/lib/sqlite/node-db.ts";
import { getFeedPage, getPostDetail } from "../src/lib/sqlite/queries.ts";

const post = (id: number, overrides: Partial<UpsertPostInput> = {}): UpsertPostInput => ({
  id: String(id),
  text: "Good update",
  authorId: "visitor",
  createdAt: "2026-11-01T15:00:00.000Z",
  discoveredVia: "fixture",
  ...overrides,
});

describe("Satya conversation boundaries", () => {
  it("sorts an X feed and its thread by the same interactions, including quotes and bookmarks", () => {
    const store = new LocalSqliteStore();
    try {
      const references = [{ type: "replied_to", id: "1" }] as const;
      store.upsertPosts([
        post(1, { authorId: store.getTargetUserId() }),
        post(2, { references, metrics: { likeCount: 9, impressionCount: 15000 } }),
        post(3, { references, metrics: { quoteCount: 6 } }),
        post(4, { references, metrics: { bookmarkCount: 5 } }),
      ]);
      const feed = getFeedPage(store, { source: "x", role: "reply", sort: "engagement" });
      const detail = getPostDetail(store, "1")!;
      assert.deepEqual(feed.posts.map(p => p.id), ["3", "4", "2"]);
      assert.deepEqual(detail.replies.map(p => p.id), feed.posts.map(p => p.id));
    } finally {
      store.close();
    }
  });

  it("summarizes the full reply sample and independently caps both rankings", () => {
    const store = new LocalSqliteStore();
    try {
      const authorId = store.getTargetUserId();
      const reply = { type: "replied_to", id: "1" } as const;
      const quote = { type: "quoted", id: "1" } as const;
      const rows: UpsertPostInput[] = [post(1, { authorId }), post(2, { authorId })];
      for (let i = 1; i <= 60; i++) {
        rows.push(post(100 + i, {
          text: i <= 10 ? "Terrible update" : "Good update",
          references: [reply], metrics: { likeCount: i },
        }));
        rows.push(post(200 + i, { references: [quote], metrics: { bookmarkCount: i } }));
      }
      rows.push(
        post(301, { references: [reply, quote], metrics: { bookmarkCount: 100 } }),
        post(302, { references: [{ type: "retweeted", id: "1" }], metrics: { repostCount: 200 } }),
        post(303, { references: [{ type: "retweeted", id: "2" }], metrics: { likeCount: 9999 } }),
        post(304, { authorId, references: [reply], metrics: { likeCount: 9999 } }),
        post(305, { isMention: true, metrics: { likeCount: 9999 } }),
        post(306, { isReply: true, conversationId: "1", metrics: { likeCount: 80 } }),
      );
      store.upsertPosts(rows, undefined, { reconcile: false });
      const result = getPostDetail(store, "1");
      assert.ok(result?.conversation);
      const { sentiment, reposts, repostTotal } = result.conversation;
      assert.equal(sentiment.total, 62);
      assert.equal(sentiment.scored, 62);
      assert.equal(sentiment.counts.negative, 10);
      assert.equal(repostTotal, 61);
      assert.equal(result.replies[0].id, "301");
      assert.equal(reposts[0].id, "302");
      for (const group of [result.replies, reposts]) {
        assert.equal(group.length, 50);
        assert.ok(group.every((p, i) => i === 0 || heat(p.metrics) <= heat(group[i - 1].metrics)));
      }
      assert.equal(new Set([...result.replies, ...reposts].map(row => row.id)).size, 100);
      const mention = getPostDetail(store, "305");
      assert.ok(mention);
      assert.equal(mention.conversation, null);
      assert.equal(mention.replies.length, 0);
      assert.equal(mention.quotes.length, 0);
      assert.equal(getPostDetail(store, "2")?.conversation?.sentiment.net, null);
    } finally {
      store.close();
    }
  });
});

describe("MSFT daily comparison", () => {
  it("uses the unadjusted close in the history table and separates live and early closes", () => {
    const html = (label: string) => `<h1>MSFT</h1><p>${label}</p>
      <table><tr><td>Dec 23, 2026</td><td>unrelated</td></tr></table>
      <table><tr><th>Date</th><th>Open</th><th>Adj. Close</th><th>Close</th></tr>
      <tr><td>Dec 24, 2026</td><td>102</td><td>99</td><td>105.3</td></tr>
      <tr><td>Dec 23, 2026</td><td>98</td><td>97</td><td>100</td></tr></table>`;
    const time = new Date("2026-12-24T18:05:00Z");
    const live = parsePrices(html("Market open"), time);
    assert.deepEqual([...live.closes], [["2026-12-23", 100]]);
    assert.deepEqual(live.intraday, { date: "2026-12-24", price: 105.3 });
    const finished = parsePrices(html("At close: Dec 24, 2026, 1:00 PM EST"), time);
    assert.equal(finished.closes.get("2026-12-24"), 105.3);
    assert.equal(finished.intraday, null);
    assert.throws(() => parsePrices(html("").replace("MSFT", "other"), time), /Missing MSFT/);
    assert.throws(() => parsePrices(html("").replace("105.3", "N/A"), time), /historical price/);
    assert.throws(() => parsePrices(html("").replace("Dec 24", "Nov 31"), time), /trading date/);
    assert.throws(() => parsePrices(html("").replaceAll("Dec 23", "Dec 24"), time), /duplicate/);
  });

  it("keeps New York midnight boundaries during both clock changes", () => {
    assert.deepEqual(marketBounds("2026-11-01"), ["2026-11-01T04:00:00.000Z", "2026-11-02T05:00:00.000Z"]);
    assert.deepEqual(marketBounds("2026-03-08"), ["2026-03-08T05:00:00.000Z", "2026-03-09T04:00:00.000Z"]);
    assert.equal(marketDay("2026-11-02T04:59:59Z"), "2026-11-01");
    assert.equal(marketDay("2026-11-02T05:00:00Z"), "2026-11-02");
    assert.deepEqual(marketBounds("2026-02-31"), ["", ""]);
  });

  it("requires a cashtag and substantive text", () => {
    assert.ok(isMsftPost("$msft Azure growth numbers"));
    assert.ok(isMsftPost("$MSFT 微软财报"));
    assert.ok(!isMsftPost("$MSFT $GOOG $AMD $NVDA"));
    assert.ok(!isMsftPost("$MSFTX Microsoft"));
    assert.ok(!isMsftPost("https://example.com/$MSFT Microsoft"));
  });

  it("retains the prior close without showing its day and preserves non-trading gaps", () => {
    const store = new LocalSqliteStore();
    try {
      const searchKeyword = "$MSFT";
      store.upsertPosts([
        post(1, { searchKeyword, createdAt: "2026-10-30T15:00:00Z" }),
        post(2, { searchKeyword, text: "Terrible", metrics: { bookmarkCount: 50 } }),
        post(3, { searchKeyword, text: "Good", createdAt: "2026-11-02T03:00:00Z", metrics: { likeCount: 1 } }),
        post(4, { text: "Good" }),
        post(5, { searchKeyword, source: "xhs" }),
        post(6, { searchKeyword, availability: "unavailable" }),
      ], undefined, { reconcile: false });
      const days = loadMarketSeries(store, {
        symbol: "MSFT", currency: "USD", source: "test", asOf: "2026-11-02T16:00:00Z",
        sessions: [{ date: "2026-10-29", close: 100 }, { date: "2026-10-30", close: 105 }],
        intraday: { date: "2026-11-02", price: 94.5 },
      });
      assert.deepEqual(days.map(d => d.date), ["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02"]);
      assert.equal(days[0].change?.toFixed(2), "5.00");
      assert.equal(days[1].sentiment, null);
      assert.equal(days[1].price, null);
      assert.equal(days[2].price, null);
      assert.equal(days[2].total, 2);
      assert.equal(days[2].belowSearchThreshold, 1);
      const byDate = { source: "x", role: "msft", marketDay: "2026-11-01" } as const;
      assert.equal(getFeedPage(store, byDate).totalCount, days[2].total);
      assert.equal(getFeedPage(store, { ...byDate, marketDay: "2026-02-31" }).totalCount, 3);
      assert.equal(getFeedPage(store, { source: "xhs", marketDay: byDate.marketDay }).totalCount, 1);
      assert.ok((days[2].sentiment ?? 0) < 0);
      assert.equal(days[3].change?.toFixed(2), "-10.00");
      assert.ok(days[3].provisional);
    } finally {
      store.close();
    }
  });
});

describe("Offline public observation import", () => {
  it("separates the quoted author's handle from a mention in the outer post", () => {
    const dir = mkdtempSync(join(tmpdir(), "pulse-quote-"));
    const dbPath = join(dir, "test.sqlite");
    const id = "2137211713187713495";
    const others = [1n, 2n, 3n].map(i => String(BigInt(id) + i));
    try {
      const db = new LocalSqliteStore(dbPath);
      db.upsertPosts([{
        id, authorId: db.getTargetUserId(), text: "Original", discoveredVia: "timeline",
        createdAt: "2026-12-27T15:39:14.554Z",
      }, {
        id: others[0], authorId: "oembed:reader", text: "Excellent point", discoveredVia: "oembed:manual",
        createdAt: "2026-12-27T15:39:14.554Z",
      }], "2026-12-28T01:00:00.000Z");
      db.close();
      const observations = others.map(postId => ({
        id: postId, user: "reader", via: `quotes-${id}`, quote: id, seen: true, met: [0, 0, 1, null, null],
      }));
      writeFileSync(join(dir, "visible-1798566357314.json"), JSON.stringify([
        { ...observations[2], via: "history" }, ...observations,
      ]));
      writeFileSync(join(dir, "public.jsonl"), others.map((postId, i) => JSON.stringify({
        id: postId, username: "reader", text: i === 1 ? "Thanks @satyanadella" : "Excellent point",
        name: "Reader", at: "2026-12-29T10:00:00Z",
      })).join("\n"));
      execFileSync(process.execPath, ["scripts/sync-observations.ts", "--dir", dir, "--db", dbPath,
        "--from", "2026-12-27T00:00:00Z", "--until", "2026-12-30T00:00:00Z", "--apply"]);
      const saved = new LocalSqliteStore(dbPath, { readOnly: true });
      try {
        assert.equal(getPostDetail(saved, id)?.conversation?.repostTotal, 3);
        assert.deepEqual(others.map(postId => getPostDetail(saved, postId)?.post.isMention), [false, true, true]);
        const existing = getPostDetail(saved, others[0])!;
        assert.equal(existing.rootPost?.id, id);
        assert.equal(existing.post.replyDepth, 1);
        assert.equal(existing.post.discoveredVia, "oembed:manual");
        const refs = saved.queryOne<{ references_json: string }>("SELECT references_json FROM posts WHERE id=?", [others[0]]);
        assert.deepEqual(JSON.parse(refs!.references_json), [{ type: "quoted", id }]);
      } finally {
        saved.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("stores only validated public fields in the local form and enforces the exclusive end", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pulse-capture-"));
    const id = "2137211713187713495";
    const time = Number(BigInt(id) >> 22n) + 1288834974657;
    const server = observationForm(dir, time, time + 1);
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const origin = `http://127.0.0.1:${address.port}`;
      const send = async (data: unknown, source = origin) => {
        const response = await fetch(origin + "/save", {
          method: "POST", headers: { Origin: source }, body: new URLSearchParams({ records: JSON.stringify([data]) }),
        });
        await response.text();
        return response.status;
      };
      const row = { id, user: "example", via: "live", met: [1, null, 4, 6, null] };
      assert.equal(await send(row, "https://example.org"), 403);
      assert.equal(await send({ ...row, id: String(BigInt(id) + (1n << 22n)) }), 400);
      assert.equal(await send({ ...row, via: "quotes-2135897554567184725" }), 400);
      assert.equal(await send({ ...row, met: [1, -1, 0, null, null] }), 400);
      assert.deepEqual(readdirSync(dir), []);
      assert.equal(await send({ ...row, extra: "ignored" }), 200);
      const files = readdirSync(dir);
      assert.equal(files.length, 1);
      assert.match(files[0], /^visible-\d{13}\.json$/);
      assert.deepEqual(JSON.parse(readFileSync(join(dir, files[0]), "utf8")), [row]);
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not reuse stale counts when only some metrics were observed after an API refresh", () => {
    const dir = mkdtempSync(join(tmpdir(), "pulse-freshness-"));
    const file = join(dir, "test.sqlite");
    const id = "2137211713187713495";
    const time = Date.parse("2026-12-29T10:00:00Z");
    try {
      const store = new LocalSqliteStore(file);
      store.upsertPosts([{
        id, authorId: store.getTargetUserId(), discoveredVia: "timeline", text: "Microsoft news",
        createdAt: "2026-12-27T15:39:14.554Z",
        metrics: { likeCount: 8, replyCount: 1, repostCount: 0, quoteCount: 3, impressionCount: 140, bookmarkCount: 1 },
      }], new Date(time).toISOString());
      store.close();
      const write = (ms: number, met: (number | null)[]) => writeFileSync(join(dir, `visible-${time + ms}.json`),
        JSON.stringify([{ id, user: "satyanadella", via: "profile", met }]));
      write(-5000, [1, null, 3, 40, 0]);
      write(1000, [null, 3, 12, null, null]);
      execFileSync(process.execPath, ["scripts/sync-observations.ts", "--dir", dir, "--db", file,
        "--from", "2026-12-27T00:00:00Z", "--until", "2026-12-30T00:00:00Z", "--apply"]);
      const saved = new LocalSqliteStore(file, { readOnly: true });
      try {
        assert.deepEqual(getPostDetail(saved, id)?.post.metrics, {
          replyCount: 1, repostCount: 0, quoteCount: 3, likeCount: 12, impressionCount: 140, bookmarkCount: 1,
        });
        assert.equal(saved.getMeta("last_updated_at") !== new Date(time).toISOString(), true);
      } finally {
        saved.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("previews without mutation, deduplicates and skips unverified authors", () => {
    const dir = mkdtempSync(join(tmpdir(), "pulse-observations-"));
    const file = join(dir, "test.sqlite");
    try {
      const db = new LocalSqliteStore(file);
      db.close();
      const id = "2137211713187713495";
      const other = "2137211713187713496";
      const row = { id, user: "example", via: "msft", met: [2, 1, 5, null, 6] };
      writeFileSync(join(dir, "visible-1798566357314.json"), JSON.stringify([
        row, { ...row, met: [null, null, 25, 200, null] }, { ...row, id: other },
      ]));
      const data = { id, username: row.user, name: "Example", text: "Bullish on Microsoft $MSFT after Satya Nadella spoke", at: "2026-12-29T10:00:00Z" };
      writeFileSync(join(dir, "public.jsonl"), [data, { ...data, id: other, username: "changed" }].map(v => JSON.stringify(v)).join("\n"));
      const args = ["scripts/sync-observations.ts", "--dir", dir, "--db", file,
        "--from", "2026-10-28T00:00:00Z", "--until", "2026-12-30T00:00:00Z"];
      const before = readFileSync(file);
      execFileSync(process.execPath, [...args, "--dry-run"]);
      assert.throws(() => execFileSync(process.execPath, [...args, "--apply", "--fetch", "1"], { stdio: "pipe" }));
      assert.deepEqual(readFileSync(file), before);
      execFileSync(process.execPath, [...args, "--apply"]);
      execFileSync(process.execPath, [...args, "--apply"]);
      const saved = new LocalSqliteStore(file, { readOnly: true });
      try {
        assert.deepEqual(saved.queryAll("SELECT id,search_keyword,like_count,bookmark_count,sentiment,is_mention FROM posts"), [
          { id, search_keyword: "$MSFT", like_count: 25, bookmark_count: 6, sentiment: "positive", is_mention: 0 },
        ]);
      } finally {
        saved.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
