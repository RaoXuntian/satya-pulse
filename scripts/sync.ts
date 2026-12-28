import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { LocalSqliteStore, resolveDefaultDbPath } from "../src/lib/sqlite/node-db.ts";
import { getDatabaseSummary } from "../src/lib/sqlite/queries.ts";
import { XApiClient } from "../src/lib/x/client.ts";
import { syncSatyaToSqlite, type SyncOptions, type SyncPreset } from "../src/lib/x/sync.ts";

function loadDotEnvIfPresent(filePath: string): void {
  if (!existsSync(filePath)) return;
  const content = readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function parseCliArgs(argv: readonly string[]): SyncOptions & { dbPath?: string } {
  const options: {
    preset?: SyncPreset;
    days?: number;
    refreshWindowDays?: number;
    maxTimelinePages?: number;
    maxMentionPages?: number;
    maxReplyPages?: number;
    maxActiveRoots?: number;
    maxRequests?: number;
    maxUsd?: number;
    maxOembedAuthors?: number;
    maxParentLookups?: number;
    includeAuthors?: boolean;
    includeReposts?: boolean;
    refreshProfile?: boolean;
    dbPath?: string;
  } = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--preset" && (next === "daily" || next === "standard")) {
      options.preset = next;
      i++;
    } else if (arg === "--days" && next) {
      options.days = Number(next);
      i++;
    } else if (arg === "--refresh-days" && next) {
      options.refreshWindowDays = Number(next);
      i++;
    } else if (arg === "--timeline-pages" && next) {
      options.maxTimelinePages = Number(next);
      i++;
    } else if (arg === "--mention-pages" && next) {
      options.maxMentionPages = Number(next);
      i++;
    } else if (arg === "--reply-pages" && next) {
      options.maxReplyPages = Number(next);
      i++;
    } else if (arg === "--active-roots" && next) {
      options.maxActiveRoots = Number(next);
      i++;
    } else if (arg === "--max-requests" && next) {
      options.maxRequests = Number(next);
      i++;
    } else if (arg === "--max-usd" && next) {
      options.maxUsd = Number(next);
      i++;
    } else if (arg === "--max-oembed" && next) {
      options.maxOembedAuthors = Number(next);
      i++;
    } else if (arg === "--include-authors") {
      options.includeAuthors = true;
    } else if (arg === "--no-reposts") {
      options.includeReposts = false;
    } else if (arg === "--resolve-parents") {
      options.maxParentLookups = 50;
    } else if (arg === "--refresh-profile") {
      options.refreshProfile = true;
    } else if (arg === "--db" && next) {
      options.dbPath = next;
      i++;
    } else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: npm run sync -- [options]
  --preset <daily|standard>  Cost preset (default: daily)
  --days <N>                 Initial lookback days when no cursor exists (default: 30)
  --refresh-days <N>         Window to refresh Satya post metrics & quotes (default: 15)
  --timeline-pages <N>       Max timeline pages (daily default: 1)
  --mention-pages <N>        Max mention pages (daily default: 1)
  --reply-pages <N>          Max reply pages per active root (daily default: 1)
  --active-roots <N>         Max roots checked for replies/quotes (daily default: 6)
  --max-requests <N>         Hard cap on paid X API HTTP requests (daily default: 12)
  --max-usd <N>              Hard cap on estimated USD spend (daily default: 0.50)
  --max-oembed <N>           Max authors enriched via free oEmbed (daily default: 30)
  --include-authors          Enable paid expansions=author_id ($0.01/user; off by default)
  --no-reposts               Exclude @satyanadella reposts from timeline
  --resolve-parents          Also fetch missing parent tweets (costs extra reads)
  --refresh-profile          Force refreshing @satyanadella profile
  --db <path>                Custom SQLite output path (default: public/data/satya.sqlite)`);
      process.exit(0);
    }
  }
  return options;
}

async function main() {
  const envLocalPath = path.resolve(process.cwd(), ".env.local");
  loadDotEnvIfPresent(envLocalPath);
  loadDotEnvIfPresent(path.resolve(process.cwd(), ".env"));

  const cli = parseCliArgs(process.argv.slice(2));
  const token = process.env.X_BEARER_TOKEN?.trim();
  if (!token) {
    console.error("Error: X_BEARER_TOKEN is not set. Add X_BEARER_TOKEN=... to .env.local and rerun `npm run sync`.");
    process.exit(1);
  }

  const dbPath = resolveDefaultDbPath(cli.dbPath);
  console.log(`Opening local SQLite database: ${dbPath}`);
  const store = new LocalSqliteStore(dbPath);

  try {
    const client = new XApiClient({
      bearerToken: token,
      refreshToken: process.env.X_REFRESH_TOKEN,
      clientId: process.env.X_CLIENT_ID,
      clientSecret: process.env.X_CLIENT_SECRET,
      envFilePath: envLocalPath,
    });

    const outcome = await syncSatyaToSqlite(store, client, cli);
    const summary = getDatabaseSummary(store);

    console.log("\n=== Satya Pulse SQLite Sync Summary ===");
    console.log(`Preset / Status : ${outcome.preset} / ${outcome.status}`);
    console.log(`Paid X Requests : ${outcome.httpRequests}`);
    console.log(`Free oEmbed     : ${outcome.oembedResolved} author(s) resolved (${outcome.oembedRequests} free calls, $0.00)`);
    console.log(`Fetched / Saved : ${outcome.postsFetched} fetched -> ${outcome.postsSaved} posts upserted, ${outcome.usersSaved} users upserted`);
    console.log(`Estimated Spend : ~$${outcome.estimatedUsd.toFixed(3)} USD (UTC-day deduplicated estimate)`);
    console.log(
      `SQLite Totals   : ${summary.counts.totalPosts} total posts (${summary.counts.authoredPosts} Satya-authored, ${summary.counts.mentionPosts} mentions, ${summary.counts.replyPosts} replies, ${summary.counts.quotePosts} quotes) across ${summary.counts.totalUsers} users`,
    );
    if (outcome.trendingRoots.length > 0) {
      console.log(`Trending Roots  :`);
      for (const root of outcome.trendingRoots.slice(0, 5)) {
        console.log(
          `  - ${root.id}: +${root.likeDelta} likes, +${root.repostDelta} reposts, +${root.replyDelta} replies, +${root.quoteDelta} quotes`,
        );
      }
    }
    if (outcome.warnings.length > 0) {
      console.log(`Warnings (${outcome.warnings.length}):`);
      for (const warning of outcome.warnings) {
        console.log(`  - ${warning}`);
      }
    }
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error("\nSync failed:", error instanceof Error ? error.message : String(error));
  process.exit(1);
});
