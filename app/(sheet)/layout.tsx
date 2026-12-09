import type { Metadata } from "next";
import { AdobeFonts } from "@/components/adobe-fonts";
import { VercelInsights } from "@/components/vercel-insights";
import "./sheet.css";

// 題名は page.tsx の generateMetadata で決める（匿名モードでは氏名を出さないため）
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function SheetLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ja">
      <body>
        <AdobeFonts />
        {children}
        <VercelInsights />
      </body>
    </html>
  );
}
