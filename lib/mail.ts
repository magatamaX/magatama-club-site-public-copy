/**
 * Resend でメールを送る。SDK は入れず、API を fetch で呼ぶ。
 * https://resend.com/docs/api-reference/emails/send-email
 *
 * 本文はテキストだけにする（HTML にしないので、入力内容がタグとして解釈されることがない）。
 */
const RESEND_URL = "https://api.resend.com/emails";

export type Mail = {
  from: string;
  to: string;
  replyTo: string;
  subject: string;
  text: string;
};

export type SendResult = { ok: true } | { ok: false; status: number };

export async function sendMail(
  apiKey: string,
  mail: Mail,
): Promise<SendResult> {
  try {
    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: mail.from,
        to: [mail.to],
        reply_to: mail.replyTo,
        subject: mail.subject,
        text: mail.text,
      }),
      signal: AbortSignal.timeout(10000),
    });
    // 無料枠の上限に達すると 429 が返る（課金はされず、送信が断られるだけ）
    return res.ok ? { ok: true } : { ok: false, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}
