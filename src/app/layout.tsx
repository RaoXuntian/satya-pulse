import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Satya Pulse — Microsoft conversation monitor",
  description: "A Demo dashboard for exploring Satya Nadella conversation data contracts.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
