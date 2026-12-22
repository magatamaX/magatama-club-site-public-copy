/**
 * AI チャットの回数制限。サーバーのメモリ上で数える簡易なもの（お問い合わせフォームと同じ作り）。
 * Vercel ではサーバーが複数に分かれたり入れ替わったりするので、完全ではない。
 * お金の面の最後の歯止めは、Anthropic の Console のワークスペースに付けた月額の上限。
 */

/** 同じ送信元から、この時間のあいだに受け付ける質問の数 */
export const CHAT_RATE_WINDOW_MS = 10 * 60 * 1000;
export const CHAT_RATE_MAX = 10;

/** サイト全体で、1日に受け付ける質問の数（日本時間の日付で区切る） */
export const CHAT_DAILY_MAX = 300;

const hits = new Map<string, number[]>();
let day = "";
let dayCount = 0;

/** 受け付けてよければ true。呼ぶたびに1回と数える */
export function allowChatRequest(key: string, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter(
    (time) => now - time < CHAT_RATE_WINDOW_MS,
  );
  if (recent.length >= CHAT_RATE_MAX) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  // 古い送信元の記録を溜め込まない
  if (hits.size > 1000) {
    for (const [k, times] of hits) {
      if (times.every((time) => now - time >= CHAT_RATE_WINDOW_MS)) {
        hits.delete(k);
      }
    }
  }
  return true;
}

/** 今日の分を、まだ受け付けてよければ true。呼ぶたびに1問と数える。today は YYYY-MM-DD */
export function allowChatToday(today: string): boolean {
  if (today !== day) {
    day = today;
    dayCount = 0;
  }
  if (dayCount >= CHAT_DAILY_MAX) return false;
  dayCount += 1;
  return true;
}

/** テスト用: 数えた回数を消す */
export function resetChatLimits(): void {
  hits.clear();
  day = "";
  dayCount = 0;
}
