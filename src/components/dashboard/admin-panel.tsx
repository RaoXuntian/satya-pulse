"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useDashboard } from "./shell";
import { SyncControl } from "./sync-control";
import type { ColdStartView } from "@/lib/http/admin-cold-start";

const errorText: Record<string, string> = {
  unauthenticated: "登录已过期，请重新登录。",
  active_lease: "已有同步任务正在运行，未启动第二个任务。",
  rate_limited: "请求受到限制，请稍后恢复。",
  read_budget_exhausted: "读取预算已用尽，任务已停止。",
  invalid_input: "参数无效，请检查天数并重新确认。",
  live_unavailable: "冷启动仅支持已授权的 Live 环境。",
};
function safeError(code: string) { return Object.hasOwn(errorText, code) ? errorText[code] : "操作未确认。请查看已保存进度后重试。"; }

export function AdminPanel() {
  const router = useRouter();
  const { mode, sync } = useDashboard();
  const [view, setView] = useState<ColdStartView>();
  const [days, setDays] = useState<3 | 5 | 7>(3);
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/cold-start", { cache: "no-store" });
      if (response.status === 401) { router.replace("/admin/login"); return; }
      if (!response.ok) throw new Error("live_unavailable");
      setView(await response.json() as ColdStartView);
    } catch { setError("无法读取冷启动进度。读取失败不代表任务已停止。"); }
  }, [router]);
  useEffect(() => {
    if (mode !== "live") return;
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 2000);
    return () => clearInterval(timer);
  }, [mode, refresh]);
  async function mutate(resume = false) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError("");
    try {
      const response = await fetch(`/api/admin/cold-start${resume ? "/resume" : ""}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(resume ? { runId: view?.run?.id } : { days, confirmed: true }),
      });
      if (!response.ok) {
        const body = await response.json() as { error?: { code?: string } };
        const code = body.error?.code ?? "request_failed";
        setError(safeError(code));
        if (response.status === 401) router.replace("/admin/login");
      } else setConfirm(false);
      await refresh();
    } catch { setError("请求中断。后台任务可能仍在运行，请刷新进度，不要重复启动。"); }
    finally { busy.current = false; setPending(false); }
  }
  async function logout() {
    const response = await fetch("/api/auth/logout", { method: "POST" });
    if (response.ok || response.status === 401) { router.replace("/admin/login"); router.refresh(); }
    else setError("退出失败，请重试。");
  }
  const run = view?.run;
  const running = run?.status === "running";
  const option = view?.options.find(value => value.days === days);
  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-semibold">管理员控制台</h1><Button variant="outline" onClick={() => void logout()}>退出管理员登录</Button></div>
    <section className="rounded-xl border bg-white p-5">
      <h2 className="text-lg font-semibold">日常增量同步 · 最近 24 小时</h2>
      <p className="my-3 text-sm text-muted-foreground">手动启动一次有界同步。历史数据保持可读；不会自动扩大到冷启动窗口。</p>
      <SyncControl disabled={running || pending || (mode === "live" && !view)} />
    </section>
    <section className="rounded-xl border bg-white p-5" aria-labelledby="cold-start-heading">
      <h2 id="cold-start-heading" className="text-lg font-semibold">历史冷启动</h2>
      <p className="mt-2 text-sm text-muted-foreground">管理员确认后，服务器自动连续执行分片；关闭页面不会取消任务。服务重启后可恢复同一窗口与检查点。新增根帖可能增加数据流总数；返回条数不等于计费资源数。</p>
      {mode !== "live" ? <p className="mt-3 text-sm">Demo 不启动真实历史采集。</p> : <>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="text-sm">历史范围
            <select className="input ml-2" value={days} disabled={running || pending} onChange={event => { setDays(Number(event.target.value) as 3 | 5 | 7); setConfirm(false); }}>
              {[3, 5, 7].map(value => <option value={value} key={value}>{value} 天</option>)}
            </select>
          </label>
          <Button disabled={!view || running || pending || sync.pending} onClick={() => setConfirm(true)}>准备冷启动</Button>
          <Button variant="outline" onClick={() => void refresh()}>刷新进度</Button>
        </div>
        {option && <p className="mt-3 text-sm">共享费用硬上限：${option.budgetUsd.toFixed(2)} USD；每流最多 {option.maxPagesPerStream} 页，每页最多 100 条。预估最高成本：{option.estimatedCostUsd === null ? "未验证，以 X 账单为准" : `$${option.estimatedCostUsd.toFixed(2)} USD`}，不是精确账单。估算单价：帖子 $0.005、作者 $0.01；达到预算上限即停止。</p>}
        {confirm && <div role="dialog" aria-modal="false" aria-labelledby="cold-confirm" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4">
          <h3 id="cold-confirm" className="font-semibold">确认启动 {days} 天冷启动？</h3>
          <p className="my-3 text-sm">此操作会消耗 X API 读取额度。共享费用硬上限 ${option?.budgetUsd.toFixed(2) ?? "未知"} USD；每流最多 {option?.maxPagesPerStream ?? "未知"} 页。最高成本 {option?.estimatedCostUsd == null ? "未验证" : `$${option.estimatedCostUsd.toFixed(2)} USD`}。仅使用已授权的官方接口；不能保证完整覆盖。</p>
          <div className="flex flex-wrap gap-2"><Button disabled={pending || running || !option || sync.pending} onClick={() => void mutate()}>确认并开始</Button><Button variant="outline" disabled={pending} onClick={() => setConfirm(false)}>取消</Button></div>
        </div>}
        {run && <section aria-label="冷启动进度" aria-live="polite" className="mt-5 space-y-3">
          <p className="break-all font-mono text-xs">任务 {run.id}</p>
          <p>状态：{run.status} · 数据流 {run.completedSlices}/{run.totalSlices} · 返回帖子 {run.reads}</p>
          <p>已计费估算 ${run.spendUsd.toFixed(2)} · 预留 ${run.reservedUsd.toFixed(2)} · 剩余 ${run.remainingUsd.toFixed(2)} / ${run.budgetUsd.toFixed(2)} USD</p>
          <progress aria-label="已完成分片" className="w-full" max={Math.max(1, run.totalSlices)} value={run.completedSlices} />
          <p className="break-words text-xs">固定 UTC 窗口：{run.from} → {run.to}</p>
          {run.stopReason && <p className="text-sm text-amber-900">停止原因：{run.stopReason}</p>}
          {run.resumable && <Button disabled={pending || sync.pending} onClick={() => void mutate(true)}>恢复冷启动</Button>}
          <div className="overflow-x-auto"><table className="w-full text-left text-xs"><caption className="sr-only">冷启动分片详情</caption><thead><tr><th>数据流</th><th>UTC 窗口</th><th>状态</th><th>返回条数</th></tr></thead><tbody>{run.slices.map(slice => <tr key={slice.index}><td className="py-2">{slice.key}</td><td>{slice.from} → {slice.to}</td><td>{slice.status}</td><td>{slice.reads}</td></tr>)}</tbody></table></div>
        </section>}
      </>}
    </section>
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
  </div>;
}
