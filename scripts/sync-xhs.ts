import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { resolveLlmConfigFromEnv } from "../src/lib/analyze/llm.ts";
import { LocalSqliteStore, resolveDefaultXhsDbPath } from "../src/lib/sqlite/node-db.ts";
import { getDatabaseSummary, getOverviewStats } from "../src/lib/sqlite/queries.ts";
import { XhsMcpClient } from "../src/lib/xhs/client.ts";
import { DEFAULT_XHS_KEYWORDS, syncXhsToSqlite } from "../src/lib/xhs/sync.ts";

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

interface CliArgs {
  mcpUrl?: string;
  keywords?: string[];
  days?: number;
  notesPerKeyword?: number;
  maxDetails?: number;
  delayMs?: number;
  jitterMs?: number;
  dbPath?: string;
  useLlm?: boolean;
  checkOnly?: boolean;
  qrcodePath?: string;
}

function parseCliArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--mcp-url" && next) {
      args.mcpUrl = next;
      i++;
    } else if (arg === "--keywords" && next) {
      args.keywords = next.split(",").map((s) => s.trim()).filter(Boolean);
      i++;
    } else if (arg === "--days" && next) {
      args.days = Number(next);
      i++;
    } else if (arg === "--notes-per-keyword" && next) {
      args.notesPerKeyword = Number(next);
      i++;
    } else if (arg === "--max-details" && next) {
      args.maxDetails = Number(next);
      i++;
    } else if (arg === "--delay-ms" && next) {
      args.delayMs = Number(next);
      i++;
    } else if (arg === "--jitter-ms" && next) {
      args.jitterMs = Number(next);
      i++;
    } else if (arg === "--db" && next) {
      args.dbPath = next;
      i++;
    } else if (arg === "--qrcode" && next) {
      args.qrcodePath = next;
      i++;
    } else if (arg === "--llm") {
      args.useLlm = true;
    } else if (arg === "--no-llm") {
      args.useLlm = false;
    } else if (arg === "--check") {
      args.checkOnly = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: npm run sync:xhs -- [options]
  --check                     Check xiaohongshu-mcp connectivity & login status and exit
  --qrcode <output.png>       Fetch login QR code PNG from xiaohongshu-mcp and save to path
  --mcp-url <url>             Local xiaohongshu-mcp URL (default: http://127.0.0.1:18060)
  --keywords <k1,k2,...>      Comma-separated search keywords
                              (default: ${DEFAULT_XHS_KEYWORDS.join(",")})
  --days <N>                  Lookback window in days (default: 30; 0 disables filtering)
  --notes-per-keyword <N>     Max notes per keyword search (default: 8)
  --max-details <N>           Max full note + comment detail fetches (default: 20)
  --delay-ms <N>              Base delay between requests in ms (default: 1500)
  --jitter-ms <N>             Random extra delay jitter in ms (default: 600)
  --llm / --no-llm            Force enable/disable optional LLM opinion summary
                              (auto-enabled when LLM_API_KEY or OPENAI_API_KEY is set)
  --db <path>                 Custom SQLite output path (default: public/data/xhs.sqlite)`);
      process.exit(0);
    }
  }
  return args;
}

async function main() {
  loadDotEnvIfPresent(path.resolve(process.cwd(), ".env.local"));
  loadDotEnvIfPresent(path.resolve(process.cwd(), ".env"));

  const cli = parseCliArgs(process.argv.slice(2));
  const client = new XhsMcpClient({ baseUrl: cli.mcpUrl });

  if (cli.checkOnly) {
    const login = await client.checkLoginStatus();
    console.log(`xiaohongshu-mcp URL : ${client.baseUrl}`);
    console.log(`Logged In           : ${login.isLoggedIn ? "YES" : "NO"}`);
    if (login.nickname || login.userId) {
      console.log(`Account             : ${login.nickname ?? "—"} (${login.userId ?? "—"})`);
    }
    if (!login.isLoggedIn) {
      process.exit(1);
    }
    return;
  }

  if (cli.qrcodePath) {
    const qr = await client.getLoginQrcode();
    if (qr.isLoggedIn) {
      console.log("Already logged in.");
      return;
    }
    if (!qr.imageDataUrl) {
      throw new Error("xiaohongshu-mcp did not return a QR code image.");
    }
    const base64 = qr.imageDataUrl.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/u, "");
    const outPath = path.resolve(process.cwd(), cli.qrcodePath);
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, Buffer.from(base64, "base64"));
    console.log(`Saved login QR code to: ${outPath}`);
    console.log(`Expires in            : ${qr.timeoutSeconds}s`);
    return;
  }

  const dbPath = resolveDefaultXhsDbPath(cli.dbPath);
  const envLlm = resolveLlmConfigFromEnv();
  const llmConfig = cli.useLlm === false ? null : envLlm;

  if (cli.useLlm === true && !envLlm) {
    console.warn("Warning: --llm requested, but LLM_API_KEY / OPENAI_API_KEY is not set; using offline lexicon.");
  }

  console.log(`Opening Xiaohongshu SQLite database: ${dbPath}`);
  const store = new LocalSqliteStore(dbPath);

  try {
    const outcome = await syncXhsToSqlite(store, client, {
      keywords: cli.keywords,
      days: cli.days,
      maxNotesPerKeyword: cli.notesPerKeyword,
      maxDetailNotes: cli.maxDetails,
      delayMs: cli.delayMs,
      jitterMs: cli.jitterMs,
      llmConfig,
    });

    const summary = getDatabaseSummary(store);
    const xhsOverview = getOverviewStats(store, { source: "xhs" });

    console.log("\n=== Satya Pulse Xiaohongshu Sync Summary ===");
    console.log(`Status          : ${outcome.status}`);
    console.log(`Database File   : ${dbPath}`);
    console.log(`HTTP Requests   : ${outcome.httpRequests}`);
    console.log(`Notes / Comments: ${outcome.notesSaved} notes, ${outcome.commentsSaved} comments (${outcome.usersSaved} users upserted, ${outcome.skippedOutOfWindow} out-of-window skipped)`);
    console.log(`LLM Enrichment  : ${outcome.llmAnalyzed > 0 ? `${outcome.llmAnalyzed} item(s) analyzed` : "offline lexicon (zero cost)"}`);
    console.log(
      `XHS DB Totals   : ${summary.counts.totalPosts} total (${summary.counts.xhsNotes} notes, ${summary.counts.xhsComments} comments) across ${summary.counts.totalUsers} users`,
    );
    if (xhsOverview.productBreakdown.length > 0) {
      console.log("Top Products    :");
      for (const row of xhsOverview.productBreakdown.slice(0, 6)) {
        console.log(
          `  - ${row.product}: ${row.total} items (+${row.positive} / =${row.neutral} / -${row.negative}, avg ${row.averageScore ?? "—"})`,
        );
      }
    }
    if (outcome.warnings.length > 0) {
      console.log(`Warnings (${outcome.warnings.length}):`);
      for (const w of outcome.warnings) {
        console.log(`  - ${w}`);
      }
    }
  } finally {
    store.close();
  }
}

main().catch((error) => {
  console.error("\nXiaohongshu sync failed:", error instanceof Error ? error.message : String(error));
  process.exit(1);
});
