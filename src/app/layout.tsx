import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { DashboardShell } from "@/components/dashboard/shell";
import { getRuntimeStatus } from "@/lib/runtime";
import "./globals.css";

export const metadata: Metadata = {
  title: "Satya Pulse",
  description: "A bounded, synthetic-first conversation observatory. Coverage is not completeness.",
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body><Suspense fallback={<main className="p-8" role="status">Loading workspace…</main>}><DashboardShell status={getRuntimeStatus()}>{children}</DashboardShell></Suspense></body>
    </html>
  );
}
