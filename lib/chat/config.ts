/**
 * AI チャットの受け口の設定（環境変数）。
 * そろっていなければ null を返す。そのとき、受け口は 503 を返し、画面はチャットを出さない
 * （お問い合わせフォームと同じ形）。準備が済む前にデプロイしても、サイトは変わらない。
 */

/** 環境変数 CHAT_MODEL が無いときに使うモデル */
export const DEFAULT_CHAT_MODEL = "claude-sonnet-5-6";

const EFFORTS = ["low", "medium", "high"] as const;
export type ChatEffort = (typeof EFFORTS)[number];

export type ChatConfig = {
  /** live: Claude の API を呼ぶ。mock: 呼ばずに、決まった文を返す（ローカルとプレビューで見た目を確かめる用） */
  mode: "live" | "mock";
  /** Claude の API キー（mock のときは空） */
  apiKey: string;
  model: string;
  /** 考える深さ。短い質疑なので、既定は medium */
  effort: ChatEffort;
  turnstileSecretKey: string;
};

export function getChatConfig(
  env: Record<string, string | undefined> = process.env,
): ChatConfig | null {
  const turnstileSecretKey = env.TURNSTILE_SECRET_KEY;
  if (!turnstileSecretKey) return null;
  const mock = env.CHAT_MOCK === "1";
  const apiKey = env.ANTHROPIC_API_KEY ?? "";
  if (!mock && !apiKey) return null;
  const effort = EFFORTS.find((value) => value === env.CHAT_EFFORT);
  return {
    mode: mock ? "mock" : "live",
    apiKey: mock ? "" : apiKey,
    model: env.CHAT_MODEL || DEFAULT_CHAT_MODEL,
    effort: effort ?? "medium",
    turnstileSecretKey,
  };
}

/**
 * 画面にチャット（右下のアイコン）を出してよいときに、Turnstile のサイトキーを返す。
 * 受け口が動かないとき（上の設定が null）と、サイトキーが無いときは null。そのとき、画面には何も出さない。
 */
export function getChatSiteKey(
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (!getChatConfig(env)) return null;
  return env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || null;
}
