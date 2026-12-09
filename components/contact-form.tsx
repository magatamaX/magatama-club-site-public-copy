"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Script from "next/script";
import { sendGAEvent } from "@next/third-parties/google";
import {
  useForm,
  useWatch,
  type FieldErrors,
  type Resolver,
} from "react-hook-form";
import {
  INQUIRY_TYPES,
  parseContactInput,
  type ContactField,
  type InquiryType,
} from "@/lib/contact";

/**
 * お問い合わせフォーム本体。
 * - 入力の検証は react-hook-form で行う。規則は受け口と同じ関数（parseContactInput）を使い、
 *   ブラウザ標準の検証（吹き出し）には頼らない
 * - エラーのときに入力が消えないよう、画面を移さずに fetch で送る
 * - 人かどうかの確認に Cloudflare Turnstile を使う（結果のトークンを一緒に送り、受け口が確かめる）
 * - 送信が成功したら、GA4 のイベント generate_lead を送る（ご用件の区分だけ。個人情報は送らない）
 */

type TurnstileApi = {
  render: (
    el: HTMLElement,
    options: {
      sitekey: string;
      language?: string;
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

type FormValues = {
  type: InquiryType | "";
  name: string;
  company: string;
  email: string;
  message: string;
  /** ハニーポット。人には見えない欄 */
  website: string;
};

// 受け口と同じ検証を、画面でも使う（規則を1か所にまとめる）
const resolver: Resolver<FormValues> = async (values) => {
  const parsed = parseContactInput(values);
  if (parsed.ok) return { values, errors: {} };
  const errors: FieldErrors<FormValues> = {};
  for (const [field, message] of Object.entries(parsed.errors)) {
    errors[field as ContactField] = { type: "validate", message };
  }
  return { values: {}, errors };
};

const TURNSTILE_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

const ERROR_MESSAGES: Record<string, string> = {
  invalid: "入力内容をご確認ください。",
  rate_limited:
    "短い時間に続けて送信されました。しばらく時間をおいてから、もう一度お試しください。",
  verification_failed:
    "送信元の確認ができませんでした。お手数ですが、もう一度お試しください。",
  too_large: "入力内容が長すぎます。",
};

const INPUT =
  "w-full rounded-lg border border-line bg-white px-3 py-2.5 text-[15px] outline-none transition-colors focus:border-accent aria-[invalid=true]:border-red-400";
const LABEL = "mb-1.5 block text-[13px] font-bold text-ink";

function Required() {
  return (
    <span className="ml-1.5 rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold text-accent">
      必須
    </span>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1.5 text-xs text-red-700">
      {message}
    </p>
  );
}

export function ContactForm({
  siteKey,
  fallbackEmail,
}: {
  siteKey: string;
  fallbackEmail: string;
}) {
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver,
    // 入力欄を離れたときに検証し、エラーが出たあとは入力のたびに検証し直す
    mode: "onTouched",
    defaultValues: {
      type: "",
      name: "",
      company: "",
      email: "",
      message: "",
      website: "",
    },
  });
  const [sent, setSent] = useState(false);
  const [formError, setFormError] = useState("");
  const [sendFailed, setSendFailed] = useState(false);
  const [token, setToken] = useState("");
  const [turnstileFailed, setTurnstileFailed] = useState(false);

  // 必須の4項目がすべて入るまで、送信ボタンを押せなくする
  // （形式の誤りは、欄を離れたときと送信のときに、項目の下に出す）
  const required = useWatch({
    control,
    name: ["type", "name", "email", "message"],
  });
  const filled = required.every((v) => v.trim() !== "");

  const boxRef = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);

  const renderWidget = useCallback(() => {
    if (!boxRef.current || !window.turnstile || widgetId.current) return;
    widgetId.current = window.turnstile.render(boxRef.current, {
      sitekey: siteKey,
      language: "ja",
      callback: (t) => {
        setToken(t);
        setTurnstileFailed(false);
      },
      "expired-callback": () => setToken(""),
      "error-callback": () => {
        setToken("");
        setTurnstileFailed(true);
      },
    });
  }, [siteKey]);

  useEffect(() => {
    // スクリプトが読み込み済みのとき（ページを戻ってきたときなど）は、ここで描く
    renderWidget();
    return () => {
      if (widgetId.current && window.turnstile) {
        window.turnstile.remove(widgetId.current);
      }
      widgetId.current = null;
    };
  }, [renderWidget]);

  async function onValid(values: FormValues) {
    setFormError("");
    setSendFailed(false);

    let ok = false;
    let lead = false;
    let error = "send_failed";
    let fields: Partial<Record<ContactField, string>> = {};
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, turnstileToken: token }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        lead?: boolean;
        error?: string;
        fields?: Partial<Record<ContactField, string>>;
      };
      ok = json.ok === true;
      lead = json.lead === true;
      error = json.error ?? error;
      fields = json.fields ?? {};
    } catch {
      // 通信の失敗は send_failed として扱う
    }

    if (ok) {
      // 個人情報は送らない。送るのは、ご用件の区分だけ
      if (lead && process.env.NEXT_PUBLIC_GA_ID) {
        sendGAEvent("event", "generate_lead", { inquiry_type: values.type });
      }
      setSent(true);
      return;
    }

    // 受け口の検証で見つかったエラーも、同じ場所（項目の下）に出す
    for (const [field, message] of Object.entries(fields)) {
      setError(field as ContactField, { type: "server", message });
    }
    if (ERROR_MESSAGES[error]) setFormError(ERROR_MESSAGES[error]);
    else setSendFailed(true);
    // Turnstile のトークンは1回しか使えないので、取り直す
    setToken("");
    if (widgetId.current && window.turnstile) {
      window.turnstile.reset(widgetId.current);
    }
  }

  if (sent) {
    return (
      <div
        role="status"
        className="rounded-2xl border border-line bg-tint px-6 py-10 text-center md:px-10"
      >
        <h2 className="mb-2.5 text-lg font-extrabold md:text-xl">
          送信しました
        </h2>
        <p className="text-sm text-sub">
          お問い合わせいただき、ありがとうございます。
          <br />
          内容を確認のうえ、あらためてご連絡いたします。
        </p>
      </div>
    );
  }

  const sending = isSubmitting;

  return (
    <form
      // handleSubmit は、送信のときに呼ぶ（onValid が ref を読むので、描画中には渡さない）
      onSubmit={(e) => void handleSubmit(onValid)(e)}
      noValidate
      className="space-y-6"
    >
      <Script
        src={TURNSTILE_SRC}
        strategy="afterInteractive"
        onReady={renderWidget}
      />

      <fieldset>
        <legend className={LABEL}>
          ご用件
          <Required />
        </legend>
        <div className="space-y-2">
          {(Object.keys(INQUIRY_TYPES) as InquiryType[]).map((key) => (
            <label
              key={key}
              className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-white px-3 py-2.5 text-sm transition-colors has-checked:border-accent has-checked:bg-accent-soft"
            >
              <input
                type="radio"
                value={key}
                aria-describedby={errors.type ? "type-error" : undefined}
                className="accent-accent"
                {...register("type")}
              />
              {INQUIRY_TYPES[key]}
            </label>
          ))}
        </div>
        <FieldError id="type-error" message={errors.type?.message} />
      </fieldset>

      <div>
        <label htmlFor="name" className={LABEL}>
          お名前
          <Required />
        </label>
        <input
          id="name"
          type="text"
          autoComplete="name"
          aria-invalid={Boolean(errors.name)}
          aria-describedby={errors.name ? "name-error" : undefined}
          className={INPUT}
          {...register("name")}
        />
        <FieldError id="name-error" message={errors.name?.message} />
      </div>

      <div>
        <label htmlFor="company" className={LABEL}>
          会社名
        </label>
        <input
          id="company"
          type="text"
          autoComplete="organization"
          aria-invalid={Boolean(errors.company)}
          aria-describedby={errors.company ? "company-error" : undefined}
          className={INPUT}
          {...register("company")}
        />
        <FieldError id="company-error" message={errors.company?.message} />
      </div>

      <div>
        <label htmlFor="email" className={LABEL}>
          メールアドレス
          <Required />
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          aria-invalid={Boolean(errors.email)}
          aria-describedby={errors.email ? "email-error" : undefined}
          className={INPUT}
          {...register("email")}
        />
        <FieldError id="email-error" message={errors.email?.message} />
      </div>

      <div>
        <label htmlFor="message" className={LABEL}>
          お問い合わせ内容
          <Required />
        </label>
        <textarea
          id="message"
          rows={8}
          aria-invalid={Boolean(errors.message)}
          aria-describedby={errors.message ? "message-error" : undefined}
          className={`${INPUT} resize-y leading-relaxed`}
          {...register("message")}
        />
        <FieldError id="message-error" message={errors.message?.message} />
      </div>

      {/* ハニーポット: 人には見えない欄。機械的な送信だけが値を入れる */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0">
        <label htmlFor="website">Webサイト（入力しないでください）</label>
        <input
          id="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          {...register("website")}
        />
      </div>

      <div ref={boxRef} />

      {turnstileFailed && (
        <p role="alert" className="text-xs text-red-700">
          送信元の確認を読み込めませんでした。ページを再読み込みするか、
          <a className="underline" href={`mailto:${fallbackEmail}`}>
            {fallbackEmail}
          </a>{" "}
          までメールでご連絡ください。
        </p>
      )}

      {formError && (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2.5 text-[13px] text-red-700"
        >
          {formError}
        </p>
      )}
      {sendFailed && (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2.5 text-[13px] text-red-700"
        >
          送信できませんでした。お手数ですが、
          <a className="underline" href={`mailto:${fallbackEmail}`}>
            {fallbackEmail}
          </a>{" "}
          までメールでご連絡ください。
        </p>
      )}

      <div>
        <button
          type="submit"
          disabled={sending || !token || !filled}
          className="inline-block rounded-full bg-accent px-9 py-3 text-sm font-bold text-white shadow-sm transition hover:-translate-y-px hover:bg-accent-dark hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:bg-accent disabled:hover:shadow-sm"
        >
          {sending ? "送信中…" : "送信する"}
        </button>
        {!sending && !filled && (
          <p className="mt-2 text-xs text-sub">
            必須の項目をすべて入力すると、送信できるようになります。
          </p>
        )}
        {!sending && filled && !token && !turnstileFailed && (
          <p className="mt-2 text-xs text-sub">
            送信元の確認が済むと、送信できるようになります。
          </p>
        )}
      </div>
    </form>
  );
}
