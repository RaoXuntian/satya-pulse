"use client";

import initSqlJs, { type Database, type SqlJsStatic } from "sql.js/dist/sql-wasm-browser.js";
import type { SqlExecutor, SqlScalar } from "./schema.ts";

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

function loadSqlJsEngine(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = initSqlJs({
      locateFile: (file: string) => `/wasm/${file}`,
    });
  }
  return sqlJsPromise;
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

export async function openBrowserSqliteDatabase(
  url = "/data/satya.sqlite",
): Promise<BrowserSqliteConnection> {
  const [SQL, response] = await Promise.all([
    loadSqlJsEngine(),
    fetch(url, { cache: "no-cache" }),
  ]);

  if (response.status === 404) {
    throw new SqliteNotFoundError();
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} loading ${url}`);
  }

  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  // Verify SQLite3 file magic header ("SQLite format 3\0")
  const magic = new TextDecoder("ascii").decode(bytes.subarray(0, 15));
  if (magic !== "SQLite format 3") {
    throw new SqliteNotFoundError();
  }

  const db = new SQL.Database(bytes);
  return new BrowserSqliteConnection(db, bytes.byteLength);
}
