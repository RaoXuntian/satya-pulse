"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  BrowserSqliteConnection,
  openBrowserSqliteDatabase,
  SqliteNotFoundError,
} from "@/lib/sqlite/browser-db";
import { siteAssetPath } from "@/lib/site-path";
import { getTargetProfile } from "@/lib/sqlite/queries";
import type { SqlExecutor, UserProfile } from "@/lib/sqlite/schema";

export type SqliteLoadState =
  | { readonly status: "loading" }
  | { readonly status: "missing" }
  | { readonly status: "error"; readonly message: string }
  | {
      readonly status: "ready";
      readonly db: SqlExecutor;
      readonly byteSize: number;
      readonly target: UserProfile;
      readonly lastUpdatedAt: string | null;
      readonly reloadCount: number;
    };

interface SqliteContextValue {
  readonly state: SqliteLoadState;
  readonly reloading: boolean;
  readonly reload: () => void;
}

const SqliteContext = createContext<SqliteContextValue | null>(null);

export function SqliteProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SqliteLoadState>({ status: "loading" });
  const [reloading, setReloading] = useState(false);
  const [trigger, setTrigger] = useState(0);
  const currentConn = useRef<BrowserSqliteConnection | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (currentConn.current) {
      setReloading(true);
    } else {
      setState({ status: "loading" });
    }

    openBrowserSqliteDatabase({
      xUrl: `${siteAssetPath("/data/satya.sqlite")}?v=${trigger}`,
      xhsUrl: `${siteAssetPath("/data/xhs.sqlite")}?v=${trigger}`,
    })
      .then((conn) => {
        if (cancelled) {
          conn.close();
          return;
        }
        const prev = currentConn.current;
        currentConn.current = conn;
        prev?.close();

        const target = getTargetProfile(conn);
        const lastUpdatedRow = conn.queryOne<{ value: string }>(
          "SELECT value FROM app_meta WHERE key = 'last_updated_at'",
        );

        setState({
          status: "ready",
          db: conn,
          byteSize: conn.byteSize,
          target,
          lastUpdatedAt: lastUpdatedRow?.value ?? null,
          reloadCount: trigger,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof SqliteNotFoundError) {
          setState({ status: "missing" });
        } else {
          setState({
            status: "error",
            message: err instanceof Error ? err.message : "Failed to open SQLite file",
          });
        }
      })
      .finally(() => {
        if (!cancelled) setReloading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [trigger]);

  useEffect(() => {
    return () => {
      currentConn.current?.close();
      currentConn.current = null;
    };
  }, []);

  const reload = useCallback(() => {
    setTrigger((n) => n + 1);
  }, []);

  const value = useMemo(() => ({ state, reloading, reload }), [state, reloading, reload]);
  return <SqliteContext.Provider value={value}>{children}</SqliteContext.Provider>;
}

export function useSqlite(): SqliteContextValue {
  const ctx = useContext(SqliteContext);
  if (!ctx) throw new Error("SqliteProvider is required");
  return ctx;
}
