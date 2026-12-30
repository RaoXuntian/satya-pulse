import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { LocalSqliteStore } from "../src/lib/sqlite/node-db.ts";
import { getDatabaseSummary, getFeedPage, getOverviewStats, getPostDetail } from "../src/lib/sqlite/queries.ts";
import { parseOEmbedPost, postTimeMs } from "../src/lib/x/free-posts.ts";
import { syncFree } from "../src/lib/x/free-sync.ts";
import { extractPostIds, parsePostId } from "../src/lib/x/post-links.ts";

const snowflake = (ageMs: number) => String(BigInt(Date.now() - ageMs - 1288834974657) << 22n);
const root = snowflake(90_000);
const other = snowflake(60_000);
const newer = snowflake(30_000);
const link = (id: string, handle = "satyanadella") => `https://x.com/${handle}/status/${id}`;
function embed(id: string, handle = "satyanadella", body = "Azure AI is great!") {
  return {
    url: link(id, handle), author_name: "Example", author_url: `https://x.com/${handle}`,
    html: `<blockquote class="twitter-tweet"><p lang="en">${body}</p>— Example <a>December 1</a></blockquote>`,
  };
}

function fixture(respond: (url: URL, id: string) => Response) {
  const calls: URL[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push(url);
    const headers = new Headers(init?.headers);
    assert.equal(headers.has("authorization"), false);
    assert.equal(headers.has("cookie"), false);
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.redirect, "error");
    if (url.hostname === "publish.x.com") {
      assert.equal(url.pathname, "/oembed");
      assert.equal(url.searchParams.get("omit_script"), "true");
      const target = url.searchParams.get("url")!;
      assert.match(target, /^https:\/\/x\.com\/i\/status\/\d+$/);
      return respond(url, parsePostId(target));
    }
    assert.ok(["api.github.com", "hn.algolia.com"].includes(url.hostname));
    return respond(url, "");
  };
  return { calls, fetchImpl };
}

describe("public post parsing", () => {
  it("extracts only status links, preserves 64-bit IDs and accepts copied mobile links", () => {
    const raw = `<a href="${link(root)}?s=20">time</a> https://twitter.com/i/web/status/${root}
      https://mobile.twitter.com/Other/status/${newer}/photo/1
      https://x.com.evil.example/satyanadella/status/${other} ${link(other)}x ${link("9999999999999999999")}`;
    assert.deepEqual(extractPostIds(raw), [root, newer]);
    assert.deepEqual(extractPostIds(raw, true), [root]);
    assert.equal(parsePostId(`https://www.x.com/i/status/${other}?s=12`), other);
    assert.throws(() => parsePostId(`text ${link(root)}`));
    assert.throws(() => parsePostId(`${link(root)} more`));
    assert.throws(() => parsePostId("https://x.com/satyanadella"));
    assert.equal(new Date(postTimeMs("2135897554567184725")).toISOString(), "2026-12-24T00:37:14.723Z");
  });

  it("reads the public paragraph without running markup or trusting a mismatched response", () => {
    const payload = embed(root, "SatyaNadella", "A &amp; B<br>AI&#39;s <a href='https://example.com'>link</a> 中文 👋<script>bad()</script>");
    assert.deepEqual(parseOEmbedPost(root, payload), {
      id: root, username: "SatyaNadella", name: "Example", lang: "en", text: "A & B\nAI's link 中文 👋",
    });
    assert.throws(() => parseOEmbedPost(newer, payload), /mismatch/);
    assert.throws(() => parseOEmbedPost(root, { ...payload, author_url: "https://x.com/other" }), /mismatch/);
    assert.throws(() => parseOEmbedPost(root, { ...payload, html: "<p>Login</p>" }), /Missing/);
  });
});

describe("zero-key sync", () => {
  it("discovers recent links, filters unrelated authors, deduplicates and never advances paid cursors", async (t) => {
    const store = new LocalSqliteStore();
    t.after(() => store.close());
    const stale = snowflake(40 * 86_400_000);
    const { calls, fetchImpl } = fixture((url, id) => {
      if (url.hostname === "api.github.com") {
        if (url.searchParams.get("q")?.includes("Satya Nadella")) return Response.json({ items: [] });
        assert.match(url.searchParams.get("q")!, /satyanadella\/status/);
        return Response.json({ items: [{ body: [link(root), link(root), link(newer, "else"), link(stale)].join("\n") }] });
      }
      if (url.hostname === "hn.algolia.com") {
        return Response.json({ hits: [{ url: link(root) }, { url: link(other) }, { url: link(newer) }] });
      }
      return Response.json(id === newer ? embed(id, "else", "Not Satya") : embed(id));
    });
    const first = await syncFree(store, { fetchImpl });
    assert.equal(first.status, "succeeded");
    assert.deepEqual(first.entries.map((p) => [p.id, p.source]), [[other, "hn"], [root, "github"]]);
    assert.equal(first.saved, 2);
    assert.equal(first.unrelated, 1);
    assert.equal(calls.length, 6);
    assert.equal(store.getProfileUpdatedAt(store.getTargetUserId()), null);
    const summary = getDatabaseSummary(store);
    assert.equal(summary.counts.authoredPosts, 2);
    assert.equal(summary.counts.totalUsers, 1);
    assert.deepEqual(summary.cursors, []);
    assert.equal(summary.recentRuns[0].httpRequests, 0);
    assert.equal(summary.recentRuns[0].estimatedUsd, 0);
    const post = getPostDetail(store, root)!.post;
    assert.equal(post.metrics.likeCount, null);
    assert.equal(getOverviewStats(store).authoredLikesTotal, null);
    assert.equal(getOverviewStats(store).authoredRepostsTotal, null);
    assert.equal(post.authorUsername, "satyanadella");
    assert.equal(post.rootPostId, root);
    assert.equal(post.discoveredVia, "oembed:github");
    assert.ok(post.themes.includes("azure/cloud"));
    assert.equal(post.sentiment, "positive");
    const repeat = await syncFree(store, { ids: [root, root, other], fetchImpl });
    assert.equal(repeat.requests, 0);
    assert.equal(repeat.saved, 0);
    assert.equal(repeat.existing, 2);
    assert.equal(getDatabaseSummary(store).lastUpdatedAt, summary.lastUpdatedAt);
    assert.equal(calls.length, 6);
  });

  it("checks third-party discussions against public post text and skips ambiguous digests", async (t) => {
    const store = new LocalSqliteStore();
    t.after(() => store.close());
    const reader = (id: string) => link(id, "reader");
    const { fetchImpl } = fixture((url, id) => {
      if (url.hostname === "hn.algolia.com") return Response.json({ hits: [] });
      if (url.hostname === "api.github.com") {
        const body = `Satya Nadella ${reader(root)}\n\nSatya Nadella ${reader(other)}\n\nSatya Nadella ${reader(newer)} ${reader(root)}`;
        return Response.json({ items: [{ body }] });
      }
      return Response.json(embed(id, "reader", id === root ? "Satya Nadella discussed AI" : "Other topics"));
    });
    const result = await syncFree(store, { fetchImpl });
    assert.equal(result.requests, 2);
    assert.equal(result.unrelated, 1);
    assert.equal(result.saved, 1);
    const discussion = getFeedPage(store, { role: "feedback" }).posts[0];
    assert.equal(discussion.id, root);
    assert.equal(discussion.discoveredVia, "oembed:github-related");
    assert.equal(discussion.isMention, false);
  });

  it("imports explicit mentions, replies and quotes with no search requests or guessed relations", async (t) => {
    const store = new LocalSqliteStore();
    t.after(() => store.close());
    const mention = snowflake(10_000);
    const { calls, fetchImpl } = fixture((_, id) => Response.json(id === root ? embed(root) :
      embed(id, "reader", id === mention ? "Great @satyanadella" : "A public reply")));
    const reference = { type: "replied_to" as const, id: root };
    await assert.rejects(syncFree(store, { ids: [other], reference, fetchImpl }), /Import the referenced/);
    await syncFree(store, { ids: [root, mention, other], fetchImpl });
    assert.equal(getPostDetail(store, other), null);
    assert.equal(getFeedPage(store, { role: "mention" }).totalCount, 1);
    assert.equal(getPostDetail(store, mention)!.post.isReply, false);
    await syncFree(store, { ids: [other], reference, fetchImpl });
    await syncFree(store, { ids: [newer], reference: { type: "quoted", id: root }, fetchImpl });
    const detail = getPostDetail(store, root)!;
    assert.equal(detail.replies[0].id, other);
    assert.equal(detail.replies[0].replyDepth, 1);
    assert.equal(detail.replies[0].authorId, "oembed:reader");
    assert.equal(detail.quotes[0].id, newer);
    assert.equal(detail.quotes[0].quotedId, root);
    assert.equal(getPostDetail(store, other)!.parentChain[0].id, root);
    assert.ok(calls.every((u) => u.hostname === "publish.x.com"));
    await assert.rejects(syncFree(store, { ids: [root], reference, fetchImpl }), /newer/);
    await assert.rejects(syncFree(store, { ids: [], fetchImpl }), /No valid/);
    await assert.rejects(syncFree(store, { limit: NaN, fetchImpl }), /limit/);
    await assert.rejects(syncFree(store, { days: 0, fetchImpl }), /days/);
  });

  it("keeps X-confirmed reply mentions when oEmbed omits recipients, without inventing a parent", async (t) => {
    const store = new LocalSqliteStore();
    t.after(() => store.close());
    const { calls, fetchImpl } = fixture((_, id) => Response.json(
      id === root ? embed(id) : embed(id, "reader", "Thank you for sharing this."),
    ));
    const options = { replyMentions: true, fetchImpl };
    await assert.rejects(syncFree(store, options), /--reply-mentions/);
    await assert.rejects(syncFree(store, { ...options, context: true }), /--reply-mentions/);
    await assert.rejects(syncFree(store, {
      ...options, ids: [other], reference: { type: "quoted", id: root },
    }), /--reply-mentions/);
    assert.equal(calls.length, 0);
    assert.equal((await syncFree(store, { ids: [other], fetchImpl })).saved, 0);
    const result = await syncFree(store, { ...options, ids: [other, other, root] });
    assert.equal(result.saved, 1);
    assert.equal(result.unrelated, 1);
    assert.equal(result.searches, 0);
    assert.equal(getPostDetail(store, root), null);
    const detail = getPostDetail(store, other)!;
    assert.equal(detail.post.text, "Thank you for sharing this.");
    assert.equal(detail.post.discoveredVia, "oembed:reply-mention");
    assert.equal(detail.post.isReply, true);
    assert.equal(detail.post.isMention, true);
    assert.equal(detail.post.replyToId, null);
    assert.equal(detail.post.rootPostId, null);
    assert.equal(detail.post.conversationId, null);
    assert.deepEqual(detail.parentChain, []);
    for (const role of ["reply", "mention", "feedback"] as const) {
      assert.equal(getFeedPage(store, { role }).totalCount, 1);
    }
    assert.equal((await syncFree(store, { ...options, ids: [other] })).requests, 0);
    assert.ok(calls.every((url) => url.hostname === "publish.x.com"));
    assert.deepEqual(getDatabaseSummary(store).cursors, []);
  });

  it("uses only Satya's stored references for context, without inflating feedback or rewriting threads", async (t) => {
    const store = new LocalSqliteStore();
    t.after(() => store.close());
    const satya = { authorId: store.getTargetUserId(), text: "New post", discoveredVia: "timeline", createdAt: new Date().toISOString() };
    store.upsertPosts([
      { ...satya, id: other, references: [{ type: "quoted", id: root }] },
      { ...satya, id: newer, references: [{ type: "replied_to", id: root }] },
      { ...satya, id: snowflake(5000), authorId: "123", references: [{ type: "quoted", id: snowflake(200_000) }] },
    ]);
    const before = getDatabaseSummary(store);
    const { calls, fetchImpl } = fixture((_, id) => Response.json(embed(id, "original", "Original launch details")));
    const result = await syncFree(store, { context: true, fetchImpl });
    assert.equal(result.saved, 1);
    assert.equal(result.searches, 0);
    assert.equal(result.entries[0].source, "context");
    assert.equal(getPostDetail(store, other)!.parentChain[0].id, root);
    assert.equal(getPostDetail(store, newer)!.parentChain[0].id, root);
    const after = getDatabaseSummary(store);
    assert.equal(after.counts.totalPosts, before.counts.totalPosts + 1);
    assert.equal(after.counts.feedbackPosts, before.counts.feedbackPosts);
    assert.equal(getOverviewStats(store).feedbackCount, before.counts.feedbackPosts);
    assert.equal(getFeedPage(store, { role: "feedback" }).totalCount, before.counts.feedbackPosts);
    assert.equal((await syncFree(store, { context: true, fetchImpl })).requests, 0);
    await assert.rejects(syncFree(store, { context: true, ids: [newer], fetchImpl }), /separately/);
    assert.equal(calls.length, 1);
  });

  it("keeps API content, profiles and checkpoints intact, including a concurrent insert", async (t) => {
    const store = new LocalSqliteStore();
    t.after(() => store.close());
    const authorId = store.getTargetUserId();
    store.upsertUsers([{ id: authorId, username: "satyanadella", name: "API name", avatarUrl: null,
      verifiedType: "blue", followersCount: 900, followingCount: null, tweetCount: null }], "2024-01-01T00:00:00Z");
    store.saveCursor({ streamKey: "timeline", sinceId: root, status: "complete" });
    const cursor = store.getCursor("timeline");
    const apiPost = { id: root, authorId, text: "Full API text", discoveredVia: "timeline",
      createdAt: new Date().toISOString(), metrics: { likeCount: 555 } };
    store.upsertPosts([apiPost]);
    const { fetchImpl } = fixture((_, id) => {
      if (id === other) store.upsertPosts([{ ...apiPost, id }]);
      return Response.json(embed(id));
    });
    const result = await syncFree(store, { ids: [root, other, newer], fetchImpl });
    assert.equal(result.saved, 1);
    assert.equal(result.requests, 2);
    for (const id of [root, other]) {
      const post = getPostDetail(store, id)!.post;
      assert.equal(post.text, apiPost.text);
      assert.equal(post.metrics.likeCount, 555);
      assert.equal(post.authorName, "API name");
    }
    assert.deepEqual(store.getCursor("timeline"), cursor);
    assert.equal(getOverviewStats(store).authoredLikesTotal, 1110);
    assert.equal(store.getProfileUpdatedAt(authorId), "2024-01-01T00:00:00Z");
    store.upsertPosts([{ ...apiPost, id: newer }]);
    assert.equal(getPostDetail(store, newer)!.post.metrics.likeCount, 555);
    assert.equal(getDatabaseSummary(store).counts.totalPosts, 3);
  });

  it("isolates discovery failures, enforces limits and stops at rate limits without a paid fallback", async (t) => {
    const store = new LocalSqliteStore();
    t.after(() => store.close());
    const { fetchImpl } = fixture((url, id) => {
      if (url.hostname === "api.github.com") return new Response(null, { status: 403 });
      if (url.hostname === "hn.algolia.com") return Response.json({ hits: [{ url: link(root) }, { url: link(other) }] });
      return Response.json(embed(id));
    });
    const partial = await syncFree(store, { fetchImpl, limit: 1 });
    assert.equal(partial.status, "partial");
    assert.equal(partial.saved, 1);
    assert.equal(partial.entries[0].id, other);
    assert.equal(partial.deferred, 1);
    assert.match(partial.warnings[0], /github.*403/);
    const stopped = fixture(() => new Response(null, { status: 429 }));
    const failed = await syncFree(store, { ids: [root, newer], fetchImpl: stopped.fetchImpl });
    assert.equal(failed.status, "failed");
    assert.equal(stopped.calls.length, 1);
    assert.equal(failed.saved, 0);
    assert.equal((await syncFree(store, { fetchImpl: stopped.fetchImpl })).status, "failed");
    assert.equal(getDatabaseSummary(store).counts.totalPosts, 1);
    assert.equal(getDatabaseSummary(store).recentRuns[0].status, "failed");
  });

  it("skips individual missing posts but stops on non-JSON responses", async (t) => {
    const store = new LocalSqliteStore();
    t.after(() => store.close());
    const { fetchImpl } = fixture((_, id) => {
      if (id === root) return new Response(null, { status: 404 });
      if (id === newer) return new Response("<html>Sign in</html>");
      return Response.json(embed(id));
    });
    const outcome = await syncFree(store, { ids: [root, other, newer, snowflake(1000)], fetchImpl });
    assert.equal(outcome.status, "partial");
    assert.equal(outcome.saved, 1);
    assert.equal(outcome.deferred, 1);
    assert.equal(outcome.requests, 3);
    assert.match(outcome.warnings[0], /404/);
    assert.match(outcome.warnings[1], /JSON/);
    assert.equal(getPostDetail(store, other)!.post.id, other);
  });

  it("previews in read-only mode and accepts stdin without touching the SQLite file", async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), "satya-free-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "test.sqlite");
    const store = new LocalSqliteStore(file);
    const { fetchImpl } = fixture((_, id) => Response.json(embed(id)));
    await syncFree(store, { ids: [root], fetchImpl });
    store.close();
    const bytes = readFileSync(file);
    const ro = new LocalSqliteStore(file, { readOnly: true });
    try {
      const preview = await syncFree(ro, { ids: [other], fetchImpl, dryRun: true });
      assert.equal(preview.saved, 0);
      assert.equal(preview.entries.length, 1);
      assert.equal(getDatabaseSummary(ro).recentRuns.length, 1);
    } finally {
      ro.close();
    }
    const run = (db: string, input: string) => spawnSync(process.execPath,
      ["scripts/sync-free.ts", "--db", db, "--dry-run", "--file", "-"], { input, encoding: "utf8", timeout: 5000 });
    const cli = run(file, link(root));
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /0 public searches, 0 oEmbed calls, 1 known/);
    assert.deepEqual(readFileSync(file), bytes);
    const missing = path.join(dir, "absent.sqlite");
    assert.equal(run(missing, "not a status link").status, 1);
    assert.equal(existsSync(missing), false);
  });
});
