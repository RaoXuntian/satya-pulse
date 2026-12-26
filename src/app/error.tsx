"use client";

import { useLanguage } from "@/components/dashboard/language";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { reset: () => void }) {
  const { language } = useLanguage();
  return (
    <section role="alert" className="rounded-xl border border-rose-200 bg-white p-8">
      <h1 className="text-xl font-semibold">
        {language === "zh" ? "视图渲染异常" : "View failed to render"}
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">
        {language === "zh"
          ? "页面渲染时遇到异常，可点击下方按钮重新尝试加载。"
          : "An unexpected error occurred while rendering this view."}
      </p>
      <Button className="mt-5" variant="outline" onClick={reset}>
        {language === "zh" ? "重新渲染" : "Try again"}
      </Button>
    </section>
  );
}
