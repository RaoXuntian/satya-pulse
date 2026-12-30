import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { LanguageProvider } from "@/components/dashboard/language";
import { DashboardShell } from "@/components/dashboard/shell";
import { SourceProvider } from "@/components/dashboard/source-context";
import { SqliteProvider } from "@/components/dashboard/sqlite-context";
import "./globals.css";

export const metadata: Metadata = {
  title: "Satya Pulse · Multi-Source Microsoft Opinion Observatory",
  description: "Conversation and public opinion dashboard for @satyanadella on X and Microsoft ecosystem topics on RedNote.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body>
        <LanguageProvider>
          <SourceProvider>
            <SqliteProvider>
              <DashboardShell>
                <Suspense fallback={null}>{children}</Suspense>
              </DashboardShell>
            </SqliteProvider>
          </SourceProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
