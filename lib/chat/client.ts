/**
 * AI チャットの、画面の側の処理（Issue #59）。
 * React に依らない部分だけを、ここに置く（画面を描かずにテストできるようにするため）。
 *
 *   - 受け口（/api/chat）に質問を送り、流れてくる答え（1行に1つの JSON）を読む
 *   - 人かどうかの確認（Turnstile）は最初の質問だけにして、続きは、受け口が出した通行証で送る
 *   - 読んだものを、画面に出す1往復の状態に当てはめる
 *   - 次の質問と一緒に送る「これまでのやり取り」を作る
 *
 * ここから読み込むのは、型と、検証の定数だけ。Claude の SDK や指示の文面は、画面の側に持ち込まない。
 */
import type { ChatEvent } from "./answer";
import {
  CHAT_PASS_EXPIRES_HEADER,
  CHAT_PASS_HEADER,
  HISTORY_ANSWER_MAX_CHARS,
  HISTORY_MAX_TURNS,
  QUESTION_MAX_CHARS,
  type ChatPass,
  type ChatTurn,
} from "./validate";

/**
 * 答えの中に出てくる、お問い合わせフォームの URL（lib/chat/prompt.ts の CONTACT_URL と同じ値）。
 * 画面では、この URL だけをリンクにする。AI が書いたほかの URL は、文字のまま出す。
 */
export const CONTACT_URL_IN_ANSWERS = "https://magatama.club/contact";

/** うまくいかなかった理由。画面は、これを文言に直す */
export type ChatFailure =
  /** 混んでいる（少し待てば通る） */
  | "busy"
  /** いまは使えない（月の上限、設定、障害） */
  | "unavailable"
  /** 同じ送信元から、短い時間に多すぎる */
  | "rate_limited"
  /** サイト全体の、1日の受付の上限 */
  | "daily_limit"
  /** 送信元の確認（Turnstile）に通らなかった */
  | "verification"
  /** 質問が長すぎる */
  | "too_long"
  /** 入力の形が合わない */
  | "invalid"
  /** 通信の失敗 */
  | "network";

/** 画面に出す1往復（質問と、その答え） */
export type ChatExchange = {
  id: number;
  question: string;
  answer: string;
  /** 根拠にした文書の名前 */
  sources: string[];
  /** waiting: 送って、最初の文字を待っている。streaming: 答えが流れている。done・failed: 終わった */
  status: "waiting" | "streaming" | "done" | "failed";
  /** 終わり方（done のとき）。truncated: 上限で切れた。declined: モデルが応答を断った */
  ending?: "ok" | "truncated" | "declined";
  failure?: ChatFailure;
};

/** 質問の長さ（字）。受け口の検証と同じ数え方 */
export function questionLength(text: string): number {
  return [...text.trim()].length;
}

/** 送ってよい質問か（空でなく、上限の字数まで） */
export function canAsk(text: string): boolean {
  const length = questionLength(text);
  return length > 0 && length <= QUESTION_MAX_CHARS;
}

export function startExchange(id: number, question: string): ChatExchange {
  return { id, question, answer: "", sources: [], status: "waiting" };
}

/** 流れてきたものを、1往復の状態に当てはめる。終わったあとに届いたものは無視する */
export function applyChatEvent(
  exchange: ChatExchange,
  event: ChatEvent,
): ChatExchange {
  if (exchange.status === "done" || exchange.status === "failed") {
    return exchange;
  }
  switch (event.type) {
    case "text":
      return {
        ...exchange,
        answer: exchange.answer + event.text,
        status: "streaming",
      };
    case "sources":
      return { ...exchange, sources: [...new Set(event.sources)] };
    case "done":
      return { ...exchange, status: "done", ending: event.reason };
    case "error":
      return { ...exchange, status: "failed", failure: event.code };
  }
}

export function failExchange(
  exchange: ChatExchange,
  failure: ChatFailure,
): ChatExchange {
  if (exchange.status === "done" || exchange.status === "failed") {
    return exchange;
  }
  return { ...exchange, status: "failed", failure };
}

/** 流れが終わったときに呼ぶ。「done」が届かないまま終わっていたら、失敗として扱う */
export function closeExchange(exchange: ChatExchange): ChatExchange {
  return failExchange(exchange, "unavailable");
}

/**
 * 次の質問と一緒に送る、これまでのやり取り。
 * 答え終わった往復だけを、新しいほうから決まった数まで送る（古いものは送らない）。
 * 会話が長くなっても、1問あたりの量が増えない。
 */
export function historyFor(exchanges: ChatExchange[]): ChatTurn[] {
  return exchanges
    .filter(
      (exchange) =>
        exchange.status === "done" &&
        exchange.ending !== "declined" &&
        exchange.answer.trim() !== "",
    )
    .slice(-HISTORY_MAX_TURNS)
    .map((exchange) => ({
      question: exchange.question,
      answer: [...exchange.answer.trim()]
        .slice(0, HISTORY_ANSWER_MAX_CHARS)
        .join(""),
    }));
}

/** 受け口が断ったときの応答（状態コードと、error の値）を、理由に直す */
export function failureFromResponse(
  status: number,
  error?: string,
): ChatFailure {
  switch (error) {
    case "rate_limited":
      return "rate_limited";
    case "daily_limit":
      return "daily_limit";
    case "turnstile_failed":
      return "verification";
    case "too_long":
    case "too_large":
      return "too_long";
    case "empty":
    case "invalid":
    case "too_many_turns":
      return "invalid";
    case "not_configured":
      return "unavailable";
  }
  // 受け口より手前が断ったときは、受け口の形の応答（error が文字列）が付かない。状態コードで判断する。
  // Vercel Firewall の回数制限は、429 と、error がオブジェクトの JSON（{"error":{"code":"429",…}}）を返す
  if (status === 429) return "rate_limited";
  if (status === 413) return "too_long";
  return "unavailable";
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

/** 1行を読む。決めた形に合わないものは null（画面には出さない） */
export function parseChatEvent(line: string): ChatEvent | null {
  const text = line.trim();
  if (text === "") return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const event = raw as Record<string, unknown>;
  switch (event.type) {
    case "text":
      return typeof event.text === "string"
        ? { type: "text", text: event.text }
        : null;
    case "sources":
      return isStringArray(event.sources)
        ? { type: "sources", sources: event.sources }
        : null;
    case "done":
      return event.reason === "ok" ||
        event.reason === "truncated" ||
        event.reason === "declined"
        ? { type: "done", reason: event.reason }
        : null;
    case "error":
      return event.code === "busy" || event.code === "unavailable"
        ? { type: "error", code: event.code }
        : null;
    default:
      return null;
  }
}

/** 流れてくる本文を、1行ずつ読む。行の途中で区切られて届いても、つなげて読む */
export async function* readChatEvents(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<ChatEvent> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const event = parseChatEvent(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        if (event) yield event;
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    const last = parseChatEvent(buffer);
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}

/** 受け口が質問を受け付けなかった（断られた、通信できなかった） */
export class ChatRequestError extends Error {
  constructor(readonly failure: ChatFailure) {
    super(`chat request failed: ${failure}`);
    this.name = "ChatRequestError";
  }
}

/** 受け口の応答 */
export type ChatResponse = {
  /** 流れてくる答え */
  events: AsyncGenerator<ChatEvent>;
  /** 受け口が、この応答で新しく出した通行証（出さなかったときは null） */
  pass: ChatPass | null;
};

/** 応答のヘッダーから、通行証を読む。そろっていない・期限が読めないときは null */
function readPass(headers: Headers): ChatPass | null {
  const value = headers.get(CHAT_PASS_HEADER);
  const expiresAt = Number(headers.get(CHAT_PASS_EXPIRES_HEADER));
  if (!value || !Number.isFinite(expiresAt) || expiresAt <= 0) return null;
  return { value, expiresAt };
}

/**
 * 質問を1回送る。受け付けられたら、流れてくる答えを返す。
 * 人かどうかの確認には、Turnstile のトークン（token）か、通行証（pass）のどちらかを付ける。
 * 返ってきた時点で、受け口は確認を終えている。
 * 断られたとき・通信できなかったときは、ChatRequestError を投げる。
 */
export async function requestChat(
  input: {
    question: string;
    history: ChatTurn[];
    token?: string;
    pass?: string;
  },
  options: { fetch?: typeof fetch; signal?: AbortSignal } = {},
): Promise<ChatResponse> {
  const send = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await send("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: options.signal,
    });
  } catch {
    throw new ChatRequestError("network");
  }
  if (!response.ok || !response.body) {
    let error: string | undefined;
    try {
      const json = (await response.json()) as { error?: unknown };
      if (typeof json.error === "string") error = json.error;
    } catch {
      // JSON でない応答（手前の仕組みが断ったとき、など）。状態コードだけで判断する
    }
    throw new ChatRequestError(failureFromResponse(response.status, error));
  }
  return {
    events: readChatEvents(response.body),
    pass: readPass(response.headers),
  };
}

/** 通行証を、期限のどれだけ手前で使うのをやめるか（ミリ秒）。送っているあいだに切れないようにする */
export const CHAT_PASS_MARGIN_MS = 60_000;

/** いま使える通行証か */
export function passUsable(
  pass: ChatPass | null,
  now: number = Date.now(),
): pass is ChatPass {
  return pass !== null && pass.expiresAt - CHAT_PASS_MARGIN_MS > now;
}

/**
 * 質問を送る（人かどうかの確認の出し分けつき）。
 *   1. 使える通行証があれば、それで送る。Turnstile は走らせない
 *   2. 通行証が無い・期限が近い・受け口に通らなかった（送信元が変わった、など）ときは、
 *      Turnstile のトークンを取って送る。受け口は、通ったら新しい通行証を出す
 * 返す pass は、次の質問で使うもの（新しく出たもの。出なければ、いま使ったもの）。
 * takeToken は、トークンが取れなければ null を返す。そのときは、確認の失敗として投げる。
 */
export async function askChat(
  input: { question: string; history: ChatTurn[] },
  auth: {
    pass: ChatPass | null;
    takeToken: () => Promise<string | null>;
    now?: number;
  },
  options: { fetch?: typeof fetch; signal?: AbortSignal } = {},
): Promise<ChatResponse> {
  if (passUsable(auth.pass, auth.now)) {
    try {
      const response = await requestChat(
        { ...input, pass: auth.pass.value },
        options,
      );
      return { events: response.events, pass: response.pass ?? auth.pass };
    } catch (error) {
      // 通行証が通らなかったときだけ、Turnstile で確かめ直す。ほかの理由は、そのまま返す
      const rejected =
        error instanceof ChatRequestError && error.failure === "verification";
      if (!rejected) throw error;
    }
  }
  const token = await auth.takeToken();
  if (!token) throw new ChatRequestError("verification");
  return requestChat({ ...input, token }, options);
}

/** 答えの文を、文字のままの部分と、お問い合わせフォームの URL に分ける */
export function splitContactLinks(
  text: string,
): { text: string; contact: boolean }[] {
  const parts: { text: string; contact: boolean }[] = [];
  const pieces = text.split(CONTACT_URL_IN_ANSWERS);
  pieces.forEach((piece, index) => {
    if (piece !== "") parts.push({ text: piece, contact: false });
    if (index < pieces.length - 1) {
      parts.push({ text: CONTACT_URL_IN_ANSWERS, contact: true });
    }
  });
  return parts;
}
