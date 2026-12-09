import type { Metadata } from "next";
import { GoogleAnalytics } from "@next/third-parties/google";
import { AdobeFonts } from "@/components/adobe-fonts";
import { VercelInsights } from "@/components/vercel-insights";
import "../globals.css";

export const metadata: Metadata = {
  // 正規URLの宣言。apex / www / *.vercel.app で同じ内容が配信されうるため、
  // これが無いとGoogleに「重複・正規ページ未選択」と判定される
  metadataBase: new URL("https://magatama.club"),
  alternates: { canonical: "/" },
  title: "magatama.club ｜ 日崎智博 — AI活用フルスタックエンジニア",
  description:
    "AI駆動開発を実務で回すフルスタックエンジニア。React / Next.js / Vue / TypeScript / Node.js。屋号 magatama.club（日崎智博）",
  // Google Search Consoleの所有権確認（未設定ならタグ自体を出さない）
  verification: {
    google: process.env.GOOGLE_SITE_VERIFICATION,
  },
};

export default function HomeLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const gaId = process.env.NEXT_PUBLIC_GA_ID;
  return (
    <html lang="ja" className="scroll-smooth">
      <body className="bg-white font-sans leading-relaxed text-ink antialiased">
        <AdobeFonts />
        {children}
        <VercelInsights />
      </body>
      {/* GA4は公開トップのみ（/skill-sheet・/loginでは計測しない） */}
      {gaId && <GoogleAnalytics gaId={gaId} />}
    </html>
  );
}
