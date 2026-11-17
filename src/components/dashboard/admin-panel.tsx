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
  outside_7d_window: "已超出 7 天窗口，无法补齐",
  invalid_input: "参数无效，请检查天数并重新确认。",
  live_unavailable: "冷启动仅支持已授权的 Live 环境。",
};
function safeError(code: string) { return Object.hasOwn(errorText, code) ? errorText[code] : "操作未确认。请查看已保存进度后重试。"; }
const statusText: Record<string, string> = {
  running: "采集中", paused: "已暂停", completed: "已完整采集", incomplete: "已结束（覆盖不完整）",
  incomplete_coverage: "存在截断或窗口缺口", pending: "等待采集", exhausted: "已采集至窗口末尾",
  outside_7d_window: "已超出 7 天窗口，无法补齐", truncated_by_limit: "达到每流页数上限",
  provider_partial_errors: "接口返回部分错误，等待检查点重试",
  rate_limited: "接口限流", stopped_budget_cap: "达到费用硬上限", stopped_x_credits_exhausted: "X 额度已用尽",
  stopped_no_progress: "本批次无有效进展，任务已暂停", author_lookup_unavailable: "作者资料接口不可用",
};
function statusLabel(status: string) { return Object.hasOwn(statusText, status) ? `${statusText[status]}（${status}）` : status; }

export function AdminPanel() {
  const router = useRouter();
  const { mode, sync } = useDashboard();
  const [view, setView] = useState<ColdStartView>();
  const [days, setDays] = useState<3 | 5 | 7>(3);
  const [confirmation, setConfirmation] = useState<ColdStartView["options"][number]>();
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
      } else setConfirmation(undefined);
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
            <select className="input ml-2" value={days} disabled={running || pending} onChange={event => { setDays(Number(event.target.value) as 3 | 5 | 7); setConfirmation(undefined); }}>
              {[3, 5, 7].map(value => <option value={value} key={value}>最近 {value} 天{value === 7 ? "（接口上限）" : ""}</option>)}
            </select>
          </label>
          <Button disabled={!option?.windowStart || !option.windowEnd || running || pending || sync.pending} onClick={() => setConfirmation(option)}>冷启动采集</Button>
          <Button variant="outline" onClick={() => void refresh()}>刷新进度</Button>
        </div>
        {option && <p className="mt-3 text-sm">共享费用硬上限：${option.budgetUsd.toFixed(2)} USD；每流最多 {option.maxPagesPerStream} 页，每页最多 100 条。预估最高成本：{option.estimatedCostUsd === null ? "未验证，以 X 账单为准" : `$${option.estimatedCostUsd.toFixed(2)} USD`}，不是精确账单。估算单价：帖子 $0.005、作者 $0.01；达到预算上限即停止。</p>}
        {confirmation && <div role="dialog" aria-modal="false" aria-labelledby="cold-confirm" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4">
          <h3 id="cold-confirm" className="font-semibold">确认启动 {days} 天冷启动？</h3>
          <p className="my-3 break-words text-sm">所选 UTC 范围：{confirmation.windowStart} → {confirmation.windowEnd}。实际采集窗口以开始时服务器冻结的时间为准，恢复时不会滚动窗口。</p>
          <p className="my-3 text-sm">搜索接口最多支持最近 7 天；窗口之外的旧数据无法补采，不能保证完整覆盖。此操作会消耗 X API 读取额度。共享费用硬上限 ${confirmation.budgetUsd.toFixed(2)} USD；每流最多 {confirmation.maxPagesPerStream} 页。最高成本 {confirmation.estimatedCostUsd === null ? "未验证" : `$${confirmation.estimatedCostUsd.toFixed(2)} USD`}。仅使用已授权的官方接口。</p>
          <div className="flex flex-wrap gap-2"><Button disabled={pending || running || sync.pending} onClick={() => void mutate()}>确认并开始</Button><Button variant="outline" disabled={pending} onClick={() => setConfirmation(undefined)}>取消</Button></div>
        </div>}
        {run && <section aria-label="冷启动进度" aria-live="polite" className="mt-5 space-y-3">
          <p className="break-all font-mono text-xs">任务 {run.id}</p>
          <p>状态：{statusLabel(run.status)} · 已结束数据流 {run.finishedSlices}/{run.totalSlices} · 返回资源 {run.reads}</p>
          {run.storedPosts !== undefined && <p>已保存去重帖子：{run.storedPosts}</p>}
          <p>已计费估算 ${run.spendUsd.toFixed(2)} · 预留 ${run.reservedUsd.toFixed(2)} · 剩余 ${run.remainingUsd.toFixed(2)} / ${run.budgetUsd.toFixed(2)} USD</p>
          <progress aria-label="已结束数据流" className="w-full" max={Math.max(1, run.totalSlices)} value={run.finishedSlices} />
          <p className="break-words text-xs">固定 UTC 窗口：{run.from} → {run.to}</p>
          {run.stopReason && <p className="text-sm text-amber-900">停止原因：{statusLabel(run.stopReason)}</p>}
          {run.resumable && <Button disabled={pending || sync.pending} onClick={() => void mutate(true)}>继续采集</Button>}
          <div className="overflow-x-auto"><table className="w-full text-left text-xs"><caption className="sr-only">冷启动分片详情</caption><thead><tr><th>数据流</th><th>UTC 窗口</th><th>状态</th><th>页数</th><th>返回条数</th><th>已保存条数</th><th>错误与警告</th></tr></thead><tbody>{run.slices.map(slice => <tr key={slice.index}><td className="py-2">{slice.key === "author_lookup" ? "作者资料补全（author_lookup）" : slice.key}</td><td>{slice.from} → {slice.to}</td><td>{statusLabel(slice.status)}</td><td>{slice.pages ?? "—"}</td><td>{slice.resultCount ?? slice.reads}</td><td>{slice.storedCount ?? "—"}</td><td>{[...(slice.partialErrors ?? []).map(problem => `${problem.errorTitle ?? problem.errorType ?? "Provider warning"}${problem.httpStatus ? ` (HTTP ${problem.httpStatus})` : ""}`), ...(slice.authorErrors ?? []).map(error => `${error.externalId}: ${error.problem.errorTitle ?? error.problem.errorType ?? "Profile unresolved"}${error.problem.httpStatus ? ` (HTTP ${error.problem.httpStatus})` : ""}`)].join("; ") || "—"}</td></tr>)}</tbody></table></div>
          {run.ledger && <div className="overflow-x-auto"><table className="w-full text-left text-xs"><caption className="py-2 text-left font-semibold">共享每日计费台账（UTC）</caption><thead><tr><th>日期</th><th>帖子资源</th><th>作者资源</th><th>估算 USD</th><th>预留 USD</th></tr></thead><tbody>{run.ledger.map(day => <tr key={day.day}><td className="py-2">{day.day}</td><td>{day.posts}</td><td>{day.authors}</td><td>{day.chargedUsd.toFixed(3)}</td><td>{day.reservedUsd.toFixed(3)}</td></tr>)}</tbody></table></div>}
        </section>}
      </>}
    </section>
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
  </div>;
}
