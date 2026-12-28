"use client";

import Link from "next/link";
import { useLanguage } from "@/components/dashboard/language";

export default function NotFound() {
  const { language } = useLanguage();
  return (
    <section className="mx-auto max-w-xl rounded-2xl border border-white/[0.1] bg-[#0c1220]/75 p-10 text-center backdrop-blur-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_20px_50px_-24px_rgba(0,0,0,0.85)]">
      <p className="font-mono text-xs tracking-[0.2em] text-cyan-400">404</p>
      <h1 className="mt-3 text-2xl font-semibold text-white">
        {language === "zh" ? "未找到该页面" : "Page not found"}
      </h1>
      <p className="mt-3 text-sm leading-6 text-slate-400">
        {language === "zh"
          ? "请求的路径不存在，请返回总览看板或推文检索流。"
          : "The requested path does not exist. Return to the overview or feed."}
      </p>
      <Link
        className="mt-6 inline-flex items-center gap-1.5 rounded-full border border-cyan-400/35 bg-cyan-400/10 px-4 py-2 text-sm font-medium text-cyan-200 transition hover:bg-cyan-400/20"
        href="/feed/"
      >
        {language === "zh" ? "前往推文流 →" : "Go to Feed →"}
      </Link>
    </section>
  );
}
