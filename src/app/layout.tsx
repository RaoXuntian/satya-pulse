import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { LanguageProvider } from "@/components/dashboard/language";
import { DashboardShell } from "@/components/dashboard/shell";
import { SqliteProvider } from "@/components/dashboard/sqlite-context";
import "./globals.css";

export const metadata: Metadata = {
  title: "Satya Pulse · X Conversation Observatory",
  description: "Conversation dashboard for @satyanadella on X.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body>
        <LanguageProvider>
          <SqliteProvider>
            <DashboardShell>
              <Suspense fallback={null}>{children}</Suspense>
            </DashboardShell>
          </SqliteProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
