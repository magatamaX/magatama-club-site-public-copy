import type { Metadata } from "next";
import { AdobeFonts } from "@/components/adobe-fonts";
import { VercelInsights } from "@/components/vercel-insights";
import "../globals.css";

export const metadata: Metadata = {
  title: "ログイン — 日崎智博 Skill Sheet",
  robots: { index: false, follow: false },
};

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ja">
      <body className="flex min-h-svh items-center justify-center bg-tint p-6 font-sans leading-relaxed text-ink antialiased">
        <AdobeFonts />
        {children}
        <VercelInsights />
      </body>
    </html>
  );
}
