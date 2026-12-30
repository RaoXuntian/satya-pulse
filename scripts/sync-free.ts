import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { parseArgs } from "node:util";
import { LocalSqliteStore, resolveDefaultDbPath } from "../src/lib/sqlite/node-db.ts";
import { extractPostIds, parsePostId } from "../src/lib/x/post-links.ts";
import { syncFree, type FreeSyncOptions } from "../src/lib/x/free-sync.ts";

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      "dry-run": { type: "boolean" },
      context: { type: "boolean" },
      msft: { type: "boolean" },
      file: { type: "string" },
      "reply-mentions": { type: "boolean" },
      "reply-to": { type: "string" },
      "quote-of": { type: "string" },
      db: { type: "string" },
      days: { type: "string" },
      limit: { type: "string" },
    },
  });
  if (values.help) {
    console.log(`Usage: npm run sync:free -- [options] [status URL or ID ...]
No input: discover @satyanadella posts and related discussions on GitHub and Hacker News.
With input: check only those public posts via X oEmbed. No API key or paid fallback.
  --dry-run          Preview matching posts without writing to SQLite
  --msft             Import verified $MSFT market posts from explicit links only
  --context          Only fetch posts Satya replied to or quoted in this database
  --db <path>        Database (default public/data/satya.sqlite)
  --days <1..365>    Discovery lookback, default 30 days
  --limit <1..100>   Maximum oEmbed requests, default 20
  --file <path|->    Read status links from a local text/HTML file or stdin
  --reply-mentions   All links are replies visibly addressed to @satyanadella on X, parent IDs unknown
  --reply-to <ID>    Mark all input posts as direct replies to a stored Satya post
  --quote-of <ID>    Mark all input posts as quotes of a stored Satya post`);
    return;
  }
  const manual = positionals.length > 0 || values.file !== undefined;
  if ((manual || values.context) && values.days !== undefined) throw new Error("--days applies only to discovery.");
  const ids = positionals.map(parsePostId);
  if (values.file !== undefined) {
    const text = readFileSync(values.file === "-" ? 0 : values.file, "utf8");
    const links = extractPostIds(text);
    if (!links.length) throw new Error("No X/Twitter status links found in the input.");
    ids.push(...links);
  }
  const reply = values["reply-to"];
  const quote = values["quote-of"];
  if (reply !== undefined && quote !== undefined) throw new Error("Choose one relationship per import.");
  let reference: FreeSyncOptions["reference"];
  if (reply !== undefined) reference = { type: "replied_to", id: parsePostId(reply) };
  if (quote !== undefined) reference = { type: "quoted", id: parsePostId(quote) };

  // Respect an existing system proxy on Node versions with native fetch proxy support.
  if (process.env.HTTPS_PROXY || process.env.https_proxy) http.setGlobalProxyFromEnv?.();
  const dbPath = resolveDefaultDbPath(values.db);
  const dryRun = values["dry-run"] ?? false;
  const store = dryRun && !existsSync(dbPath)
    ? new LocalSqliteStore()
    : new LocalSqliteStore(dbPath, { readOnly: dryRun });
  try {
    const result = await syncFree(store, {
      ids: manual ? ids : undefined,
      context: values.context,
      msft: values.msft,
      replyMentions: values["reply-mentions"],
      reference, dryRun,
      days: Number(values.days ?? 30),
      limit: Number(values.limit ?? 20),
    });
    console.log(`Free sync (${result.status}) · ${dbPath}`);
    for (const post of result.entries) {
      const linkOnly = /^https?:\/\/\S+$/.test(post.text);
      console.log(`[${post.source}] https://x.com/${post.username}/status/${post.id}${linkOnly ? " (link only)" : ""}`);
    }
    console.log(result.summary);
    console.log(dryRun ? `Dry run: ${result.entries.length} new, no writes.` : `Saved ${result.saved} new posts.`);
    console.log("Paid X API requests: 0 ($0.00)");
    for (const warning of result.warnings) console.warn(warning);
    if (result.status === "failed") process.exitCode = 1;
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error("Free sync failed:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
