/**
 * お問い合わせフォームの入力の検証と、疑わしさの判定。
 * 受け口（app/api/contact/route.ts）と画面（components/contact-form.tsx）の両方から使う。
 * 判定をあとで差し替えやすいよう、メール送信や Turnstile とは分けてある。
 */

/** ご用件の区分。キーは受け口との間でやり取りし、ラベルは画面とメールに出す */
export const INQUIRY_TYPES = {
  work: "お仕事のご依頼・ご相談",
  referral: "案件のご紹介（エージェント・人材会社の方）",
  other: "その他",
} as const;

export type InquiryType = keyof typeof INQUIRY_TYPES;

export const LIMITS = {
  name: 100,
  company: 100,
  email: 254,
  message: 5000,
} as const;

export type ContactInput = {
  type: InquiryType;
  name: string;
  company: string;
  email: string;
  message: string;
};

export type ContactField = keyof ContactInput;

export type ParseResult =
  | { ok: true; data: ContactInput }
  | { ok: false; errors: Partial<Record<ContactField, string>> };

// 1行の項目に改行や制御文字を入れさせない（メールの件名・ヘッダーに使うため）
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
// 形式の確認は緩めにする（厳密な判定は実際に届くかどうかでしか分からない）
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** 受け取った値を検証し、整えた入力か、項目ごとのエラーを返す */
export function parseContactInput(raw: unknown): ParseResult {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const errors: Partial<Record<ContactField, string>> = {};

  const type = str(r.type);
  if (!Object.hasOwn(INQUIRY_TYPES, type)) {
    errors.type = "ご用件を選択してください。";
  }

  const name = str(r.name);
  if (!name) errors.name = "お名前を入力してください。";
  else if (name.length > LIMITS.name || CONTROL_CHARS.test(name))
    errors.name = `お名前は${LIMITS.name}字以内で入力してください。`;

  const company = str(r.company);
  if (company.length > LIMITS.company || CONTROL_CHARS.test(company))
    errors.company = `会社名は${LIMITS.company}字以内で入力してください。`;

  const email = str(r.email);
  if (!email) errors.email = "メールアドレスを入力してください。";
  else if (
    email.length > LIMITS.email ||
    CONTROL_CHARS.test(email) ||
    !EMAIL.test(email)
  )
    errors.email = "メールアドレスの形式をご確認ください。";

  // 本文は改行を残す。前後の空白だけ落とす
  const message = str(r.message).replace(/\r\n?/g, "\n");
  if (!message) errors.message = "お問い合わせ内容を入力してください。";
  else if (message.length > LIMITS.message)
    errors.message = `お問い合わせ内容は${LIMITS.message}字以内で入力してください。`;

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    data: { type: type as InquiryType, name, company, email, message },
  };
}

export type Assessment = {
  /** true なら、件名に【要確認】をつけて通知し、自動返信は送らない */
  suspicious: boolean;
  /** 判定の理由。通知メールの末尾に載せる */
  reasons: string[];
};

const JAPANESE = /[぀-ヿ一-鿿]/;
const URL_PATTERN = /https?:\/\/|www\./gi;

// 売り込みの一斉送信によく出る言い回し。
// 仕事の依頼や案件の紹介でも使う語（「ご提案」「ご紹介」など）は入れない
const SALES_PHRASES = [
  "SEO対策",
  "集客",
  "売上アップ",
  "助成金",
  "補助金",
  "営業代行",
  "リード獲得",
  "配信停止",
  "成果報酬",
  "無料トライアル",
  "無料相談",
  "資料請求",
  "テレアポ",
  "ホームページを拝見",
  "貴社サイトを拝見",
];

const SPAM_WORDS = [
  "backlink",
  "guest post",
  "seo service",
  "increase your traffic",
  "crypto",
  "casino",
  "viagra",
];

/** この点数以上で「疑わしい」とする */
const THRESHOLD = 2;

/**
 * 規則で点数をつけて、疑わしさを判定する。
 * 判定は間違うことがあるので、疑わしいものも捨てずに届ける（印をつけるだけ）。
 */
export function assessContact(input: ContactInput): Assessment {
  const text = `${input.name}\n${input.company}\n${input.message}`;
  const lower = text.toLowerCase();
  const reasons: string[] = [];
  let score = 0;

  if (!JAPANESE.test(input.message)) {
    score += 2;
    reasons.push("本文に日本語が含まれない");
  }

  const urls = text.match(URL_PATTERN)?.length ?? 0;
  if (urls >= 3) {
    score += 2;
    reasons.push(`URL が${urls}個ある`);
  }

  const sales = SALES_PHRASES.filter((p) => lower.includes(p.toLowerCase()));
  if (sales.length > 0) {
    score += sales.length;
    reasons.push(`売り込みによく出る言い回し（${sales.join("、")}）`);
  }

  const spam = SPAM_WORDS.filter((w) => lower.includes(w));
  if (spam.length > 0) {
    score += 2 * spam.length;
    reasons.push(`迷惑メールによく出る語（${spam.join(", ")}）`);
  }

  return { suspicious: score >= THRESHOLD, reasons };
}
