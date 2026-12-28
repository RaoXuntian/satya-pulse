"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import { cn } from "@/components/ui/utils";
import { useLanguage } from "./language";

const WEEKDAYS_ZH = ["日", "一", "二", "三", "四", "五", "六"];
const WEEKDAYS_EN = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

const MONTHS_EN = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatYmd(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

export function getUtcTodayYmd(): string {
  return new Date().toISOString().slice(0, 10);
}

export function computeUtcRange(days: 3 | 7 | 15): { from: string; through: string } {
  const now = new Date();
  const endUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const startUtc = endUtc - (days - 1) * 86_400_000;
  return {
    from: new Date(startUtc).toISOString().slice(0, 10),
    through: new Date(endUtc).toISOString().slice(0, 10),
  };
}

function parseYmd(value: string): { year: number; monthIndex: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) return null;
  return { year, monthIndex, day };
}

interface CalendarDay {
  ymd: string;
  day: number;
  inCurrentMonth: boolean;
}

function buildMonthGrid(year: number, monthIndex: number): CalendarDay[] {
  const firstDayOfWeek = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const daysInPrevMonth = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();

  const cells: CalendarDay[] = [];

  for (let i = firstDayOfWeek - 1; i >= 0; i--) {
    const prevDate = new Date(Date.UTC(year, monthIndex - 1, daysInPrevMonth - i));
    cells.push({
      ymd: prevDate.toISOString().slice(0, 10),
      day: prevDate.getUTCDate(),
      inCurrentMonth: false,
    });
  }

  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({
      ymd: formatYmd(year, monthIndex, d),
      day: d,
      inCurrentMonth: true,
    });
  }

  const remaining = cells.length % 7 === 0 ? 0 : 7 - (cells.length % 7);
  for (let d = 1; d <= remaining; d++) {
    const nextDate = new Date(Date.UTC(year, monthIndex + 1, d));
    cells.push({
      ymd: nextDate.toISOString().slice(0, 10),
      day: nextDate.getUTCDate(),
      inCurrentMonth: false,
    });
  }

  return cells;
}

export function DatePicker({
  label,
  value,
  onChange,
  min,
  max,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
}) {
  const { language } = useLanguage();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const today = useMemo(() => getUtcTodayYmd(), []);
  const initialDate = parseYmd(value) ?? parseYmd(today)!;
  const [viewYear, setViewYear] = useState(initialDate.year);
  const [viewMonth, setViewMonth] = useState(initialDate.monthIndex);

  useEffect(() => {
    if (!open) return;
    const parsed = parseYmd(value) ?? parseYmd(today)!;
    setViewYear(parsed.year);
    setViewMonth(parsed.monthIndex);
  }, [open, value, today]);

  useEffect(() => {
    if (!open) return;
    function handleOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const weekdays = language === "zh" ? WEEKDAYS_ZH : WEEKDAYS_EN;
  const monthLabel =
    language === "zh"
      ? `${viewYear}年 ${viewMonth + 1}月`
      : `${MONTHS_EN[viewMonth]} ${viewYear}`;

  function prevMonth() {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function nextMonth() {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  const displayText = value || placeholder || (language === "zh" ? "选择日期" : "Select date");

  return (
    <div ref={containerRef} className="filter-field relative min-w-[156px]">
      <span>{label}</span>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          "input flex w-full items-center justify-between gap-2 text-left",
          open && "border-cyan-400/70 ring-3 ring-cyan-400/15",
          !value && "text-slate-500",
        )}
      >
        <span className="flex items-center gap-2 font-mono text-xs tabular-nums">
          <Calendar className={cn("size-3.5 shrink-0", open || value ? "text-cyan-400" : "text-slate-500")} />
          <span className={cn("truncate", value ? "text-slate-100" : "text-slate-500")}>{displayText}</span>
        </span>
        {value ? (
          <span
            role="button"
            tabIndex={0}
            aria-label={language === "zh" ? "清除日期" : "Clear date"}
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                onChange("");
              }
            }}
            className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="size-3" />
          </span>
        ) : null}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={label}
          className="absolute top-[calc(100%+8px)] left-0 z-50 w-[272px] rounded-2xl border border-white/[0.12] bg-[#0c1324]/95 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_24px_60px_-12px_rgba(0,0,0,0.9)] backdrop-blur-2xl"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <button
              type="button"
              onClick={prevMonth}
              aria-label={language === "zh" ? "上个月" : "Previous month"}
              className="flex size-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/[0.08] hover:text-white"
            >
              <ChevronLeft className="size-4" />
            </button>
            <span className="text-xs font-semibold tracking-tight text-slate-100">{monthLabel}</span>
            <button
              type="button"
              onClick={nextMonth}
              aria-label={language === "zh" ? "下个月" : "Next month"}
              className="flex size-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/[0.08] hover:text-white"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>

          <div className="mb-1 grid grid-cols-7 text-center">
            {weekdays.map((wd) => (
              <span
                key={wd}
                className="py-1 font-mono text-[10px] font-medium text-slate-500"
              >
                {wd}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((cell) => {
              const selected = cell.ymd === value;
              const isToday = cell.ymd === today;
              const disabled =
                (Boolean(min) && cell.ymd < min!) ||
                (Boolean(max) && cell.ymd > max!);

              return (
                <button
                  key={cell.ymd}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onChange(cell.ymd);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex h-8 w-full items-center justify-center rounded-lg font-mono text-xs tabular-nums transition",
                    !cell.inCurrentMonth && "text-slate-600",
                    cell.inCurrentMonth && !selected && "text-slate-200 hover:bg-cyan-400/12 hover:text-cyan-200",
                    isToday && !selected && "font-semibold text-cyan-300 ring-1 ring-inset ring-cyan-400/60",
                    selected && "bg-gradient-to-br from-cyan-400 to-blue-500 font-semibold text-slate-950 shadow-[0_0_14px_rgba(34,211,238,0.45)]",
                    disabled && "pointer-events-none opacity-25",
                  )}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-white/[0.08] pt-2.5">
            <button
              type="button"
              disabled={
                (Boolean(min) && today < min!) ||
                (Boolean(max) && today > max!)
              }
              onClick={() => {
                onChange(today);
                setOpen(false);
              }}
              className="rounded-lg px-2.5 py-1 text-xs font-medium text-cyan-300 transition hover:bg-cyan-400/10 disabled:opacity-35"
            >
              {language === "zh" ? "今天" : "Today"}
            </button>
            <button
              type="button"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className="rounded-lg px-2.5 py-1 text-xs text-slate-400 transition hover:bg-white/[0.06] hover:text-slate-200"
            >
              {language === "zh" ? "清除" : "Clear"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const PRESETS: readonly (3 | 7 | 15)[] = [3, 7, 15];

export function QuickDateRanges({
  from,
  through,
  onSelectRange,
}: {
  from: string;
  through: string;
  onSelectRange: (from: string, through: string) => void;
}) {
  const { language } = useLanguage();

  return (
    <div className="flex flex-col">
      <span className="mb-1.5 block font-mono text-[10px] font-medium tracking-[0.06em] text-slate-400 uppercase">
        {language === "zh" ? "快捷范围" : "Quick range"}
      </span>
      <div className="flex h-10 items-center gap-1 rounded-[10px] border border-white/[0.12] bg-slate-950/60 p-1">
        {PRESETS.map((days) => {
          const preset = computeUtcRange(days);
          const active = from === preset.from && through === preset.through;
          return (
            <button
              key={days}
              type="button"
              onClick={() => onSelectRange(preset.from, preset.through)}
              className={cn(
                "h-full whitespace-nowrap rounded-md px-2.5 font-mono text-xs font-medium transition",
                active
                  ? "bg-gradient-to-r from-cyan-400/25 to-blue-500/25 text-cyan-200 ring-1 ring-inset ring-cyan-400/45 shadow-[0_0_12px_-4px_rgba(34,211,238,0.5)]"
                  : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100",
              )}
            >
              {language === "zh" ? `近 ${days} 天` : `${days}d`}
            </button>
          );
        })}
      </div>
    </div>
  );
}
