declare module "sql.js/dist/sql-wasm-browser.js" {
  export type SqlJsValue = number | string | Uint8Array | null;

  export interface SqlJsStatement {
    bind(values?: readonly SqlJsValue[] | Record<string, SqlJsValue>): boolean;
    step(): boolean;
    getAsObject(params?: readonly SqlJsValue[] | Record<string, SqlJsValue>): Record<string, SqlJsValue>;
    free(): boolean;
  }

  export class Database {
    constructor(data?: ArrayLike<number> | Buffer | null);
    prepare(sql: string, params?: readonly SqlJsValue[]): SqlJsStatement;
    exec(sql: string, params?: readonly SqlJsValue[]): { columns: string[]; values: SqlJsValue[][] }[];
    close(): void;
  }

  export interface SqlJsStatic {
    Database: typeof Database;
  }

  export interface SqlJsConfig {
    locateFile?: (file: string) => string;
  }

  export default function initSqlJs(config?: SqlJsConfig): Promise<SqlJsStatic>;
}

declare module "sql.js" {
  export {
    Database,
    default,
    type SqlJsConfig,
    type SqlJsStatement,
    type SqlJsStatic,
    type SqlJsValue,
  } from "sql.js/dist/sql-wasm-browser.js";
}
