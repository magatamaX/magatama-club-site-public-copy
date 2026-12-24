import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import {
  ANSWER_MAX_TOKENS,
  MOCK_ANSWER,
  MOCK_SOURCES,
  answerQuestion,
  type AnswerLog,
  type AnswerStream,
  type ChatEvent,
} from "@/lib/chat/answer";
import {
  DEFAULT_CHAT_MODEL,
  getChatConfig,
  type ChatConfig,
} from "@/lib/chat/config";
import {
  activeAlwaysDocs,
  toSearchIndex,
  type IndexFile,
} from "@/lib/chat/index-file";
import {
  CHAT_DAILY_MAX,
  CHAT_RATE_MAX,
  CHAT_RATE_WINDOW_MS,
  allowChatRequest,
  allowChatToday,
  resetChatLimits,
} from "@/lib/chat/limits";
import {
  CONTACT_URL,
  SYSTEM_INSTRUCTIONS,
  ageOn,
  buildMessages,
  buildSystem,
  findBirthDate,
  searchQuery,
  toSearchResults,
  todayInJapan,
} from "@/lib/chat/prompt";
import {
  HISTORY_ANSWER_MAX_CHARS,
  HISTORY_MAX_TURNS,
  QUESTION_MAX_CHARS,
  parseChatInput,
} from "@/lib/chat/validate";

const chunk = (heading: string, body: string, lead = "") => ({
  id: `a.md#${heading}`,
  file: "a.md",
  title: "文書",
  heading,
  lead,
  body,
  hash: heading,
  vector: null,
});
const FILE: IndexFile = {
  note: "",
  model: "model",
  queryPrefix: "",
  dims: 2,
  always: [
    {
      file: "プロフィール.md",
      title: "プロフィール",
      body: "- 生年月日: 1990年4月10日",
    },
    {
      file: "稼働の条件.md",
      title: "稼働の条件",
      body: "スポット（単発）のご依頼",
      expires: "2027-02-05",
    },
  ],
  chunks: [
    chunk(
      "帳票",
      "帳票のPDFを生成する基盤を実装した。\n\nテストも書いた。",
      "番号の読み方",
    ),
    chunk("アプリ", "モバイルアプリを開発した。"),
  ],
};
const index = toSearchIndex(FILE);
const LIVE: ChatConfig = {
  mode: "live",
  apiKey: "sk-test",
  model: "claude-test",
  effort: "medium",
  turnstileSecretKey: "secret",
};

describe("受け口の設定", () => {
  it("Turnstile の鍵と API キーがそろっているときだけ、設定を返す", () => {
    expect(getChatConfig({})).toBeNull();
    expect(getChatConfig({ ANTHROPIC_API_KEY: "k" })).toBeNull();
    expect(getChatConfig({ TURNSTILE_SECRET_KEY: "s" })).toBeNull();
    expect(
      getChatConfig({ TURNSTILE_SECRET_KEY: "s", ANTHROPIC_API_KEY: "k" }),
    ).toEqual({
      mode: "live",
      apiKey: "k",
      model: DEFAULT_CHAT_MODEL,
      effort: "medium",
      turnstileSecretKey: "s",
    });
  });

  it("モデルと考える深さは、環境変数で替えられる。知らない値は既定に戻す", () => {
    const env = { TURNSTILE_SECRET_KEY: "s", ANTHROPIC_API_KEY: "k" };
    expect(
      getChatConfig({ ...env, CHAT_MODEL: "claude-x", CHAT_EFFORT: "low" }),
    ).toMatchObject({ model: "claude-x", effort: "low" });
    expect(getChatConfig({ ...env, CHAT_EFFORT: "max" })?.effort).toBe(
      "medium",
    );
  });

  it("CHAT_MOCK=1 なら、API キーが無くても動く（キーは持たない）", () => {
    expect(
      getChatConfig({
        TURNSTILE_SECRET_KEY: "s",
        CHAT_MOCK: "1",
        ANTHROPIC_API_KEY: "k",
      }),
    ).toMatchObject({ mode: "mock", apiKey: "" });
  });
});

describe("入力の検証", () => {
  it("質問の前後の空白を除く。これまでのやり取りは、無くてもよい", () => {
    expect(parseChatInput({ question: "  経験は？ ", token: "t" })).toEqual({
      ok: true,
      value: { question: "経験は？", history: [], token: "t", pass: "" },
    });
  });

  it("形の違う入力、空の質問、長すぎる質問を断る", () => {
    expect(parseChatInput(null)).toEqual({ ok: false, error: "invalid" });
    expect(parseChatInput({ question: 1 })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(parseChatInput({ question: "   " })).toEqual({
      ok: false,
      error: "empty",
    });
    expect(
      parseChatInput({ question: "あ".repeat(QUESTION_MAX_CHARS) }).ok,
    ).toBe(true);
    expect(
      parseChatInput({ question: "あ".repeat(QUESTION_MAX_CHARS + 1) }),
    ).toEqual({ ok: false, error: "too_long" });
    expect(parseChatInput({ question: "a", history: "x" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(
      parseChatInput({ question: "a", history: [{ question: "q" }] }),
    ).toEqual({ ok: false, error: "invalid" });
  });

  it("これまでの往復が多すぎるときは断る。長い答えは切る", () => {
    const turn = { question: "前の質問", answer: "あ".repeat(5000) };
    const ok = parseChatInput({
      question: "a",
      history: Array.from({ length: HISTORY_MAX_TURNS }, () => turn),
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect([...ok.value.history[0].answer].length).toBe(
        HISTORY_ANSWER_MAX_CHARS,
      );
    }
    expect(
      parseChatInput({
        question: "a",
        history: Array.from({ length: HISTORY_MAX_TURNS + 1 }, () => turn),
      }),
    ).toEqual({ ok: false, error: "too_many_turns" });
  });
});

describe("回数制限", () => {
  it("同じ送信元は、決めた時間のあいだ、決めた回数まで", () => {
    resetChatLimits();
    const now = 1_000_000;
    for (let i = 0; i < CHAT_RATE_MAX; i++) {
      expect(allowChatRequest("ip", now + i)).toBe(true);
    }
    expect(allowChatRequest("ip", now + 100)).toBe(false);
    expect(allowChatRequest("other", now + 100)).toBe(true);
    expect(allowChatRequest("ip", now + CHAT_RATE_WINDOW_MS + 100)).toBe(true);
  });

  it("サイト全体の1日の上限。日付が変わると、数え直す", () => {
    resetChatLimits();
    for (let i = 0; i < CHAT_DAILY_MAX; i++) {
      expect(allowChatToday("2026-12-22")).toBe(true);
    }
    expect(allowChatToday("2026-12-22")).toBe(false);
    expect(allowChatToday("2026-12-23")).toBe(true);
  });
});

describe("Claude に渡すものの組み立て", () => {
  it("今日の日付は、日本時間で数える", () => {
    expect(todayInJapan(new Date("2026-12-22T14:59:59Z"))).toBe("2026-12-22");
    expect(todayInJapan(new Date("2026-12-22T15:00:00Z"))).toBe("2026-12-23");
  });

  it("年齢は、誕生日の当日に1つ増える", () => {
    const birth = { year: 1990, month: 4, day: 10 };
    expect(ageOn(birth, "2026-04-09")).toBe(35);
    expect(ageOn(birth, "2026-04-10")).toBe(36);
    expect(ageOn(birth, "2026-12-31")).toBe(36);
    expect(ageOn(birth, "2027-01-01")).toBe(36);
  });

  it("生年月日は、渡す文書から読む。無ければ、年齢を渡さない", () => {
    expect(findBirthDate(FILE.always)).toEqual({
      year: 1990,
      month: 4,
      day: 10,
    });
    expect(findBirthDate([])).toBeNull();
    const system = buildSystem([], "2026-12-22");
    expect(system[2].text).toContain("2026年12月22日");
    expect(system[2].text).not.toContain("歳");
  });

  it("指示、毎回渡す文書、今日の情報の順に並べ、2つ目までをキャッシュに載せる", () => {
    const system = buildSystem(FILE.always, "2026-12-22");
    expect(system.map((block) => block.cache_control ?? null)).toEqual([
      null,
      { type: "ephemeral" },
      null,
    ]);
    expect(system[0].text).toBe(SYSTEM_INSTRUCTIONS);
    expect(system[1].text).toContain("## 文書: プロフィール");
    expect(system[1].text).toContain("スポット（単発）のご依頼");
    expect(system[2].text).toContain("日崎の年齢: 36歳");
    // 日付で変わるものは、キャッシュに載せる部分に入れない
    expect(system[0].text + system[1].text).not.toContain("2026年12月22日");
  });

  it("期限を過ぎた文書は、渡さない（期限の日までは渡す）", () => {
    const names = (today: string) =>
      activeAlwaysDocs(index, today).map((doc) => doc.file);
    expect(names("2027-02-05")).toEqual(["プロフィール.md", "稼働の条件.md"]);
    expect(names("2027-02-06")).toEqual(["プロフィール.md"]);
  });

  it("小分けは、段落ごとのかたまりに分けて、引用を付けられる形で渡す", () => {
    const hits = [
      { chunk: FILE.chunks[0], method: "keyword" as const },
      { chunk: FILE.chunks[1], method: "keyword" as const },
    ];
    const results = toSearchResults(hits);
    expect(results[0]).toEqual({
      type: "search_result",
      source: "a.md#帳票",
      title: "文書（帳票）",
      content: [
        { type: "text", text: "番号の読み方" },
        { type: "text", text: "帳票のPDFを生成する基盤を実装した。" },
        { type: "text", text: "テストも書いた。" },
      ],
      citations: { enabled: true },
    });
    expect(results.every((result) => result.citations?.enabled)).toBe(true);
  });

  it("これまでのやり取りは、AI の発言としてではなく、質問と同じ所に記録として置く", () => {
    const messages = buildMessages(
      "それは何年ですか",
      [{ question: "React の経験は？", answer: "あります。" }],
      [],
    );
    expect(messages.length).toBe(1);
    expect(messages[0].role).toBe("user");
    const content = messages[0].content as Anthropic.ContentBlockParam[];
    const last = content.at(-1);
    expect(last?.type).toBe("text");
    const text = last?.type === "text" ? last.text : "";
    expect(text).toContain("訪問者: React の経験は？");
    expect(text).toContain("案内役: あります。");
    expect(text.endsWith("質問:\n\nそれは何年ですか")).toBe(true);
  });

  it("続きの質問は、直前の質問とつなげて検索する", () => {
    expect(searchQuery("それは何年ですか", [])).toBe("それは何年ですか");
    expect(
      searchQuery("それは何年ですか", [
        { question: "最初の質問", answer: "" },
        { question: "React の経験は？", answer: "" },
      ]),
    ).toBe("React の経験は？\nそれは何年ですか");
  });
});

/** にせものの応答。イベントを順に流し、最後のメッセージを返す */
function fakeStream(
  events: unknown[],
  final: { stop_reason: string; usage?: Partial<Anthropic.Usage> },
): AnswerStream {
  return {
    async *[Symbol.asyncIterator]() {
      for (const event of events) yield event as Anthropic.MessageStreamEvent;
    },
    finalMessage: async () =>
      ({
        stop_reason: final.stop_reason,
        usage: {
          input_tokens: 100,
          output_tokens: 20,
          cache_read_input_tokens: 5000,
          cache_creation_input_tokens: 0,
          ...final.usage,
        },
      }) as unknown as Anthropic.Message,
  };
}
const text = (value: string) => ({
  type: "content_block_delta",
  index: 0,
  delta: { type: "text_delta", text: value },
});
const citation = (source: string) => ({
  type: "content_block_delta",
  index: 0,
  delta: {
    type: "citations_delta",
    citation: {
      type: "search_result_location",
      source,
      title: "モデルが返した題名",
      cited_text: "",
      search_result_index: 0,
      start_block_index: 0,
      end_block_index: 1,
    },
  },
});

async function collect(
  events: AsyncGenerator<ChatEvent, AnswerLog>,
): Promise<{ events: ChatEvent[]; log: AnswerLog }> {
  const seen: ChatEvent[] = [];
  let next = await events.next();
  while (!next.done) {
    seen.push(next.value);
    next = await events.next();
  }
  return { events: seen, log: next.value };
}

describe("質問に答える", () => {
  it("検索して Claude に渡し、答えと根拠を流す", async () => {
    let sent: Anthropic.MessageStreamParams | undefined;
    const { events, log } = await collect(
      answerQuestion({ question: "帳票の経験は？", history: [] }, LIVE, {
        index,
        now: new Date("2026-12-22T03:00:00Z"),
        embed: async () => null,
        createStream: (params) => {
          sent = params;
          return fakeStream(
            [
              { type: "message_start" },
              text("帳票の基盤を"),
              citation("a.md#帳票"),
              text("実装しました。"),
              citation("a.md#帳票"),
              citation("知らない出どころ"),
            ],
            { stop_reason: "end_turn" },
          );
        },
      }),
    );
    expect(events).toEqual([
      { type: "text", text: "帳票の基盤を" },
      { type: "text", text: "実装しました。" },
      // 渡した小分けの名前だけを、重ねずに出す
      { type: "sources", sources: ["文書（帳票）"] },
      { type: "done", reason: "ok" },
    ]);
    expect(log).toEqual({
      model: "claude-test",
      search: "keyword",
      hits: 1,
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 5000,
      cacheWriteTokens: 0,
      stop: "end_turn",
    });
    expect(sent?.model).toBe("claude-test");
    expect(sent?.max_tokens).toBe(ANSWER_MAX_TOKENS);
    expect(sent?.output_config).toEqual({ effort: "medium" });
    const content = sent?.messages[0].content as Anthropic.ContentBlockParam[];
    expect(content.map((block) => block.type)).toEqual([
      "search_result",
      "text",
    ]);
    // 期限の内なので、稼働の条件も渡している
    expect(JSON.stringify(sent?.system)).toContain("スポット（単発）のご依頼");
  });

  it("モデルが断ったとき、上限で切れたときは、終わり方で知らせる", async () => {
    const run = async (stop: string) =>
      (
        await collect(
          answerQuestion({ question: "帳票", history: [] }, LIVE, {
            index,
            embed: async () => null,
            createStream: () => fakeStream([text("…")], { stop_reason: stop }),
          }),
        )
      ).events.at(-1);
    expect(await run("refusal")).toEqual({ type: "done", reason: "declined" });
    expect(await run("max_tokens")).toEqual({
      type: "done",
      reason: "truncated",
    });
  });

  it("API のエラーは、例外にせず、決めた合図で知らせる", async () => {
    const run = async (error: unknown) =>
      collect(
        answerQuestion({ question: "帳票", history: [] }, LIVE, {
          index,
          embed: async () => null,
          createStream: () => ({
            async *[Symbol.asyncIterator]() {
              throw error;
            },
            finalMessage: async () => {
              throw error;
            },
          }),
        }),
      );
    const headers = new Headers();
    const busy = await run(
      Anthropic.APIError.generate(429, undefined, "rate", headers),
    );
    expect(busy.events).toEqual([{ type: "error", code: "busy" }]);
    expect(busy.log.stop).toBe("error:429");
    const overloaded = await run(
      Anthropic.APIError.generate(529, undefined, "overloaded", headers),
    );
    expect(overloaded.events).toEqual([{ type: "error", code: "busy" }]);
    // 月の上限に達した、キーが無効、などは、待っても通らない
    const limit = await run(
      Anthropic.APIError.generate(400, undefined, "limit", headers),
    );
    expect(limit.events).toEqual([{ type: "error", code: "unavailable" }]);
    const network = await run(new Error("socket hang up"));
    expect(network.events).toEqual([{ type: "error", code: "unavailable" }]);
    expect(network.log.stop).toBe("error:network");
  });

  it("確認用のモードでは、どの API も呼ばずに、決まった文を返す", async () => {
    const { events, log } = await collect(
      answerQuestion(
        { question: "帳票", history: [] },
        { ...LIVE, mode: "mock", apiKey: "" },
        {
          embed: async () => {
            throw new Error("呼ばれた");
          },
          createStream: () => {
            throw new Error("呼ばれた");
          },
          mockDelayMs: 0,
        },
      ),
    );
    // 本物の答えと同じく、文は数文字ずつに分かれて届く。つなげると、決まった文になる
    const texts = events.filter((event) => event.type === "text");
    expect(texts.length).toBeGreaterThan(1);
    expect(texts.map((event) => event.text).join("")).toBe(MOCK_ANSWER);
    expect(MOCK_ANSWER).toContain(CONTACT_URL);
    expect(events.slice(texts.length)).toEqual([
      { type: "sources", sources: MOCK_SOURCES },
      { type: "done", reason: "ok" },
    ]);
    expect(log.stop).toBe("mock");
  });
});
