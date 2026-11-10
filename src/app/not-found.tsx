"use client";

import { useLanguage } from "@/components/dashboard/language";

import Link from "next/link";

export default function NotFound() {
  const { t } = useLanguage();
  return <section className="rounded-xl border border-border bg-white p-8"><h1 className="text-2xl font-medium">{t("This observation isn’t here.")}</h1><p className="mt-3 text-sm text-muted-foreground">{t("The requested page was not found. This does not establish that the source content was deleted.")}</p><Link className="mt-5 inline-block rounded text-sm text-teal-800" href="/feed">{t("Return to the feed →")}</Link></section>;
}
