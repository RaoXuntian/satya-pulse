import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { LocalSqliteStore, resolveDefaultDbPath } from "../src/lib/sqlite/node-db.ts";
import { getDatabaseSummary } from "../src/lib/sqlite/queries.ts";
import { XApiClient } from "../src/lib/x/client.ts";
import { syncSatyaToSqlite } from "../src/lib/x/sync.ts";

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

function parseCliArgs(argv: readonly string[]) {
  const options: {
    days?: number;
    maxTimelinePages?: number;
    maxMentionPages?: number;
    maxReplyPages?: number;
    maxActiveRoots?: number;
    maxRequests?: number;
    dbPath?: string;
  } = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--days" && next) {
      options.days = Number(next);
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
    } else if (arg === "--db" && next) {
      options.dbPath = next;
      i++;
    } else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: npm run sync -- [options]
  --days <N>            Initial lookback days for timeline (default: 30; search/mentions capped to 7d)
  --timeline-pages <N>  Max timeline pages of 100 tweets (default: 2)
  --mention-pages <N>   Max mention pages of 100 tweets (default: 2)
  --reply-pages <N>     Max reply pages per active root conversation (default: 2)
  --active-roots <N>    Max recent 7d Satya posts to inspect for replies/quotes (default: 8)
  --max-requests <N>    Hard cap on X API HTTP requests for this run (default: 25)
  --db <path>           Custom SQLite output path (default: public/data/satya.sqlite)`);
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
    console.log(`Status          : ${outcome.status}`);
    console.log(`HTTP Requests   : ${outcome.httpRequests}`);
    console.log(`Fetched / Saved : ${outcome.postsFetched} fetched -> ${outcome.postsSaved} posts upserted, ${outcome.usersSaved} users upserted`);
    console.log(`Estimated Spend : ~$${outcome.estimatedUsd.toFixed(3)} USD (UTC-day deduplicated estimate)`);
    console.log(
      `SQLite Totals   : ${summary.counts.totalPosts} total posts (${summary.counts.authoredPosts} Satya-authored, ${summary.counts.mentionPosts} mentions, ${summary.counts.replyPosts} replies, ${summary.counts.quotePosts} quotes) across ${summary.counts.totalUsers} users`,
    );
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
