import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense, type ReactNode } from "react";
import { DashboardShell } from "@/components/dashboard/shell";
import { LanguageProvider } from "@/components/dashboard/language";
import { languageCookie, languageTag, parseLanguage, translate } from "@/components/dashboard/messages";
import { getRuntimeStatus } from "@/lib/runtime";
import "./globals.css";

export const metadata: Metadata = {
  title: "Satya Pulse",
  description: "A bounded, synthetic-first conversation observatory. Coverage is not completeness.",
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function RootLayout({ children }: { children: ReactNode }) {
  const language = parseLanguage((await cookies()).get(languageCookie)?.value);
  return (
    <html lang={languageTag[language]}>
      <body><LanguageProvider initialLanguage={language}><Suspense fallback={<main className="p-8" role="status">{translate(language, "Loading workspace…")}</main>}><DashboardShell status={getRuntimeStatus()}>{children}</DashboardShell></Suspense></LanguageProvider></body>
    </html>
  );
}
