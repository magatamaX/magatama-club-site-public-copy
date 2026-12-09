/**
 * お問い合わせフォームの回数制限。サーバーのメモリ上で数える簡易なもの。
 * Vercel ではサーバーが複数に分かれたり入れ替わったりするので、完全ではない。
 * 入口は Turnstile で止めていて、ここは被害を小さくするための二重の備え。
 */

/** 同じ送信元から、この時間のあいだに受け付ける回数 */
export const RATE_WINDOW_MS = 10 * 60 * 1000;
export const RATE_MAX = 5;

/** 自動返信の1日の上限。超えた日は通知だけを送る（Resend の枠を通知に残す） */
export const AUTO_REPLY_DAILY_MAX = 20;

const hits = new Map<string, number[]>();

/** 受け付けてよければ true。呼ぶたびに1回と数える */
export function allowRequest(key: string, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  // 古い送信元の記録を溜め込まない
  if (hits.size > 1000) {
    for (const [k, v] of hits) {
      if (v.every((t) => now - t >= RATE_WINDOW_MS)) hits.delete(k);
    }
  }
  return true;
}

let replyDay = "";
let replyCount = 0;

/** 今日の自動返信をまだ送ってよければ true。呼ぶたびに1通と数える */
export function allowAutoReply(now = new Date()): boolean {
  // Resend の1日の区切り（UTC）に合わせる
  const day = now.toISOString().slice(0, 10);
  if (day !== replyDay) {
    replyDay = day;
    replyCount = 0;
  }
  if (replyCount >= AUTO_REPLY_DAILY_MAX) return false;
  replyCount += 1;
  return true;
}

/** テスト用: 数えた回数を消す */
export function resetContactLimits(): void {
  hits.clear();
  replyDay = "";
  replyCount = 0;
}
