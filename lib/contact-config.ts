/**
 * お問い合わせフォームの設定（環境変数）。
 * 5つのうち1つでも欠けていたら null を返す。そのとき画面はフォームの代わりに
 * メールアドレスを案内し、受け口は送信を受け付けない。
 */
export type ContactConfig = {
  resendApiKey: string;
  to: string;
  from: string;
  turnstileSiteKey: string;
  turnstileSecretKey: string;
};

/** フォームが使えないときに案内する連絡先（公開トップのフッターと同じ） */
export const FALLBACK_EMAIL = "tomohiro.hizaki@magatama.club";

export function getContactConfig(): ContactConfig | null {
  const resendApiKey = process.env.RESEND_API_KEY;
  const to = process.env.CONTACT_TO;
  const from = process.env.CONTACT_FROM;
  const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const turnstileSecretKey = process.env.TURNSTILE_SECRET_KEY;
  if (
    !resendApiKey ||
    !to ||
    !from ||
    !turnstileSiteKey ||
    !turnstileSecretKey
  ) {
    return null;
  }
  return { resendApiKey, to, from, turnstileSiteKey, turnstileSecretKey };
}
