"use client";

import { AlertTriangle } from "lucide-react";
import { useLanguage } from "@/components/dashboard/language";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { reset: () => void }) {
  const { language } = useLanguage();
  return (
    <section
      role="alert"
      className="mx-auto max-w-xl rounded-2xl border border-rose-500/30 bg-rose-950/25 p-8 backdrop-blur-xl shadow-[0_20px_50px_-24px_rgba(0,0,0,0.85)]"
    >
      <div className="flex items-start gap-3.5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-rose-400/30 bg-rose-500/15 text-rose-300">
          <AlertTriangle className="size-5" />
        </span>
        <div>
          <h1 className="text-xl font-semibold text-white">
            {language === "zh" ? "视图渲染异常" : "View failed to render"}
          </h1>
          <p className="mt-2.5 text-sm leading-6 text-rose-200/80">
            {language === "zh"
              ? "页面渲染时遇到异常，可点击下方按钮重新尝试加载。"
              : "An unexpected error occurred while rendering this view."}
          </p>
          <Button className="mt-5" variant="outline" onClick={reset}>
            {language === "zh" ? "重新渲染" : "Try again"}
          </Button>
        </div>
      </div>
    </section>
  );
}
