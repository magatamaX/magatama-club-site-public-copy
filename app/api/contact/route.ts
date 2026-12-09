import { NextRequest, NextResponse } from "next/server";
import {
  INQUIRY_TYPES,
  assessContact,
  parseContactInput,
  type ContactInput,
} from "@/lib/contact";
import { getContactConfig } from "@/lib/contact-config";
import { allowAutoReply, allowRequest } from "@/lib/contact-limits";
import { sendMail } from "@/lib/mail";
import { verifyTurnstile } from "@/lib/turnstile";

/**
 * お問い合わせフォームの受け口
 * 1. 入力を検証する
 * 2. 機械的な送信を落とす（ハニーポット、回数制限、Turnstile）
 * 3. 通知メールを送る。疑わしくなければ、自動返信も送る
 *
 * 応答は { ok: true } か { ok: false, error, fields? }。
 * 画面（components/contact-form.tsx）が error を見て文言を出す。
 */

// 入力は最大でも数千字なので、これを超える本文は読まずに断る
const MAX_BODY_BYTES = 32 * 1024;

function fail(error: string, status: number, extra: object = {}) {
  return NextResponse.json({ ok: false, error, ...extra }, { status });
}

function clientIp(req: NextRequest): string {
  // Vercel は x-forwarded-for の先頭に接続元を入れる
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

function notificationText(
  input: ContactInput,
  reasons: string[],
  autoReplied: boolean,
): string {
  const lines = [
    `ご用件: ${INQUIRY_TYPES[input.type]}`,
    `お名前: ${input.name}`,
    `会社名: ${input.company || "（未入力）"}`,
    `メールアドレス: ${input.email}`,
    "",
    "お問い合わせ内容:",
    input.message,
    "",
    "--",
    `自動返信: ${autoReplied ? "送信した" : "送っていない"}`,
  ];
  if (reasons.length > 0) {
    lines.push(`要確認とした理由: ${reasons.join("／")}`);
  }
  lines.push("このメールに返信すると、問い合わせた方に届きます。");
  return lines.join("\n");
}

// 自動返信には、入力された内容を載せない（名前も本文も）。
// 他人のアドレスを入力して、宣伝文を送りつける踏み台にされないようにするため
const AUTO_REPLY_SUBJECT = "お問い合わせを受け付けました（magatama.club）";
const AUTO_REPLY_TEXT = [
  "お問い合わせいただき、ありがとうございます。",
  "magatama.club の日崎です。",
  "",
  "お問い合わせを受け付けました。",
  "内容を確認のうえ、あらためてご連絡いたします。",
  "",
  "このメールは、お問い合わせフォームから自動でお送りしています。",
  "お心当たりのない場合は、お手数ですが破棄してください。",
  "",
  "--",
  "magatama.club",
  "日崎 智博（Tomohiro Hizaki）",
  "https://magatama.club",
].join("\n");

export async function POST(req: NextRequest) {
  const config = getContactConfig();
  if (!config) return fail("not_configured", 503);

  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return fail("too_large", 413);

  let raw: unknown;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return fail("too_large", 413);
    raw = JSON.parse(text);
  } catch {
    return fail("invalid", 400);
  }
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;

  // ハニーポット: 人には見えない欄。値が入っていたら機械的な送信とみなし、
  // 成功したように見せて何も送らない（lead を返さないので、計測もされない）
  if (typeof body.website === "string" && body.website.trim() !== "") {
    console.log("contact: honeypot");
    return NextResponse.json({ ok: true });
  }

  const parsed = parseContactInput(body);
  if (!parsed.ok) return fail("invalid", 400, { fields: parsed.errors });
  const input = parsed.data;

  const ip = clientIp(req);
  if (!allowRequest(ip)) return fail("rate_limited", 429);

  const token =
    typeof body.turnstileToken === "string" ? body.turnstileToken : "";
  const human = await verifyTurnstile(config.turnstileSecretKey, token, ip);
  if (!human) return fail("verification_failed", 400);

  const { suspicious, reasons } = assessContact(input);
  const willReply = !suspicious && allowAutoReply();

  const typeLabel = INQUIRY_TYPES[input.type];
  const notified = await sendMail(config.resendApiKey, {
    from: `magatama.club <${config.from}>`,
    to: config.to,
    replyTo: input.email,
    subject: `${suspicious ? "【要確認】" : ""}【お問い合わせ：${typeLabel}】${input.name} 様`,
    text: notificationText(input, reasons, willReply),
  });
  if (!notified.ok) {
    console.error(`contact: notify failed status=${notified.status}`);
    return fail("send_failed", 502);
  }

  if (willReply) {
    const replied = await sendMail(config.resendApiKey, {
      from: `magatama.club <${config.from}>`,
      to: input.email,
      replyTo: config.to,
      subject: AUTO_REPLY_SUBJECT,
      text: AUTO_REPLY_TEXT,
    });
    // 通知は届いているので、自動返信の失敗では利用者にエラーを見せない
    if (!replied.ok) {
      console.error(`contact: auto-reply failed status=${replied.status}`);
    }
  }

  // 個人情報はログに出さない
  console.log(
    `contact: sent type=${input.type} suspicious=${suspicious} autoReply=${willReply}`,
  );
  return NextResponse.json({ ok: true, lead: true });
}
