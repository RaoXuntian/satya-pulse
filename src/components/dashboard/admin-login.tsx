"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export function AdminLogin() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true); setError("");
    try {
      const response = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
      setPassword("");
      if (!response.ok) {
        setError(response.status === 429 ? "登录尝试过多，请 15 分钟后重试。" : response.status === 503 ? "管理员登录尚未配置。" : "密码错误或登录失败。");
        return;
      }
      router.replace("/admin"); router.refresh();
    } catch { setError("无法连接，请稍后重试。"); }
    finally { setPending(false); }
  }
  return <section className="mx-auto max-w-md rounded-xl border bg-white p-6">
    <h1 className="text-2xl font-semibold">管理员登录</h1>
    <p className="mt-3 text-sm text-muted-foreground">公开页面无需登录。只有管理员可启动数据同步；无需 X 账号。</p>
    <form onSubmit={submit} className="mt-6 space-y-4">
      <label htmlFor="admin-password" className="block text-sm font-medium">管理员密码</label>
      <input id="admin-password" type="password" autoComplete="current-password" required maxLength={1024} className="input w-full" value={password} onChange={event => setPassword(event.target.value)} />
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      <Button type="submit" disabled={pending || !password}>{pending ? "登录中…" : "登录"}</Button>
    </form>
  </section>;
}
