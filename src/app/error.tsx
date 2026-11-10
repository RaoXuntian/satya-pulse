"use client";

import { useLanguage } from "@/components/dashboard/language";

import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { reset: () => void }) {
  const { t } = useLanguage();
  return <section role="alert" className="rounded-xl border border-rose-200 bg-white p-8">
    <h1 className="text-xl font-semibold">{t("This view is unavailable")}</h1>
    <p className="mt-3 text-sm text-muted-foreground">{t("The view could not be rendered. No empty result or sample fallback is implied.")}</p>
    <Button className="mt-5" variant="outline" onClick={reset}>{t("Try rendering again")}</Button>
  </section>;
}
