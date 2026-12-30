import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import http from "node:http";
import { parseArgs } from "node:util";
import { ANALYZER_VERSION, analyzePostText } from "../src/lib/analyze/analyzer.ts";
import { isMsftPost } from "../src/lib/market/series.ts";
import { LocalSqliteStore, resolveDefaultDbPath, type UpsertPostInput } from "../src/lib/sqlite/node-db.ts";
import { TARGET_USERNAME } from "../src/lib/sqlite/schema.ts";
import { mentionsSatya } from "../src/lib/x/free-discovery.ts";
import { fetchPublicPost, postTimeMs, PublicEndpointUnavailable, type PublicPost } from "../src/lib/x/free-posts.ts";
import { parseObservation, type Observation } from "../src/lib/x/observations.ts";
import { observationForm } from "./observation-form.ts";
import { isPostId } from "../src/lib/x/post-links.ts";

type Candidate = Observation & {
  sources: Set<string>;
  observedAt: string;
  metricTimes: (string | null)[];
};
type Cached = (PublicPost & { at: string }) | { id: string; error: string };

function observations(dir: string, start: number, end: number) {
  const rows = new Map<string, Candidate>();
  const files = readdirSync(dir).filter(f => /^visible-\d{13}\.json$/.test(f)).sort();
  for (const file of files) {
    const observedAt = new Date(Number(file.slice(8, -5))).toISOString();
    const batch: unknown = JSON.parse(readFileSync(join(dir, file), "utf8"));
    if (!Array.isArray(batch)) throw new Error("Expected an observation array in " + file);
    for (const item of batch) {
      const row = parseObservation(item);
      const time = postTimeMs(row.id);
      if (time < start || time >= end) continue;
      const prev = rows.get(row.id);
      if (prev && prev.user.toLowerCase() !== row.user.toLowerCase()) throw new Error("Conflicting authors for " + row.id);
      if (prev?.quote && row.quote && prev.quote !== row.quote) throw new Error("Conflicting quote for " + row.id);
      rows.set(row.id, {
        ...row, observedAt,
        sources: new Set([...(prev?.sources ?? []), row.via]),
        met: row.met.map((v, i) => v ?? prev?.met[i] ?? null),
        metricTimes: row.met.map((v, i) => v === null ? prev?.metricTimes[i] ?? null : observedAt),
        // A quote card also displays the original author's handle. Require
        // outer text, a visible recipient or a separate non-quote observation.
        seen: (row.seen && !row.via.startsWith("quotes-")) || prev?.seen,
        recipient: row.recipient || prev?.recipient,
        more: row.more || prev?.more,
        reply: row.reply || prev?.reply,
        quote: row.quote ?? prev?.quote,
      });
    }
  }
  if (!rows.size) throw new Error("No observations in the requested window.");
  return rows;
}

async function publicPosts(dir: string, store: LocalSqliteStore, rows: Map<string, Candidate>, limit: number, skip: Set<string>) {
  const file = join(dir, "public.jsonl");
  const cache = new Map<string, Cached>();
  if (existsSync(file)) {
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      const item: Cached = JSON.parse(line);
      cache.set(item.id, item);
    }
  }
  const known = store.db.prepare("SELECT 1 FROM posts WHERE source='x' AND id=?");
  // Avoid querying a post again after an access refusal. Omit the same author
  // from this batch too, as the account may no longer be public.
  const declined = new Set<string>();
  for (const item of cache.values()) {
    if ("error" in item && item.error === "HTTP 403") skip.add(item.id);
  }
  for (const id of skip) {
    const row = rows.get(id);
    if (row) declined.add(row.user.toLowerCase());
  }
  const pending = [...rows.values()].filter(p => !cache.has(p.id) && !known.get(p.id)
    && !skip.has(p.id) && !declined.has(p.user.toLowerCase()));
  console.log({ unique: rows.size, cached: cache.size, pending: pending.length });
  if (limit > 0) {
    if (process.env.HTTPS_PROXY || process.env.https_proxy) http.setGlobalProxyFromEnv?.();
    let checked = 0;
    for (const row of pending.slice(0, limit)) {
      const { id } = row;
      let item: Cached;
      try {
        const post = await fetchPublicPost(id, fetch);
        if (post.id !== id || post.username.toLowerCase() !== row.user.toLowerCase()) throw new Error("Author mismatch");
        item = { ...post, at: new Date().toISOString() };
      } catch (e) {
        if (e instanceof PublicEndpointUnavailable) {
          if (e.message === "HTTP 403") {
            appendFileSync(file, JSON.stringify({ id, error: e.message }) + "\n", { mode: 0o600 });
          }
          console.warn("Public service stopped at", id, e.message);
          break;
        }
        item = { id, error: e instanceof Error ? e.message : "unavailable" };
      }
      cache.set(id, item);
      appendFileSync(file, JSON.stringify(item) + "\n", { mode: 0o600 });
      if (++checked % 100 === 0) console.log("Public checks", checked);
    }
  }
  return cache;
}

function candidates(store: LocalSqliteStore, rows: Map<string, Candidate>, cache: Map<string, Cached>, marketStart: number) {
  const known = store.db.prepare(`SELECT p.text, p.is_target_authored, p.availability, p.updated_at,
      p.quote_count, p.conversation_id, p.quoted_id, u.username
    FROM posts p LEFT JOIN users u ON u.id=p.author_id WHERE p.id=? AND p.source='x'`);
  const verified = new Map<string, PublicPost>();
  const roots = new Set(store.queryAll<{ id: string }>(
    "SELECT id FROM posts WHERE source='x' AND is_target_authored=1 AND is_repost=0 AND availability='available'",
  ).map(p => p.id));
  const result: { post: UpsertPostInput; user: string; name: string; at: string; existing: boolean }[] = [];
  let unrelated = 0, unverified = 0;
  for (const row of rows.values()) {
    const data = cache.get(row.id);
    if (!data || "error" in data || !data.at || !data.text || data.username.toLowerCase() !== row.user.toLowerCase()) continue;
    verified.set(row.id, data);
    if (data.username.toLowerCase() === TARGET_USERNAME) roots.add(row.id);
  }
  for (const row of rows.values()) {
    const prior = known.get(row.id);
    const entry = verified.get(row.id);
    const user = row.user.toLowerCase();
    const self = user === TARGET_USERNAME;
    if (prior && (prior.availability !== "available" || Boolean(prior.is_target_authored) !== self ||
      (prior.username && String(prior.username).toLowerCase() !== user))) { unverified++; continue; }
    if (!prior && !entry) { unverified++; continue; }
    const text = String(prior?.text ?? entry?.text ?? "");
    const market = row.sources.has("msft") && postTimeMs(row.id) >= marketStart && isMsftPost(text);
    // A name in market commentary makes a post relevant, but does not tag the account.
    const mention = !self && Boolean(row.seen || row.recipient || /@satyanadella\b/iu.test(text));
    const parents = [...row.sources].filter(v => v.startsWith("conv-")).map(v => v.slice(5))
      .filter(id => roots.has(id) && BigInt(id) < BigInt(row.id));
    if (parents.length > 1) throw new Error("Conflicting conversation IDs for " + row.id);
    const root = parents[0] ?? null;
    const quote = row.quote && roots.has(row.quote) ? row.quote : null;
    if (!market && !mention && !self && !root && !quote && !mentionsSatya(text)) { unrelated++; continue; }
    if ((root && prior?.conversation_id && prior.conversation_id !== root) ||
        (quote && prior?.quoted_id && prior.quoted_id !== quote)) {
      throw new Error("Conflicting stored reference for " + row.id);
    }
    // A newer card may omit a counter. Never promote an older value to the new timestamp.
    const [replyCount, repostCount, likeCount, impressionCount, bookmarkCount] = row.met.map((value, i) => {
      if (prior && (row.metricTimes[i] ?? "") <= String(prior.updated_at)) return null;
      // The web counter can include quotes. Preserve the API's separate counters.
      if (i === 1 && prior?.quote_count != null) return null;
      return value;
    });
    const channel = self ? "profile" : root ? "thread" : quote ? "quote" : market ? "msft" : row.sources.has("radar") ? "radar" : "search";
    result.push({
      post: {
        id: row.id, text, lang: entry?.lang,
        authorId: self ? store.getTargetUserId() : "oembed:" + user,
        source: "x", searchKeyword: market ? "$MSFT" : null,
        createdAt: new Date(postTimeMs(row.id)).toISOString(),
        isMention: mention, isReply: Boolean(root || row.reply || row.recipient),
        conversationId: root, rootPostId: root,
        references: quote ? [{ type: "quoted", id: quote }] : [],
        discoveredVia: "oembed:x-" + channel,
        metrics: { replyCount, repostCount, likeCount, impressionCount, bookmarkCount },
      },
      user: row.user, name: entry?.name ?? row.user, at: row.observedAt, existing: Boolean(prior),
    });
  }
  return { result, unrelated, unverified };
}

function updateStore(store: LocalSqliteStore, plan: ReturnType<typeof candidates>, start: string, end: string) {
  const now = new Date().toISOString();
  const insertUser = store.db.prepare(`INSERT INTO users (id, username, name, updated_at)
    VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`);
  // Never replace existing author IDs, API text, paid provenance or references.
  const refresh = store.db.prepare(`UPDATE posts SET
    reply_count=COALESCE(?,reply_count), repost_count=COALESCE(?,repost_count),
    like_count=COALESCE(?,like_count), impression_count=COALESCE(?,impression_count),
    bookmark_count=COALESCE(?,bookmark_count), search_keyword=COALESCE(?,search_keyword),
    is_mention=MAX(is_mention,?), is_reply=MAX(is_reply,?),
    conversation_id=COALESCE(conversation_id,?), root_post_id=COALESCE(root_post_id,?), updated_at=?
    WHERE id=? AND source='x' AND availability='available' AND updated_at < ?`);
  // An earlier link-only import may have stored the post before the quote was observed.
  const addQuote = store.db.prepare(`UPDATE posts SET is_quote=1, quoted_id=:quote,
      references_json=json_insert(references_json, '$[#]', json_object('type','quoted','id',:quote)),
      root_post_id=CASE WHEN is_target_authored=0 AND is_reply=0 THEN COALESCE(root_post_id,:quote) ELSE root_post_id END,
      reply_depth=CASE WHEN is_target_authored=0 AND is_reply=0 AND root_post_id IS NULL
        THEN COALESCE(reply_depth,1) ELSE reply_depth END
    WHERE id=:post AND source='x' AND quoted_id IS NULL`);
  const updateAnalysis = store.db.prepare(`UPDATE posts SET sentiment=?,sentiment_score=?,analysis_validity=?,
    themes_json=?,product_tags_json=?,opinion_tags_json=?,analyzer_version=? WHERE id=? AND source='x'`);
  return store.transaction(() => {
    const run = store.beginSyncRun("free-browser", now);
    let usersSaved = 0, updated = 0, analyzed = 0;
    const inserts: UpsertPostInput[] = [];
    for (const { post, user, name, existing, at } of plan.result) {
      if (!existing) {
        usersSaved += Number(insertUser.run(post.authorId, user, name, now).changes);
        inserts.push(post);
        continue;
      }
      const m = post.metrics!;
      const quote = post.references?.[0]?.id ?? null;
      const changed = refresh.run(m.replyCount ?? null, m.repostCount ?? null, m.likeCount ?? null,
        m.impressionCount ?? null, m.bookmarkCount ?? null, post.searchKeyword ?? null,
        Number(post.isMention), Number(post.isReply), post.conversationId ?? null, post.rootPostId ?? null,
        at, post.id, at).changes;
      if (changed && quote) addQuote.run({ ":quote": quote, ":post": post.id });
      updated += Number(changed);
    }
    const inserted = store.upsertPosts(inserts, now, { reconcile: false });
    const old = store.queryAll<{
      id: string; text: string | null; title: string | null; availability: string; search_keyword: string | null;
    }>(`SELECT id,text,title,availability,search_keyword FROM posts
        WHERE source='x' AND created_at>=? AND created_at<?
        AND analyzer_version LIKE 'heuristic-%' AND analyzer_version<>?`, [start, end, ANALYZER_VERSION]);
    for (const row of old) {
      const a = analyzePostText(row.text, row.availability, { title: row.title, searchKeyword: row.search_keyword });
      updateAnalysis.run(a.sentiment, a.score, a.validity, JSON.stringify(a.themes),
        JSON.stringify(a.products), JSON.stringify(a.opinionTags), a.analyzerVersion, row.id);
      analyzed++;
    }
    if (updated || analyzed) store.setMeta("last_updated_at", now);
    const summary = `Public X sample [${start}, ${end}). ${inserted} new, ${updated} refreshed, ${analyzed} reclassified, ${plan.unverified} unverified, ${plan.unrelated} excluded.`;
    store.finishSyncRun(run, {
      status: "partial", summary, postsSaved: inserted + updated, usersSaved,
      postsFetched: plan.result.length, httpRequests: 0, estimatedUsd: 0,
    });
    return { inserted, updated, analyzed, usersSaved };
  });
}

function audit(store: LocalSqliteStore) {
  if (store.queryOne("PRAGMA integrity_check")?.integrity_check !== "ok" || store.queryOne("PRAGMA foreign_key_check")) {
    throw new Error("SQLite check failed");
  }
  if (store.queryOne("SELECT id FROM posts WHERE source!='x' LIMIT 1")) throw new Error("Expected X database only");
  const ids = new Set(store.queryAll<{ id: string }>("SELECT id FROM posts").map(row => row.id));
  const cursors = store.queryAll<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%cursor%'")
    .map(({ name }) => store.queryAll('SELECT * FROM "' + name.replaceAll('"', '""') + '"'));
  const totals = store.queryOne(`SELECT COUNT(*) AS posts, SUM(is_target_authored) AS authored,
    SUM(is_mention) AS mentions, SUM(is_reply) AS replies, SUM(is_quote) AS quotes,
    SUM(CASE WHEN search_keyword='$MSFT' THEN 1 ELSE 0 END) AS market,
    MAX(created_at) AS newest FROM posts`);
  return { ids, cursors: JSON.stringify(cursors), totals };
}

async function main() {
  const { values } = parseArgs({ options: {
    dir: { type: "string" }, db: { type: "string" }, from: { type: "string" }, until: { type: "string" },
    skip: { type: "string", multiple: true },
    "market-from": { type: "string" }, fetch: { type: "string" }, apply: { type: "boolean" },
    "dry-run": { type: "boolean" }, capture: { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) {
    console.log("sync:observations --dir DIR --from ISO --until ISO [--market-from ISO] [--fetch N] [--db FILE] [--apply]");
    console.log("Use --capture with --dir, --from and --until to open a local checkpoint form. Stop with Ctrl+C.");
    console.log("Repeat --skip ID to exclude inaccessible posts and matching authors from verification.");
    console.log("Default is offline preview. --fetch writes a local oEmbed cache. --apply installs an audited copy.");
    return;
  }
  const start = Date.parse(values.from ?? "");
  const end = Date.parse(values.until ?? "");
  const marketStart = Date.parse(values["market-from"] ?? values.from ?? "");
  const limit = Number(values.fetch ?? 0);
  if (values.apply && (values["dry-run"] || limit > 0)) {
    throw new Error("Review --fetch results before using --apply on its own.");
  }
  if (!values.dir || !(start < end) || !(marketStart >= start && marketStart < end) ||
    !Number.isInteger(limit) || limit < 0 || limit > 1000) {
    throw new Error("Check directory, [from,until) bounds, market start and fetch count (0–1000).");
  }
  if (values.capture && (values.apply || values["dry-run"] || values.fetch !== undefined || values.skip || values.db)) {
    throw new Error("Use --capture separately from preview, verification and install.");
  }
  const requested = resolve(values.dir);
  const isPublic = (path: string) => path === resolve("public") || path.startsWith(resolve("public") + sep);
  if (isPublic(requested)) throw new Error("Keep checkpoints outside public.");
  if (values.capture) mkdirSync(requested, { recursive: true, mode: 0o700 });
  const dir = realpathSync(requested);
  if (isPublic(dir)) throw new Error("Keep checkpoints outside public.");
  if (values.capture) {
    const form = observationForm(dir, start, end);
    form.listen(0, "127.0.0.1", () => {
      const address = form.address();
      if (address && typeof address !== "string") {
        console.log(`Local observations at http://127.0.0.1:${address.port}/ · Stop with Ctrl+C`);
      }
    });
    return;
  }
  const path = resolveDefaultDbPath(values.db);
  if (!existsSync(path) || basename(path) === "xhs.sqlite") {
    throw new Error("Provide a pre-existing X database and a private working directory outside public.");
  }
  const skip = new Set(values.skip ?? []);
  if (![...skip].every(isPostId)) throw new Error("Use numeric status IDs with --skip");
  const rows = observations(dir, start, end);
  const original = readFileSync(path);
  const source = new LocalSqliteStore(path, { readOnly: true });
  const { baseline, plan } = await (async () => {
    try {
      const baseline = audit(source);
      const cache = await publicPosts(dir, source, rows, limit, skip);
      return { baseline, plan: candidates(source, rows, cache, marketStart) };
    } finally {
      source.close();
    }
  })();
  console.log("Before", baseline.totals);
  console.log({ accepted: plan.result.length, unverified: plan.unverified, excluded: plan.unrelated,
    market: plan.result.filter(r => r.post.searchKeyword === "$MSFT").length, paidRequests: 0 });
  if (!plan.result.length) throw new Error("No verified public matches");
  const temp = mkdtempSync(join(dir, "review-"));
  const candidate = join(temp, "candidate.sqlite");
  copyFileSync(path, candidate);
  const next = new LocalSqliteStore(candidate);
  try {
    const diff = updateStore(next, plan, new Date(start).toISOString(), new Date(end).toISOString());
    const after = audit(next);
    const lost = [...baseline.ids].some(id => !after.ids.has(id));
    if (lost || after.ids.size !== baseline.ids.size + diff.inserted || after.cursors !== baseline.cursors) {
      throw new Error("Unexpected change to original IDs or paid cursors");
    }
    console.log("Changes", diff, "After", after.totals);
    console.log("Market sentiment", next.queryAll(`SELECT sentiment, COUNT(*) AS n FROM posts
      WHERE search_keyword='$MSFT' GROUP BY sentiment`));
  } finally {
    next.close();
  }
  if (!values.apply) {
    console.log("Preview only", candidate);
    return;
  }
  if (!readFileSync(path).equals(original) || ["-wal", "-journal"].some(s => existsSync(path + s))) {
    throw new Error("Source has changed or is busy. Run another preview.");
  }
  copyFileSync(path, join(temp, "before.sqlite"));
  renameSync(candidate, path);
  console.log("Saved", path, "Backup", temp);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Public import failed");
  process.exitCode = 1;
});
