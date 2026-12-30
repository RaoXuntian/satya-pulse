"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ChartNoAxesCombined,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/components/ui/utils";
import {
  loadMarketSeries,
  type MarketRow,
  type MarketSnapshot,
} from "@/lib/market/series";
import { siteAssetPath } from "@/lib/site-path";
import type { SqlExecutor } from "@/lib/sqlite/schema";
import { useLanguage } from "./language";
import { signed } from "./conversation-summary";

const currency = (n: number) => `$${n.toFixed(2)}`;
const changeLabel = (v: number | null) =>
  v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
const tint = (v: number | null) =>
  v === null || v === 0
    ? "text-slate-300"
    : v > 0
      ? "text-emerald-300"
      : "text-rose-300";

function Plot({
  days,
  index,
  select,
  changes,
  zh,
}: {
  days: MarketRow[];
  index: number;
  select: (i: number) => void;
  changes: boolean;
  zh: boolean;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(820);
  useEffect(() => {
    const element = area.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(195, Math.floor(entry.contentRect.width))),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const left = 49,
    right = width - 12,
    span = right - left;
  const step = span / days.length;
  const x = (i: number) => left + (i + 0.5) * step;
  const price = (row: MarketRow) => (changes ? row.change : row.price);
  const values = days.map(price).filter((v): v is number => v !== null);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 0;
  const pad = Math.max(1, (max - min) * 0.1);
  const hi = changes
    ? Math.max(1, Math.ceil(Math.max(Math.abs(min), Math.abs(max))))
    : Math.ceil(max + pad);
  const lo = changes ? -hi : Math.floor(min - pad);
  const y = (value: number) => 22 + ((hi - value) / (hi - lo)) * 92;
  const sentimentY = (v: number) => 196 - v * 0.4;
  const dots = days.flatMap((d, i) => {
    const v = price(d);
    return v === null ? [] : [{ i, y: y(v), live: d.provisional }];
  });
  const ticks = Math.min(days.length, Math.max(2, Math.floor(span / 86)));
  const current = days[index];
  const setAt = (clientX: number) => {
    const rect = area.current?.getBoundingClientRect();
    if (rect)
      select(
        Math.max(
          0,
          Math.min(
            days.length - 1,
            Math.floor((clientX - rect.left - left) / step),
          ),
        ),
      );
  };
  return (
    <div
      ref={area}
      className="mt-3 w-full touch-pan-y rounded-lg focus-visible:ring-1 focus-visible:ring-cyan-300"
      role="slider"
      tabIndex={0}
      aria-label={zh ? "选择美东日期" : "Select Eastern date"}
      aria-valuemin={1}
      aria-valuemax={days.length}
      aria-valuenow={index + 1}
      aria-valuetext={`${current.date} · ${changes ? changeLabel(current.change) : current.price === null ? "—" : currency(current.price)} · ${zh ? "净情绪" : "Net sentiment"} ${current.sentiment === null ? "—" : signed(current.sentiment)} · ${current.scored} ${zh ? "条有效样本" : "scored"}`}
      onPointerDown={(e) => setAt(e.clientX)}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse" || e.buttons === 1) setAt(e.clientX);
      }}
      onKeyDown={(e) => {
        const keys: Record<string, number> = {
          ArrowLeft: index - 1,
          ArrowDown: index - 1,
          ArrowRight: index + 1,
          ArrowUp: index + 1,
          Home: 0,
          End: days.length - 1,
        };
        if (Object.hasOwn(keys, e.key)) {
          e.preventDefault();
          select(Math.max(0, Math.min(days.length - 1, keys[e.key])));
        }
      }}
    >
      <svg
        aria-hidden="true"
        className="w-full cursor-crosshair select-none"
        viewBox={`0 0 ${width} 268`}
      >
        <defs>
          <linearGradient id="msft-price-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <g className="font-mono text-[10px]" fill="#94a3b8">
          <text x={left} y="11" fill="#67e8f9">
            {changes
              ? zh
                ? "日涨跌幅"
                : "DAILY RETURN"
              : zh
                ? "股价 · 美元"
                : "PRICE · USD"}
          </text>
          <text x={left} y="142" fill="#cbd5e1">
            {zh ? "加权净情绪 · 点" : "WEIGHTED NET SENTIMENT · PTS"}
          </text>
          {values.length > 0 &&
            [hi, (lo + hi) / 2, lo].map((v) => (
              <g key={v}>
                <line
                  x1={left}
                  y1={y(v)}
                  x2={right}
                  y2={y(v)}
                  stroke={v === 0 ? "#475569" : "#233146"}
                  strokeDasharray={v === 0 ? undefined : "3 4"}
                />
                <text x={left - 8} y={y(v) + 3} textAnchor="end">
                  {changes ? `${v}%` : v.toFixed(1)}
                </text>
              </g>
            ))}
          {[100, 0, -100].map((v) => (
            <g key={v}>
              <line
                x1={left}
                y1={sentimentY(v)}
                x2={right}
                y2={sentimentY(v)}
                stroke={v === 0 ? "#52637d" : "#233146"}
                strokeDasharray={v === 0 ? undefined : "3 4"}
              />
              <text x={left - 8} y={sentimentY(v) + 3} textAnchor="end">
                {signed(v)}
              </text>
            </g>
          ))}
          {Array.from({ length: ticks }, (_, i) =>
            ticks === 1 ? 0 : Math.round((i * (days.length - 1)) / (ticks - 1)),
          ).map((i, j) => (
            <text
              key={i}
              x={x(i)}
              y="257"
              textAnchor={
                ticks === 1
                  ? "middle"
                  : j === 0
                    ? "start"
                    : j === ticks - 1
                      ? "end"
                      : "middle"
              }
            >
              {days[i].date.slice(5).replace("-", "/")}
            </text>
          ))}
        </g>
        <rect
          x={x(index) - step / 2}
          y="16"
          width={step}
          height="225"
          fill="#a5f3fc"
          opacity="0.065"
        />
        {!changes && dots.length > 1 && (
          <path
            d={`M ${x(dots[0].i)} 114 ${dots.map((p) => `L ${x(p.i)} ${p.y}`).join(" ")} L ${x(dots.at(-1)!.i)} 114 Z`}
            fill="url(#msft-price-area)"
          />
        )}
        {dots.map((p, j) => {
          const prev = dots[j - 1];
          return (
            <g key={p.i}>
              {prev && (
                <line
                  x1={x(prev.i)}
                  y1={prev.y}
                  x2={x(p.i)}
                  y2={p.y}
                  stroke="#4fd8f1"
                  strokeWidth={1.8}
                  strokeLinejoin="round"
                  strokeDasharray={
                    p.live || p.i - prev.i > 1 ? "3 4" : undefined
                  }
                />
              )}
              <circle
                cx={x(p.i)}
                cy={p.y}
                r={p.i === index ? 4 : step > 11 ? 2 : 1.3}
                fill={p.live ? "#fbbf24" : "#67e8f9"}
                stroke={p.i === index ? "#e0f2fe" : "none"}
              />
            </g>
          );
        })}
        {days.map((d, i) => {
          const v = d.sentiment;
          const w = Math.min(19, step * 0.67);
          return v === null ? (
            <circle key={d.date} cx={x(i)} cy="196" r="1.2" fill="#64748b" />
          ) : (
            <rect
              key={d.date}
              x={x(i) - w / 2}
              y={v > 0 ? sentimentY(v) : v === 0 ? 195 : 196}
              width={w}
              rx={Math.min(w / 3, 2)}
              height={Math.max(2, Math.abs(v) * 0.4)}
              fill={v > 0 ? "#34d399" : v < 0 ? "#fb7185" : "#cbd5e1"}
              opacity={i === index ? 1 : 0.82}
            />
          );
        })}
        <line
          x1={x(index)}
          x2={x(index)}
          y1="16"
          y2="242"
          stroke="#e2e8f0"
          strokeDasharray="2 4"
          opacity=".5"
        />
      </svg>
    </div>
  );
}

export function MarketTrend({
  db,
  from,
  through,
}: {
  db: SqlExecutor;
  from: string;
  through: string;
}) {
  const { language } = useLanguage();
  const zh = language === "zh";
  const [snapshot, setSnapshot] = useState<MarketSnapshot | null>(null);
  const [error, setError] = useState(false);
  const [range, setRange] = useState(30);
  const [date, setDate] = useState("");
  const [changes, setChanges] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(siteAssetPath("/data/msft.json"), { signal: controller.signal, cache: "no-cache" })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const s = (await res.json()) as MarketSnapshot;
        if (
          s.symbol !== "MSFT" ||
          s.currency !== "USD" ||
          !Number.isFinite(Date.parse(s.asOf)) ||
          !Array.isArray(s.sessions) ||
          !s.sessions.length
        )
          throw Error();
        setSnapshot(s);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, []);
  const series = useMemo(
    () => (snapshot ? loadMarketSeries(db, snapshot) : []),
    [db, snapshot],
  );
  const filtered = series.filter(
    (r) => (!from || r.date >= from) && (!through || r.date <= through),
  );
  const days = from || through || !range ? filtered : filtered.slice(-range);
  const belowThreshold = days.reduce((sum, row) => sum + row.belowSearchThreshold, 0);
  const cursor = days.findIndex((d) => d.date === date);
  const index = cursor < 0 ? days.length - 1 : cursor;
  const day = days[index];
  const select = (i: number) => setDate(days[i].date);
  const controls =
    "rounded-full px-3 py-2 sm:py-1.5 text-xs text-slate-400 transition hover:text-white aria-pressed:bg-cyan-400/10 aria-pressed:text-cyan-200";
  return (
    <Card
      className="overflow-hidden p-4 sm:p-6"
      aria-label={zh ? "MSFT 股价与情绪" : "MSFT price and sentiment"}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-cyan-300/15 bg-cyan-300/10 text-cyan-300">
            <ChartNoAxesCombined className="size-5" />
          </span>
          <div>
            <h2 className="section-title">
              {zh ? "MSFT 股价与 X 情绪" : "MSFT price & X sentiment"}
            </h2>
            <p className="section-caption">
              {zh
                ? "美东自然日 · $MSFT 高互动样本"
                : "High-engagement $MSFT sample · Eastern time"}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="flex rounded-full border border-white/10 p-0.5">
            <button
              className={controls}
              aria-pressed={!changes}
              onClick={() => setChanges(false)}
            >
              {zh ? "股价" : "Price"}
            </button>
            <button
              className={controls}
              aria-pressed={changes}
              onClick={() => setChanges(true)}
            >
              {zh ? "涨跌幅" : "Return"}
            </button>
          </div>
          {!from && !through && (
            <div className="flex rounded-full border border-white/10 p-0.5">
              {[14, 30, 0].map((r) => (
                <button
                  key={r}
                  className={controls}
                  aria-pressed={range === r}
                  onClick={() => {
                    setRange(r);
                    setDate("");
                  }}
                >
                  {r ? `${r}${zh ? "天" : "D"}` : zh ? "全部" : "All"}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {!snapshot || !day ? (
        <p className="py-8 text-center text-sm text-slate-400">
          {error
            ? zh
              ? "行情暂不可用"
              : "Prices unavailable"
            : !snapshot
              ? zh
                ? "正在加载行情…"
                : "Loading prices…"
              : zh
                ? "所选区间暂无行情"
                : "No prices for this range"}
        </p>
      ) : (
        <>
          <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-y border-white/[0.065] py-3">
            <div className="flex items-center gap-2">
              <button
                aria-label={zh ? "前一天" : "Previous day"}
                className="rounded-lg border border-white/10 p-2.5 sm:p-1.5 text-slate-300 disabled:opacity-30"
                disabled={index === 0}
                onClick={() => select(index - 1)}
              >
                <ChevronLeft className="size-4" />
              </button>
              <span className="font-mono text-sm tabular-nums text-slate-200">
                {day.date}
              </span>
              <button
                aria-label={zh ? "后一天" : "Next day"}
                className="rounded-lg border border-white/10 p-2.5 sm:p-1.5 text-slate-300 disabled:opacity-30"
                disabled={index === days.length - 1}
                onClick={() => select(index + 1)}
              >
                <ChevronRight className="size-4" />
              </button>
            </div>
            <div className="flex flex-wrap items-baseline gap-2">
              <span
                className={cn(
                  "text-xs",
                  day.provisional ? "text-amber-300" : "text-slate-400",
                )}
              >
                {day.provisional
                  ? zh
                    ? "盘中快照"
                    : "Intraday"
                  : day.price === null
                    ? zh
                      ? "无收盘价"
                      : "No close"
                    : zh
                      ? "收盘"
                      : "Close"}
              </span>
              <strong className="font-mono text-lg tabular-nums text-cyan-200">
                {day.price === null ? "—" : currency(day.price)}
              </strong>
              <span
                className={cn(
                  "font-mono text-xs tabular-nums",
                  tint(day.change),
                )}
              >
                {changeLabel(day.change)}
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-xs text-slate-400">
                {zh ? "净情绪" : "Net sentiment"}
              </span>
              <strong
                className={cn(
                  "font-mono text-lg tabular-nums",
                  tint(day.sentiment),
                )}
              >
                {day.sentiment === null ? "—" : signed(day.sentiment)}
              </strong>
            </div>
            {day.total > 0 ? (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Link
                  href={`/feed/?source=x&role=msft&marketDay=${day.date}`}
                  className="inline-flex items-center gap-1 text-cyan-300 hover:underline"
                >
                  {zh
                    ? `有效 ${day.scored} / ${day.total} 条`
                    : `${day.scored} / ${day.total} scored`}
                  <ArrowUpRight className="size-3" />
                </Link>
                {day.scored < 5 && (
                  <span className="text-amber-200/90">
                    {day.scored === 0
                      ? zh
                        ? "无有效评分"
                        : "No scores"
                      : zh
                        ? "样本较少"
                        : "Small sample"}
                  </span>
                )}
              </div>
            ) : (
              <span className="text-xs text-slate-400">
                {zh ? "当天未收录样本" : "No posts collected"}
              </span>
            )}
          </div>
          <Plot
            days={days}
            index={index}
            select={select}
            changes={changes}
            zh={zh}
          />
          <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs leading-5 text-slate-400">
            <span>
              {zh
                ? (changes ? "青线为日涨跌幅。" : "青线为股价。") +
                  "绿柱表示正向情绪，红柱表示负向情绪。悬停或滑动可按日查看。"
                : (changes ? "Cyan daily return" : "Cyan price") +
                  " · Green positive · Rose negative. Hover or swipe to inspect a day."}
            </span>
            <Link
              className="text-cyan-300 hover:underline"
              href="/feed/?source=x&role=msft"
            >
              {zh ? "查看 $MSFT 讨论" : "Explore $MSFT posts"} ↗
            </Link>
          </div>
          <details className="mt-3 text-xs leading-5 text-slate-400">
            <summary className="cursor-pointer text-slate-300">
              {zh ? "样本、算法与行情来源" : "Sample, methodology & prices"}
            </summary>
            <p className="mt-1 max-w-4xl">
              {zh
                ? "每个交易日用未复权美元收盘价与前一交易日比较。虚线跨越休市或盘中时段。按美东日期汇总全部可评分帖子，正面加权占比减去负面加权占比得到净情绪。灰点代表缺失，浅色横线代表零。少于 5 条有效样本时会提示。走势相似不能证明因果关系。"
                : "New York dates. Unadjusted USD close compared with the previous trading session. Dashed lines span gaps or intraday quotes. Net sentiment is the engagement-weighted positive share minus the negative share of all scored posts. Gray dots mark missing data, pale bars mark zero. Days with fewer than five scores are flagged. Co-movement does not establish causation."}
            </p>
            <p className="mt-1 max-w-4xl">
              {zh
                ? "X 搜索使用了 20 个赞的筛选条件，样本偏向热门帖子。互动权重采用实际采集值。"
                : "The X search used a 20-like filter, favoring popular posts. Weights use observed counts."}
              {belowThreshold > 0 && (zh
                ? ` 当前区间有 ${belowThreshold} 条帖子的实测点赞数低于 20。`
                : ` In this range, ${belowThreshold} posts had fewer than 20 likes when recorded.`)}
            </p>
            <p className="mt-1">
              <a
                href="https://stockanalysis.com/stocks/msft/history/"
                className="text-cyan-300 hover:underline"
                target="_blank"
                rel="noopener noreferrer"
              >
                Stock Analysis ↗
              </a>{" "}
              ·{" "}
              {new Intl.DateTimeFormat(zh ? "zh-CN" : "en-US", {
                timeZone: "America/New_York",
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
              }).format(new Date(snapshot.asOf))}{" "}
              ET
            </p>
          </details>
        </>
      )}
    </Card>
  );
}
