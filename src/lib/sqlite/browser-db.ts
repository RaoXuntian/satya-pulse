"use client";

import initSqlJs, { type Database, type SqlJsStatic } from "sql.js/dist/sql-wasm-browser.js";
import { siteAssetPath } from "../site-path.ts";
import type { SqlExecutor, SqlScalar } from "./schema.ts";

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

function loadSqlJsEngine(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = initSqlJs({
      locateFile: (file: string) => siteAssetPath(`/wasm/${file}`),
    });
  }
  return sqlJsPromise;
}

function getColumnSet(db: Database, table: string): Set<string> {
  const stmt = db.prepare(`PRAGMA table_info(${table})`);
  const cols = new Set<string>();
  try {
    while (stmt.step()) {
      const obj = stmt.getAsObject();
      if (typeof obj.name === "string") {
        cols.add(obj.name);
      }
    }
  } finally {
    stmt.free();
  }
  return cols;
}

export function ensureBrowserSchemaV2(db: Database): void {
  const userCols = getColumnSet(db, "users");
  if (userCols.size > 0 && !userCols.has("source")) {
    db.exec("ALTER TABLE users ADD COLUMN source TEXT NOT NULL DEFAULT 'x';");
  }

  const postCols = getColumnSet(db, "posts");
  if (postCols.size === 0) return;

  const additions: readonly [string, string][] = [
    ["source", "ALTER TABLE posts ADD COLUMN source TEXT NOT NULL DEFAULT 'x';"],
    ["title", "ALTER TABLE posts ADD COLUMN title TEXT;"],
    ["source_url", "ALTER TABLE posts ADD COLUMN source_url TEXT;"],
    ["search_keyword", "ALTER TABLE posts ADD COLUMN search_keyword TEXT;"],
    ["product_tags_json", "ALTER TABLE posts ADD COLUMN product_tags_json TEXT NOT NULL DEFAULT '[]';"],
    ["opinion_tags_json", "ALTER TABLE posts ADD COLUMN opinion_tags_json TEXT NOT NULL DEFAULT '[]';"],
    ["opinion_summary", "ALTER TABLE posts ADD COLUMN opinion_summary TEXT;"],
  ];

  for (const [col, ddl] of additions) {
    if (!postCols.has(col)) {
      db.exec(ddl);
    }
  }
}

const USERS_COLUMNS =
  "id, source, username, name, avatar_url, verified_type, followers_count, following_count, tweet_count, updated_at";

const POSTS_COLUMNS = [
  "id",
  "id_num",
  "source",
  "author_id",
  "title",
  "text",
  "lang",
  "created_at",
  "created_day",
  "conversation_id",
  "source_url",
  "search_keyword",
  "availability",
  "is_target_authored",
  "is_mention",
  "is_reply",
  "is_quote",
  "is_repost",
  "reply_to_id",
  "quoted_id",
  "root_post_id",
  "reply_depth",
  "discovered_via",
  "like_count",
  "repost_count",
  "reply_count",
  "quote_count",
  "bookmark_count",
  "impression_count",
  "sentiment",
  "sentiment_score",
  "analysis_validity",
  "themes_json",
  "product_tags_json",
  "opinion_tags_json",
  "opinion_summary",
  "analyzer_version",
  "references_json",
  "collected_at",
  "updated_at",
].join(", ");

const CURSORS_COLUMNS =
  "stream_key, since_id, next_token, last_known_count, last_synced_at, status, error_detail";

const RUNS_COLUMNS_NO_ID =
  "mode, started_at, finished_at, http_requests, posts_fetched, posts_saved, users_saved, estimated_usd, status, summary";

/**
 * Merges a secondary sql.js Database (e.g., xhs.sqlite) into mainDb (e.g., satya.sqlite)
 * using explicit column lists so v1-migrated ALTER TABLE layouts and fresh v2 layouts
 * align safely with zero column mismatch.
 */
export function mergeSecondaryDatabase(mainDb: Database, secondaryDb: Database): void {
  ensureBrowserSchemaV2(mainDb);
  ensureBrowserSchemaV2(secondaryDb);

  const listResult = secondaryDb.exec("PRAGMA database_list;");
  const vfile = listResult[0]?.values?.[0]?.[2];
  if (typeof vfile !== "string" || !vfile) {
    return;
  }

  const escapedPath = vfile.replaceAll("'", "''");
  mainDb.exec(`ATTACH DATABASE '${escapedPath}' AS xhs_ext;`);
  try {
    mainDb.exec(`
      INSERT OR REPLACE INTO main.users (${USERS_COLUMNS})
      SELECT ${USERS_COLUMNS} FROM xhs_ext.users;

      INSERT OR REPLACE INTO main.posts (${POSTS_COLUMNS})
      SELECT ${POSTS_COLUMNS} FROM xhs_ext.posts;

      INSERT OR REPLACE INTO main.sync_cursors (${CURSORS_COLUMNS})
      SELECT ${CURSORS_COLUMNS} FROM xhs_ext.sync_cursors;

      INSERT INTO main.sync_runs (${RUNS_COLUMNS_NO_ID})
      SELECT ${RUNS_COLUMNS_NO_ID} FROM xhs_ext.sync_runs;
    `);

    const extUpdated = mainDb.exec(
      "SELECT value FROM xhs_ext.app_meta WHERE key = 'last_updated_at' LIMIT 1;",
    )[0]?.values?.[0]?.[0];

    if (typeof extUpdated === "string" && extUpdated) {
      const mainUpdated = mainDb.exec(
        "SELECT value FROM main.app_meta WHERE key = 'last_updated_at' LIMIT 1;",
      )[0]?.values?.[0]?.[0];
      if (typeof mainUpdated !== "string" || extUpdated > mainUpdated) {
        const escapedVal = extUpdated.replaceAll("'", "''");
        mainDb.exec(
          `INSERT INTO main.app_meta (key, value) VALUES ('last_updated_at', '${escapedVal}')
           ON CONFLICT(key) DO UPDATE SET value = excluded.value;`,
        );
      }
    }
  } finally {
    mainDb.exec("DETACH DATABASE xhs_ext;");
  }
}

export class BrowserSqliteConnection implements SqlExecutor {
  private readonly db: Database;
  readonly byteSize: number;

  constructor(db: Database, byteSize: number) {
    this.db = db;
    this.byteSize = byteSize;
  }

  close(): void {
    this.db.close();
  }

  queryAll<T extends Record<string, SqlScalar>>(sql: string, params: readonly SqlScalar[] = []): T[] {
    const stmt = this.db.prepare(sql);
    try {
      if (params.length > 0) {
        stmt.bind(params);
      }
      const rows: T[] = [];
      while (stmt.step()) {
        const obj = stmt.getAsObject();
        const plain: Record<string, SqlScalar> = {};
        for (const [k, v] of Object.entries(obj)) {
          plain[k] = v instanceof Uint8Array ? new TextDecoder().decode(v) : v;
        }
        rows.push(plain as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  queryOne<T extends Record<string, SqlScalar>>(sql: string, params: readonly SqlScalar[] = []): T | null {
    const stmt = this.db.prepare(sql);
    try {
      if (params.length > 0) {
        stmt.bind(params);
      }
      if (!stmt.step()) return null;
      const obj = stmt.getAsObject();
      const plain: Record<string, SqlScalar> = {};
      for (const [k, v] of Object.entries(obj)) {
        plain[k] = v instanceof Uint8Array ? new TextDecoder().decode(v) : v;
      }
      return plain as T;
    } finally {
      stmt.free();
    }
  }
}

export class SqliteNotFoundError extends Error {
  constructor() {
    super("sqlite_not_found");
    this.name = "SqliteNotFoundError";
  }
}

async function fetchSqliteBytes(url: string): Promise<Uint8Array | null> {
  const response = await fetch(url, { cache: "no-cache" });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} loading ${url}`);
  }
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  // Verify SQLite3 file magic header ("SQLite format 3\0")
  const magic = new TextDecoder("ascii").decode(bytes.subarray(0, 15));
  if (magic !== "SQLite format 3") {
    return null;
  }
  return bytes;
}

export async function openBrowserSqliteDatabase(
  options?: string | { readonly xUrl?: string; readonly xhsUrl?: string },
): Promise<BrowserSqliteConnection> {
  if (typeof options === "string") {
    const [SQL, bytes] = await Promise.all([loadSqlJsEngine(), fetchSqliteBytes(options)]);
    if (!bytes) throw new SqliteNotFoundError();
    const db = new SQL.Database(bytes);
    ensureBrowserSchemaV2(db);
    return new BrowserSqliteConnection(db, bytes.byteLength);
  }

  const xUrl = options?.xUrl ?? siteAssetPath("/data/satya.sqlite");
  const xhsUrl = options?.xhsUrl ?? siteAssetPath("/data/xhs.sqlite");

  const [SQL, xBytes, xhsBytes] = await Promise.all([
    loadSqlJsEngine(),
    fetchSqliteBytes(xUrl),
    fetchSqliteBytes(xhsUrl),
  ]);

  if (!xBytes && !xhsBytes) {
    throw new SqliteNotFoundError();
  }

  if (xBytes && xhsBytes) {
    const mainDb = new SQL.Database(xBytes);
    const xhsDb = new SQL.Database(xhsBytes);
    try {
      mergeSecondaryDatabase(mainDb, xhsDb);
    } finally {
      xhsDb.close();
    }
    return new BrowserSqliteConnection(mainDb, xBytes.byteLength + xhsBytes.byteLength);
  }

  const singleBytes = (xBytes ?? xhsBytes)!;
  const db = new SQL.Database(singleBytes);
  ensureBrowserSchemaV2(db);
  return new BrowserSqliteConnection(db, singleBytes.byteLength);
}
