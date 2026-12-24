"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Script from "next/script";
import {
  ChatRequestError,
  applyChatEvent,
  askChat,
  canAsk,
  closeExchange,
  failExchange,
  historyFor,
  questionLength,
  splitContactLinks,
  startExchange,
  type ChatExchange,
  type ChatFailure,
} from "@/lib/chat/client";
import { QUESTION_MAX_CHARS, type ChatPass } from "@/lib/chat/validate";
import { TURNSTILE_SRC } from "@/lib/turnstile-client";

/**
 * AI チャットの枠の中身（Issue #59）。開閉と置き場所は chat-launcher.tsx が持つ。
 * - 質問を受け口（/api/chat）に送り、流れてくる答えを、出てきた順に表示する
 * - 人かどうかの確認（Cloudflare Turnstile）は、最初の質問で1回だけ行う。通ったら、受け口が通行証を出すので、
 *   続きの質問は通行証で送る（質問のたびに確認を走らせると、訪問者にチェックを求める回数が増えるため）。
 *   通行証の期限が切れた・通らなかったときだけ、もう一度確認を走らせる
 * - 答えは、装飾なしの文章で出す。リンクにするのは、お問い合わせフォームの URL だけ
 * - 質問も答えも、保存しない（ページを離れると消える）
 */

/** 送信のときに、確認（Turnstile）のトークンを待つ長さ（ミリ秒）。チェックを求められたときの、押すまでの時間を含む */
const TOKEN_WAIT_MS = 60_000;

/** 質問の例。押すと、入力欄に入る */
const EXAMPLES = [
  "React の経験はどれくらいありますか",
  "強みは何ですか",
  "スポットの依頼はできますか",
];

/** うまくいかなかったときに出す文。contact は、お問い合わせフォームへのリンクを添えるか */
const FAILURES: Record<ChatFailure, { text: string; contact: boolean }> = {
  busy: {
    text: "ただいま混み合っています。少し時間をおいて、もう一度お試しください。",
    contact: false,
  },
  unavailable: {
    text: "ただいま、回答を作成できません。お手数ですが、お問い合わせフォームをご利用ください。",
    contact: true,
  },
  rate_limited: {
    text: "短い時間に続けて質問されました。しばらく時間をおいてから、もう一度お試しください。",
    contact: false,
  },
  daily_limit: {
    text: "本日の受付は終了しました。お手数ですが、お問い合わせフォームをご利用ください。",
    contact: true,
  },
  verification: {
    text: "送信元の確認ができませんでした。お手数ですが、もう一度お試しください。",
    contact: false,
  },
  too_long: {
    text: `質問は${QUESTION_MAX_CHARS}字以内で入力してください。`,
    contact: false,
  },
  invalid: {
    text: "質問を送信できませんでした。入力内容をご確認ください。",
    contact: false,
  },
  network: {
    text: "通信に失敗しました。接続を確認して、もう一度お試しください。",
    contact: false,
  },
};

const CONTACT_LINK = "text-accent underline underline-offset-2";

/**
 * 回る輪。答えの最初の文字が届くまでのあいだ、止まって見えないようにする。
 * OS の「視差効果を減らす」の設定のときは、回さずに、ゆっくり明滅させる。
 */
function Spinner() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4 shrink-0 animate-spin text-accent motion-reduce:animate-pulse"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" strokeOpacity="0.2" />
      <path d="M21 12a9 9 0 0 0-9-9" strokeLinecap="round" />
    </svg>
  );
}

function Answer({
  exchange,
  verifying,
  onContact,
}: {
  exchange: ChatExchange;
  /** 訪問者のチェック（Turnstile）を待っているか */
  verifying: boolean;
  onContact: () => void;
}) {
  const { answer, sources, status, ending, failure } = exchange;
  const empty = answer.trim() === "";
  return (
    <div className="mr-auto max-w-[92%]">
      {status === "waiting" && (
        <p className="flex w-fit items-center gap-2 rounded-2xl rounded-bl-md bg-tint px-3.5 py-2.5 text-sm text-sub">
          <Spinner />
          {verifying ? "送信元の確認を待っています…" : "回答を作成しています…"}
        </p>
      )}
      {!empty && (
        <div className="rounded-2xl rounded-bl-md bg-tint px-3.5 py-2.5 text-sm leading-relaxed text-ink">
          <p className="break-words whitespace-pre-wrap">
            {splitContactLinks(answer).map((part, index) =>
              part.contact ? (
                <Link
                  key={index}
                  href="/contact"
                  className={CONTACT_LINK}
                  onClick={onContact}
                >
                  {part.text}
                </Link>
              ) : (
                part.text
              ),
            )}
          </p>
          {ending === "truncated" && (
            <p className="mt-2 text-xs text-sub">
              長くなったため、途中までの表示です。
            </p>
          )}
          {status === "done" && sources.length > 0 && (
            <p className="mt-2.5 border-t border-line pt-2 text-[11px] leading-relaxed text-sub">
              根拠: {sources.join("／")}
            </p>
          )}
        </div>
      )}
      {status === "done" && empty && (
        <p className="rounded-2xl rounded-bl-md bg-tint px-3.5 py-2.5 text-sm text-sub">
          {ending === "declined"
            ? "この質問には、お答えできません。"
            : "回答を作成できませんでした。"}
        </p>
      )}
      {status === "failed" && failure && (
        <p
          role="alert"
          className={`rounded-lg bg-red-50 px-3 py-2 text-[13px] leading-relaxed text-red-700 ${empty ? "" : "mt-2"}`}
        >
          {FAILURES[failure].text}
          {FAILURES[failure].contact && (
            <>
              {" "}
              <Link href="/contact" className="underline" onClick={onContact}>
                お問い合わせフォームへ
              </Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}

export function ChatPanel({
  siteKey,
  open,
  onClose,
}: {
  siteKey: string;
  /** 枠が開いているか（開いたときに、操作の位置を枠の中へ移す） */
  open: boolean;
  onClose: () => void;
}) {
  const [exchanges, setExchanges] = useState<ChatExchange[]>([]);
  const [draft, setDraft] = useState("");
  const [verifyFailed, setVerifyFailed] = useState(false);
  /** Turnstile が、訪問者のチェックを待っているか */
  const [interactive, setInteractive] = useState(false);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  /** 取ってあって、まだ使っていない Turnstile のトークン */
  const token = useRef("");
  /** トークンが届くのを待っている送信 */
  const waiters = useRef<((value: string | null) => void)[]>([]);
  /** 受け口が出した通行証（次の質問で使う） */
  const pass = useRef<ChatPass | null>(null);
  const nextId = useRef(1);
  const abort = useRef<AbortController | null>(null);
  /** 一覧のいちばん下を見ているあいだだけ、流れてくる答えに合わせて下へ送る */
  const stick = useRef(true);

  const last = exchanges.at(-1);
  const answering = last?.status === "waiting" || last?.status === "streaming";
  const length = questionLength(draft);
  const tooLong = length > QUESTION_MAX_CHARS;
  const ready = canAsk(draft) && !answering;

  /** 待っている送信に、トークン（取れなければ null）を渡す */
  const settle = useCallback((value: string | null) => {
    const list = waiters.current;
    waiters.current = [];
    for (const resolve of list) resolve(value);
  }, []);

  /** Turnstile の部品を片付ける（部品の中から呼ばれることがあるので、少し後で行う） */
  const removeWidget = useCallback(() => {
    const id = widgetId.current;
    widgetId.current = null;
    if (id) window.setTimeout(() => window.turnstile?.remove(id), 0);
  }, []);

  /**
   * 確認を1回走らせる（部品を置くと、走り出す）。すでに走っているとき・スクリプトがまだのときは、何もしない。
   * 部品は、トークンを使ったとき・期限が切れたときに片付ける。置いたままにして、何度も確認を走らせない。
   */
  const startChallenge = useCallback(() => {
    if (!boxRef.current || !window.turnstile || widgetId.current) return;
    widgetId.current = window.turnstile.render(boxRef.current, {
      sitekey: siteKey,
      // ふだんは見せない。操作が要るときだけ、部品が出る
      appearance: "interaction-only",
      size: "flexible",
      // 期限（5分）が切れても、自動では取り直さない。要るときに、あらためて走らせる
      "refresh-expired": "never",
      callback: (value) => {
        setVerifyFailed(false);
        setInteractive(false);
        if (waiters.current.length > 0) {
          // 待っている送信があれば、すぐ使う
          settle(value);
          removeWidget();
        } else {
          token.current = value;
        }
      },
      "expired-callback": () => {
        token.current = "";
        removeWidget();
      },
      "error-callback": () => {
        token.current = "";
        setInteractive(false);
        setVerifyFailed(true);
        settle(null);
      },
      "before-interactive-callback": () => setInteractive(true),
      "after-interactive-callback": () => setInteractive(false),
    });
  }, [siteKey, settle, removeWidget]);

  useEffect(() => {
    // 枠を初めて開いたときに、1回走らせておく（最初の質問を、待たせずに送るため）。
    // スクリプトが読み込み済みのとき（お問い合わせのページから来たときなど）は、ここで走る
    startChallenge();
    return () => {
      removeWidget();
      token.current = "";
      settle(null);
    };
  }, [startChallenge, removeWidget, settle]);

  // ページを離れるときに、流れている答えを止める
  useEffect(() => () => abort.current?.abort(), []);

  useEffect(() => {
    if (!open) return;
    // マウスで使う画面では入力欄へ。指で使う画面では、開いただけでキーボードが出ないように、見出しへ移す
    const target = window.matchMedia("(pointer: fine)").matches
      ? inputRef.current
      : headingRef.current;
    target?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    const list = listRef.current;
    if (list && stick.current) list.scrollTop = list.scrollHeight;
  }, [exchanges]);

  /** 確認（Turnstile）のトークンを1つ取る。取ってあればそれを、無ければ、確認を走らせて待つ */
  function takeToken(): Promise<string | null> {
    if (token.current !== "") {
      const value = token.current;
      token.current = "";
      removeWidget();
      return Promise.resolve(value);
    }
    return new Promise((resolve) => {
      const done = (value: string | null) => {
        window.clearTimeout(timer);
        resolve(value);
      };
      const timer = window.setTimeout(() => {
        waiters.current = waiters.current.filter((waiter) => waiter !== done);
        resolve(null);
      }, TOKEN_WAIT_MS);
      waiters.current.push(done);
      startChallenge();
    });
  }

  async function ask() {
    if (!ready) return;
    const question = draft.trim();
    const id = nextId.current++;
    const history = historyFor(exchanges);

    // この往復の状態は、ここで持つ（流れてくる順に当てはめ、そのつど画面へ渡す）
    const first = startExchange(id, question);
    let current = first;
    const update = (change: (exchange: ChatExchange) => ChatExchange) => {
      current = change(current);
      const snapshot = current;
      setExchanges((all) =>
        all.map((exchange) => (exchange.id === id ? snapshot : exchange)),
      );
    };

    stick.current = true;
    setDraft("");
    setExchanges((all) => [...all, first]);

    const controller = new AbortController();
    abort.current = controller;
    try {
      // 通行証があれば、それで送る。無ければ（最初の質問、期限切れ）、確認のトークンで送る
      const response = await askChat(
        { question, history },
        { pass: pass.current, takeToken },
        { signal: controller.signal },
      );
      pass.current = response.pass;
      for await (const event of response.events) {
        update((exchange) => applyChatEvent(exchange, event));
      }
      update(closeExchange);
    } catch (error) {
      const failure =
        error instanceof ChatRequestError ? error.failure : "network";
      // 確認に通らなかったときは、通行証を捨てる（次の質問で、確認からやり直す）
      if (failure === "verification") pass.current = null;
      update((exchange) => failExchange(exchange, failure));
    }
    // 送れなかった質問は、入力欄に戻す（次の質問を書き始めていたら、戻さない）
    if (current.status === "failed") {
      setDraft((now) => (now === "" ? question : now));
    }
  }

  // 読み上げソフト向け。流れている途中の文は読ませず、終わってから全文を伝える
  let announcement = "";
  if (interactive) {
    announcement = "送信元の確認が必要です。チェックを入れてください。";
  } else if (answering) announcement = "回答を作成しています。";
  else if (last?.status === "done" && last.answer.trim() !== "") {
    announcement = `回答: ${last.answer}`;
  }

  return (
    <>
      <Script
        src={TURNSTILE_SRC}
        strategy="afterInteractive"
        onReady={startChallenge}
      />

      <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-[15px] font-extrabold outline-none"
          >
            経歴について質問する
          </h2>
          <p className="mt-0.5 text-[11.5px] text-sub">
            AI が、公開している資料をもとにお答えします。
          </p>
        </div>
        <button
          type="button"
          aria-label="閉じる"
          onClick={onClose}
          className="-mr-1.5 -mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sub transition-colors hover:bg-tint hover:text-ink"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-4.5 w-4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>

      <div
        ref={listRef}
        onScroll={(e) => {
          const list = e.currentTarget;
          stick.current =
            list.scrollHeight - list.scrollTop - list.clientHeight < 40;
        }}
        className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4"
      >
        {exchanges.length === 0 ? (
          <div>
            <p className="text-sm leading-relaxed text-sub">
              日崎の経歴、スキル、稼働の条件について、質問にお答えします。
            </p>
            <p className="mb-2 mt-5 text-xs font-bold text-ink">質問の例</p>
            <ul className="space-y-2">
              {EXAMPLES.map((example) => (
                <li key={example}>
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(example);
                      inputRef.current?.focus();
                    }}
                    className="w-full rounded-lg border border-line bg-white px-3 py-2 text-left text-[13px] text-ink transition-colors hover:border-accent hover:bg-accent-soft"
                  >
                    {example}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          exchanges.map((exchange) => (
            <div key={exchange.id} className="space-y-2.5">
              <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-accent-soft px-3.5 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap text-ink">
                {exchange.question}
              </p>
              <Answer
                exchange={exchange}
                verifying={interactive}
                onContact={onClose}
              />
            </div>
          ))
        )}
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      <form
        className="border-t border-line px-4 pb-3 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <div ref={boxRef} className={interactive ? "mb-2" : undefined} />
        {verifyFailed && (
          <p role="alert" className="mb-2 text-xs text-red-700">
            送信元の確認を読み込めませんでした。ページを再読み込みするか、
            <Link href="/contact" className="underline" onClick={onClose}>
              お問い合わせフォーム
            </Link>
            をご利用ください。
          </p>
        )}

        <div className="flex items-end gap-2">
          <label htmlFor="chat-question" className="sr-only">
            質問
          </label>
          <textarea
            id="chat-question"
            ref={inputRef}
            rows={2}
            value={draft}
            placeholder="質問を入力してください"
            enterKeyHint="send"
            aria-invalid={tooLong}
            aria-describedby="chat-question-note"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Enter で送る。Shift + Enter は改行。かな漢字変換を確定する Enter では送らない
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void ask();
              }
            }}
            className="field-sizing-content max-h-32 min-h-[3.25rem] flex-1 resize-none rounded-lg border border-line bg-white px-3 py-2 text-base leading-snug outline-none transition-colors focus:border-accent aria-[invalid=true]:border-red-400 md:text-sm"
          />
          <button
            type="submit"
            disabled={!ready}
            className="shrink-0 rounded-full bg-accent px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-accent-dark disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-accent"
          >
            送信
          </button>
        </div>

        <p
          id="chat-question-note"
          className={`mt-1.5 min-h-4 text-[11px] ${tooLong ? "text-red-700" : "text-sub"}`}
        >
          {tooLong
            ? `${QUESTION_MAX_CHARS}字以内で入力してください（いま${length}字）`
            : length > QUESTION_MAX_CHARS - 50
              ? `${length} / ${QUESTION_MAX_CHARS}字`
              : interactive
                ? "送信元の確認が必要です。上の欄にチェックを入れてください。"
                : ""}
        </p>

        <p className="mt-1 text-[10.5px] leading-relaxed text-sub">
          AI による回答です。誤りを含むことがあります。正確な内容は、
          <Link href="/contact" className="underline" onClick={onClose}>
            お問い合わせフォーム
          </Link>
          でご確認ください。
        </p>
        <p className="mt-1 text-[10.5px] leading-relaxed text-sub">
          入力した内容は、回答を作るために、外部の AI
          サービス（Anthropic、Cloudflare）に送られます。個人情報や秘密の情報は、書かないでください。
        </p>
      </form>
    </>
  );
}
