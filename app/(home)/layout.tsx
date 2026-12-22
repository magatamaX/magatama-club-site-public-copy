import type { Metadata } from "next";
import { GoogleAnalytics } from "@next/third-parties/google";
import { AdobeFonts } from "@/components/adobe-fonts";
import { ChatLauncher } from "@/components/chat-launcher";
import { VercelInsights } from "@/components/vercel-insights";
import { getChatSiteKey } from "@/lib/chat/config";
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
  // AI チャット（右下のアイコン）。受け口の設定がそろっているときだけ出す。
  // そろっていなければ、何も出さない（準備が済む前にデプロイしても、サイトの見た目は変わらない）
  const chatSiteKey = getChatSiteKey();
  return (
    <html lang="ja" className="scroll-smooth">
      <body className="bg-white font-sans leading-relaxed text-ink antialiased">
        <AdobeFonts />
        {children}
        {chatSiteKey && <ChatLauncher siteKey={chatSiteKey} />}
        <VercelInsights />
      </body>
      {/* GA4は公開トップのみ（/skill-sheet・/loginでは計測しない） */}
      {gaId && <GoogleAnalytics gaId={gaId} />}
    </html>
  );
}
