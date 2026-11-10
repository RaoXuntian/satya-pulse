"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "./language";

export function useXLogin(active: boolean) {
  const [state, setState] = useState({ enabled: false, signedIn: false, error: false });
  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/session", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("login_unavailable");
      const data: unknown = await response.json();
      if (!data || typeof data !== "object" || !("enabled" in data) || !("signedIn" in data) ||
          typeof data.enabled !== "boolean" || typeof data.signedIn !== "boolean") throw new Error("invalid_response");
      setState({ enabled: data.enabled, signedIn: data.signedIn, error: false });
    } catch { setState({ enabled: false, signedIn: false, error: true }); }
  }, []);
  useEffect(() => {
    if (!active) return;
    void refresh();
    const focus = () => { void refresh(); };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [active, refresh]);
  const logout = async () => {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("logout_failed");
      setState({ enabled: true, signedIn: false, error: false });
    } catch { setState(value => ({ ...value, error: true })); }
  };
  return { ...state, signedIn: active && state.enabled && state.signedIn, logout };
}

export function XLoginControl({ login }: { login: ReturnType<typeof useXLogin> }) {
  const { t } = useLanguage();
  if (login.error) return <span role="alert" className="text-xs text-rose-800">{t("X login is unavailable. Browse cached data when available.")}</span>;
  if (!login.enabled) return null;
  return login.signedIn
    ? <Button variant="outline" size="sm" onClick={() => void login.logout()}>{t("Sign out of X session")}</Button>
    : <Button asChild variant="outline" size="sm"><a href="/api/auth/x/start">{t("Sign in with X to refresh")}</a></Button>;
}
