import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

/**
 * Vercel Web Analytics ＋ Speed Insights
 * 各ルートレイアウトのbody末尾に置く。本番（Vercel上）でのみ計測され、
 * ローカル開発では何も送信しない
 */
export function VercelInsights() {
  return (
    <>
      <Analytics />
      <SpeedInsights />
    </>
  );
}
