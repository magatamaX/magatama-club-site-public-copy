/**
 * 質問に答える（AI チャット、Issue #59）。受け口と、答えの評価の両方が、ここを通る。
 *
 *   質問 → 埋め込み（失敗したら、キーワード検索だけ）→ 検索 → Claude の API → 答えを流す
 *
 * Claude の API は、公式の SDK で呼ぶ。答えは、出てきた順に ChatEvent として返す。
 */
import Anthropic from "@anthropic-ai/sdk";
import type { ChatConfig } from "./config";
import { embedQuery, getEmbedConfig } from "./embed";
import { activeAlwaysDocs, search, type SearchIndex } from "./index-file";
import {
  CONTACT_URL,
  buildMessages,
  buildSystem,
  searchQuery,
  sourceTitle,
  todayInJapan,
} from "./prompt";
import { loadSearchIndex } from "./search-index";
import type { ChatTurn } from "./validate";

/**
 * 1回の応答の上限（考える分を含む）。答えの長さは指示で決めていて、ふつうはこれよりずっと短い。
 * 1問あたりの費用が、見積もりから大きく外れないための上限。
 */
export const ANSWER_MAX_TOKENS = 4000;

/** 画面へ流すもの。1行に1つの JSON にして送る */
export type ChatEvent =
  | { type: "text"; text: string }
  /** 根拠にした文書の名前（答えの下に出す） */
  | { type: "sources"; sources: string[] }
  /** ok: 答え終わった。truncated: 上限で切れた。declined: モデルが応答を断った */
  | { type: "done"; reason: "ok" | "truncated" | "declined" }
  /** busy: 混んでいる（少し待てば通る）。unavailable: いまは使えない（上限、設定、障害） */
  | { type: "error"; code: "busy" | "unavailable" };

/** ログに出すもの。質問の文と答えの文は入れない */
export type AnswerLog = {
  model: string;
  /** 検索の方法。none は、API を呼ばなかったとき（mock） */
  search: "hybrid" | "keyword" | "vector" | "none";
  /** 渡した小分けの数 */
  hits: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** 終わり方（stop_reason、または error:<種類>） */
  stop: string;
};

/** Claude の API の、流れる応答。テストでは、にせものに差し替える */
export type AnswerStream = AsyncIterable<Anthropic.MessageStreamEvent> & {
  finalMessage(): Promise<Anthropic.Message>;
};

export type AnswerDeps = {
  index?: SearchIndex;
  now?: Date;
  embed?: (query: string) => Promise<Float32Array | null>;
  createStream?: (
    params: Anthropic.MessageStreamParams,
    signal?: AbortSignal,
  ) => AnswerStream;
  signal?: AbortSignal;
  /** 確認用の応答を流すときの、かたまりの間隔（ミリ秒）。テストでは 0 にする */
  mockDelayMs?: number;
};

/**
 * 確認用の応答（CHAT_MOCK=1）。画面の見た目（段落、リンク、根拠の欄、流れて出る様子）を確かめるためのもの。
 * 経歴の中身は書かない（AI の答えと見間違えないようにする）。
 */
export const MOCK_ANSWER = `（確認用の応答です。AI は呼んでいません）

ここに、質問への答えが表示されます。答えは、公開している文書に書かれている内容だけをもとに作られます。

文書に書かれていないことを聞かれたときは、「資料には書かれていません」と答えます。単価や条件のご相談は、お問い合わせフォーム（${CONTACT_URL}）をご案内します。`;

export const MOCK_SOURCES = ["案件の詳細（確認用の見出し）", "強み"];

/** 確認用の応答を、数文字ずつに分ける（本物の答えも、数文字ずつ届く） */
const MOCK_CHUNK_CHARS = 6;
const MOCK_DELAY_MS = 30;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function* answerQuestion(
  input: { question: string; history: ChatTurn[] },
  config: ChatConfig,
  deps: AnswerDeps = {},
): AsyncGenerator<ChatEvent, AnswerLog> {
  const log: AnswerLog = {
    model: config.model,
    search: "none",
    hits: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    stop: "",
  };

  if (config.mode === "mock") {
    const delay = deps.mockDelayMs ?? MOCK_DELAY_MS;
    const chars = [...MOCK_ANSWER];
    for (let at = 0; at < chars.length; at += MOCK_CHUNK_CHARS) {
      if (deps.signal?.aborted) break;
      if (delay > 0) await sleep(delay);
      yield {
        type: "text",
        text: chars.slice(at, at + MOCK_CHUNK_CHARS).join(""),
      };
    }
    yield { type: "sources", sources: MOCK_SOURCES };
    yield { type: "done", reason: "ok" };
    return { ...log, stop: "mock" };
  }

  const index = deps.index ?? loadSearchIndex();
  const today = todayInJapan(deps.now);
  const query = searchQuery(input.question, input.history);
  const embed =
    deps.embed ??
    ((text: string) =>
      embedQuery(text, getEmbedConfig(), {
        model: index.model,
        prefix: index.queryPrefix,
      }));
  // 埋め込みが使えないときは null。キーワード検索だけで続ける
  const queryVector = await embed(query);
  const hits = search(index, query, queryVector, { today });
  log.search = hits[0]?.method ?? "keyword";
  log.hits = hits.length;

  const params: Anthropic.MessageStreamParams = {
    model: config.model,
    max_tokens: ANSWER_MAX_TOKENS,
    system: buildSystem(activeAlwaysDocs(index, today), today),
    messages: buildMessages(input.question, input.history, hits),
    output_config: { effort: config.effort },
  };
  const createStream =
    deps.createStream ??
    ((streamParams, signal) =>
      new Anthropic({ apiKey: config.apiKey }).messages.stream(streamParams, {
        signal,
      }));

  const titles = new Map(hits.map((hit) => [hit.chunk.id, sourceTitle(hit)]));
  const cited: string[] = [];
  try {
    const stream = createStream(params, deps.signal);
    for await (const event of stream) {
      if (event.type !== "content_block_delta") continue;
      if (event.delta.type === "text_delta") {
        yield { type: "text", text: event.delta.text };
      } else if (
        event.delta.type === "citations_delta" &&
        event.delta.citation.type === "search_result_location"
      ) {
        // 渡した小分けの名前だけを出す（モデルが返した文字は、そのまま使わない）
        const title = titles.get(event.delta.citation.source);
        if (title && !cited.includes(title)) cited.push(title);
      }
    }
    const message = await stream.finalMessage();
    log.inputTokens = message.usage.input_tokens;
    log.outputTokens = message.usage.output_tokens;
    log.cacheReadTokens = message.usage.cache_read_input_tokens ?? 0;
    log.cacheWriteTokens = message.usage.cache_creation_input_tokens ?? 0;
    log.stop = message.stop_reason ?? "unknown";
    if (cited.length > 0) yield { type: "sources", sources: cited };
    if (message.stop_reason === "refusal") {
      yield { type: "done", reason: "declined" };
    } else if (message.stop_reason === "max_tokens") {
      yield { type: "done", reason: "truncated" };
    } else {
      yield { type: "done", reason: "ok" };
    }
  } catch (error) {
    // 混んでいる（429、529）は、少し待てば通る。ほかは、月の上限・設定の誤り・障害など
    const busy =
      error instanceof Anthropic.RateLimitError ||
      (error instanceof Anthropic.APIError && error.status === 529);
    const status =
      error instanceof Anthropic.APIError ? String(error.status) : "network";
    log.stop = `error:${status}`;
    yield { type: "error", code: busy ? "busy" : "unavailable" };
  }
  return log;
}
