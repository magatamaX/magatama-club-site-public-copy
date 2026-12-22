/**
 * AI チャットの入力の検証。
 * 1回の量を決めておき、1問あたりの費用が見積もりから大きく外れないようにする。
 */

/** 質問の長さの上限（字） */
export const QUESTION_MAX_CHARS = 300;
/** 一緒に送れる、これまでの往復の数。今回の質問を入れて5往復まで */
export const HISTORY_MAX_TURNS = 4;
/** これまでの答えの、1つあたりの長さの上限（字）。超えた分は切る */
export const HISTORY_ANSWER_MAX_CHARS = 1500;

/** これまでの往復。画面が持っているものを、そのまま送ってくる（訪問者が書き換えられる） */
export type ChatTurn = { question: string; answer: string };

export type ChatInput = {
  question: string;
  history: ChatTurn[];
  /** Turnstile のトークン（通行証が無いとき・通らないときに使う） */
  token: string;
  /** 通行証（前の質問で、人かどうかの確認に通ったしるし。lib/chat/pass.ts）。無ければ空 */
  pass: string;
};

/**
 * 通行証。受け口が出し、画面が次の質問に付けて返す。
 * 受け口は、応答のヘッダーで渡す（本文は、答えを流すのに使っているため）。
 */
export type ChatPass = {
  value: string;
  /** 期限（1970年からのミリ秒） */
  expiresAt: number;
};
export const CHAT_PASS_HEADER = "x-chat-pass";
export const CHAT_PASS_EXPIRES_HEADER = "x-chat-pass-expires";
/** 通行証の長さの上限（字）。これより長いものは、無いものとして扱う */
export const CHAT_PASS_MAX_CHARS = 1024;

export type ChatInputError =
  "invalid" | "empty" | "too_long" | "too_many_turns";

export type ChatInputResult =
  { ok: true; value: ChatInput } | { ok: false; error: ChatInputError };

const length = (text: string) => [...text].length;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseChatInput(raw: unknown): ChatInputResult {
  const fail = (error: ChatInputError): ChatInputResult => ({
    ok: false,
    error,
  });
  if (!isRecord(raw)) return fail("invalid");
  if (typeof raw.question !== "string") return fail("invalid");
  const question = raw.question.trim();
  if (question === "") return fail("empty");
  if (length(question) > QUESTION_MAX_CHARS) return fail("too_long");

  const token = typeof raw.token === "string" ? raw.token : "";
  const pass =
    typeof raw.pass === "string" && raw.pass.length <= CHAT_PASS_MAX_CHARS
      ? raw.pass
      : "";

  const rawHistory = raw.history ?? [];
  if (!Array.isArray(rawHistory)) return fail("invalid");
  if (rawHistory.length > HISTORY_MAX_TURNS) return fail("too_many_turns");
  const history: ChatTurn[] = [];
  for (const turn of rawHistory) {
    if (!isRecord(turn)) return fail("invalid");
    if (typeof turn.question !== "string" || typeof turn.answer !== "string") {
      return fail("invalid");
    }
    const previous = turn.question.trim();
    if (previous === "") return fail("invalid");
    if (length(previous) > QUESTION_MAX_CHARS) return fail("too_long");
    history.push({
      question: previous,
      answer: [...turn.answer.trim()]
        .slice(0, HISTORY_ANSWER_MAX_CHARS)
        .join(""),
    });
  }
  return { ok: true, value: { question, history, token, pass } };
}
