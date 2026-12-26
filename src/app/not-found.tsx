"use client";

import Link from "next/link";
import { useLanguage } from "@/components/dashboard/language";

export default function NotFound() {
  const { language } = useLanguage();
  return (
    <section className="rounded-xl border border-border bg-white p-8">
      <h1 className="text-2xl font-medium">
        {language === "zh" ? "未找到该页面" : "Page not found"}
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">
        {language === "zh"
          ? "请求的路径不存在，请返回总览看板或推文检索流。"
          : "The requested path does not exist. Return to the overview or feed."}
      </p>
      <Link className="mt-5 inline-block rounded text-sm font-medium text-teal-800 hover:underline" href="/feed/">
        {language === "zh" ? "前往推文流 →" : "Go to Feed →"}
      </Link>
    </section>
  );
}
