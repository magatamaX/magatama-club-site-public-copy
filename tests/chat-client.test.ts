import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/chat/route";
import { MOCK_ANSWER, MOCK_SOURCES, type ChatEvent } from "@/lib/chat/answer";
import {
  CONTACT_URL_IN_ANSWERS,
  CHAT_PASS_MARGIN_MS,
  ChatRequestError,
  applyChatEvent,
  askChat,
  canAsk,
  closeExchange,
  failExchange,
  failureFromResponse,
  historyFor,
  parseChatEvent,
  passUsable,
  questionLength,
  readChatEvents,
  requestChat,
  splitContactLinks,
  startExchange,
  type ChatExchange,
} from "@/lib/chat/client";
import { resetChatLimits } from "@/lib/chat/limits";
import { CONTACT_URL } from "@/lib/chat/prompt";
import {
  CHAT_PASS_EXPIRES_HEADER,
  CHAT_PASS_HEADER,
  HISTORY_ANSWER_MAX_CHARS,
  HISTORY_MAX_TURNS,
  QUESTION_MAX_CHARS,
  parseChatInput,
  type ChatPass,
} from "@/lib/chat/validate";

/**
 * AI チャットの、画面の側の処理（lib/chat/client.ts）。
 * 画面は描かない。受け口が流すものを読めること、状態に当てはめられることを確かめる。
 */

/** 文字列を、決めた大きさのバイト列に切って流す（行の途中、文字の途中で切れることを再現する） */
function streamOf(
  text: string,
  chunkBytes: number,
): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(at, at + chunkBytes));
      at += chunkBytes;
    },
  });
}

async function collect(events: AsyncIterable<ChatEvent>): Promise<ChatEvent[]> {
  const all: ChatEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
}

const done = (
  id: number,
  question: string,
  answer: string,
  extra: Partial<ChatExchange> = {},
): ChatExchange => ({
  id,
  question,
  answer,
  sources: [],
  status: "done",
  ending: "ok",
  ...extra,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("質問の長さ", () => {
  it("前後の空白を除いて、字で数える（絵文字も1字）", () => {
    expect(questionLength("  あいう \n")).toBe(3);
    expect(questionLength("👍a")).toBe(2);
  });

  it("空の質問と、上限を超える質問は送れない", () => {
    expect(canAsk("")).toBe(false);
    expect(canAsk("  \n ")).toBe(false);
    expect(canAsk("あ".repeat(QUESTION_MAX_CHARS))).toBe(true);
    expect(canAsk("あ".repeat(QUESTION_MAX_CHARS + 1))).toBe(false);
  });
});

describe("流れてきたものを、1往復の状態に当てはめる", () => {
  it("文をつなげ、根拠と終わり方を入れる", () => {
    let exchange = startExchange(1, "質問");
    expect(exchange.status).toBe("waiting");
    exchange = applyChatEvent(exchange, { type: "text", text: "答えの" });
    expect(exchange.status).toBe("streaming");
    exchange = applyChatEvent(exchange, { type: "text", text: "文です。" });
    exchange = applyChatEvent(exchange, {
      type: "sources",
      sources: ["強み", "強み", "案件の詳細（見出し）"],
    });
    exchange = applyChatEvent(exchange, { type: "done", reason: "ok" });
    expect(exchange).toEqual({
      id: 1,
      question: "質問",
      answer: "答えの文です。",
      sources: ["強み", "案件の詳細（見出し）"],
      status: "done",
      ending: "ok",
    });
  });

  it("上限で切れた・断られた、を区別して持つ", () => {
    const start = startExchange(1, "質問");
    expect(
      applyChatEvent(start, { type: "done", reason: "truncated" }).ending,
    ).toBe("truncated");
    expect(
      applyChatEvent(start, { type: "done", reason: "declined" }).ending,
    ).toBe("declined");
  });

  it("エラーが届いたら失敗にする。途中まで出た文は残す", () => {
    let exchange = startExchange(1, "質問");
    exchange = applyChatEvent(exchange, { type: "text", text: "途中まで" });
    exchange = applyChatEvent(exchange, { type: "error", code: "busy" });
    expect(exchange).toMatchObject({
      status: "failed",
      failure: "busy",
      answer: "途中まで",
    });
  });

  it("終わったあとに届いたものは、無視する", () => {
    const finished = done(1, "質問", "答え");
    expect(applyChatEvent(finished, { type: "text", text: "追加" })).toBe(
      finished,
    );
    expect(applyChatEvent(finished, { type: "error", code: "busy" })).toBe(
      finished,
    );
    expect(failExchange(finished, "network")).toBe(finished);
  });

  it("「done」が届かないまま流れが終わったら、失敗として扱う", () => {
    let exchange = startExchange(1, "質問");
    exchange = applyChatEvent(exchange, { type: "text", text: "途中" });
    expect(closeExchange(exchange)).toMatchObject({
      status: "failed",
      failure: "unavailable",
    });
    const finished = done(1, "質問", "答え");
    expect(closeExchange(finished)).toBe(finished);
  });
});

describe("次の質問と一緒に送る、これまでのやり取り", () => {
  it("答え終わった往復だけを送る（失敗、断られた、答えが空、は送らない）", () => {
    const exchanges: ChatExchange[] = [
      done(1, "一問目", " 一つ目の答え \n"),
      { ...startExchange(2, "二問目"), status: "failed", failure: "busy" },
      done(3, "三問目", "", { ending: "declined" }),
      done(4, "四問目", "  "),
      done(5, "五問目", "途中までの答え", { ending: "truncated" }),
      { ...startExchange(6, "六問目"), status: "streaming", answer: "いま" },
    ];
    expect(historyFor(exchanges)).toEqual([
      { question: "一問目", answer: "一つ目の答え" },
      { question: "五問目", answer: "途中までの答え" },
    ]);
  });

  it("新しいほうから決まった数まで。長い答えは切る。受け口の検証を通る", () => {
    const exchanges = Array.from({ length: HISTORY_MAX_TURNS + 3 }, (_, i) =>
      done(i + 1, `質問${i + 1}`, "長".repeat(HISTORY_ANSWER_MAX_CHARS + 500)),
    );
    const history = historyFor(exchanges);
    expect(history.map((turn) => turn.question)).toEqual(
      exchanges.slice(-HISTORY_MAX_TURNS).map((exchange) => exchange.question),
    );
    expect([...history[0].answer].length).toBe(HISTORY_ANSWER_MAX_CHARS);
    const parsed = parseChatInput({
      question: "次の質問",
      history,
      token: "t",
    });
    expect(parsed).toEqual({
      ok: true,
      value: { question: "次の質問", history, token: "t", pass: "" },
    });
    // いちばん長いときでも、受け口が読む本文の上限（32KB）に収まる
    const body = JSON.stringify({
      question: "あ".repeat(QUESTION_MAX_CHARS),
      history: history.map((turn) => ({
        ...turn,
        question: "あ".repeat(QUESTION_MAX_CHARS),
      })),
      token: "t".repeat(2048),
      pass: "p".repeat(1024),
    });
    expect(new TextEncoder().encode(body).length).toBeLessThan(32 * 1024);
  });
});

describe("受け口が断ったときの応答を、理由に直す", () => {
  it("受け口が返す error の値を、すべて読める", () => {
    expect(failureFromResponse(503, "not_configured")).toBe("unavailable");
    expect(failureFromResponse(413, "too_large")).toBe("too_long");
    expect(failureFromResponse(400, "too_long")).toBe("too_long");
    expect(failureFromResponse(400, "invalid")).toBe("invalid");
    expect(failureFromResponse(400, "empty")).toBe("invalid");
    expect(failureFromResponse(400, "too_many_turns")).toBe("invalid");
    expect(failureFromResponse(429, "rate_limited")).toBe("rate_limited");
    expect(failureFromResponse(429, "daily_limit")).toBe("daily_limit");
    expect(failureFromResponse(403, "turnstile_failed")).toBe("verification");
  });

  it("受け口の形の error が付かない応答は、状態コードで判断する", () => {
    expect(failureFromResponse(429)).toBe("rate_limited");
    expect(failureFromResponse(413)).toBe("too_long");
    expect(failureFromResponse(500)).toBe("unavailable");
    expect(failureFromResponse(403, "知らない値")).toBe("unavailable");
  });
});

describe("流れてくる本文を読む", () => {
  it("決めた形の行だけを読む", () => {
    expect(parseChatEvent('{"type":"text","text":"あ"}')).toEqual({
      type: "text",
      text: "あ",
    });
    expect(parseChatEvent('{"type":"sources","sources":["強み"]}')).toEqual({
      type: "sources",
      sources: ["強み"],
    });
    expect(parseChatEvent('{"type":"done","reason":"truncated"}')).toEqual({
      type: "done",
      reason: "truncated",
    });
    expect(parseChatEvent('{"type":"error","code":"busy"}')).toEqual({
      type: "error",
      code: "busy",
    });
    for (const line of [
      "",
      "   ",
      "{こわれた JSON",
      "null",
      '"text"',
      '{"type":"text","text":1}',
      '{"type":"sources","sources":["強み",1]}',
      '{"type":"done","reason":"知らない"}',
      '{"type":"error","code":"知らない"}',
      '{"type":"知らない"}',
    ]) {
      expect(parseChatEvent(line), line).toBeNull();
    }
  });

  it("行の途中・文字の途中で切れて届いても、つなげて読む", async () => {
    const events: ChatEvent[] = [
      { type: "text", text: "日崎は、" },
      { type: "text", text: "React を7年以上使っています。\n\n2段落目。" },
      { type: "sources", sources: ["案件の詳細（見出し）"] },
      { type: "done", reason: "ok" },
    ];
    const body = events.map((event) => `${JSON.stringify(event)}\n`).join("");
    for (const chunkBytes of [1, 2, 3, 7, 64, 4096]) {
      expect(await collect(readChatEvents(streamOf(body, chunkBytes)))).toEqual(
        events,
      );
    }
  });

  it("空の行と、形の合わない行は飛ばす。最後の行に改行が無くても読む", async () => {
    const body =
      '{"type":"text","text":"あ"}\n\n{"type":"知らない"}\nこわれた行\n{"type":"done","reason":"ok"}';
    expect(await collect(readChatEvents(streamOf(body, 5)))).toEqual([
      { type: "text", text: "あ" },
      { type: "done", reason: "ok" },
    ]);
  });
});

describe("質問を送る", () => {
  const BODY = '{"type":"text","text":"答え"}\n{"type":"done","reason":"ok"}\n';

  it("受け口に JSON で送り、流れてくる答えを返す", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(streamOf(BODY, 9));
    }) as unknown as typeof fetch;
    const input = {
      question: "質問",
      history: [{ question: "前の質問", answer: "前の答え" }],
      token: "t",
    };
    const response = await requestChat(input, { fetch: fakeFetch });
    expect(await collect(response.events)).toEqual([
      { type: "text", text: "答え" },
      { type: "done", reason: "ok" },
    ]);
    // 受け口が通行証を出さなかったとき
    expect(response.pass).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/chat");
    expect(calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init.body))).toEqual(input);
  });

  it("受け口が通行証を出したら、応答のヘッダーから読む", async () => {
    const withHeaders = (headers: Record<string, string>) =>
      (async () =>
        new Response(streamOf(BODY, 64), {
          headers,
        })) as unknown as typeof fetch;
    const input = { question: "質問", history: [], token: "t" };
    const ok = await requestChat(input, {
      fetch: withHeaders({
        [CHAT_PASS_HEADER]: "pass-value",
        [CHAT_PASS_EXPIRES_HEADER]: "1800000000000",
      }),
    });
    expect(ok.pass).toEqual({ value: "pass-value", expiresAt: 1800000000000 });
    // 期限が読めないもの・片方しか無いものは、通行証として扱わない
    const broken: Record<string, string>[] = [
      { [CHAT_PASS_HEADER]: "pass-value" },
      { [CHAT_PASS_EXPIRES_HEADER]: "1800000000000" },
      { [CHAT_PASS_HEADER]: "pass-value", [CHAT_PASS_EXPIRES_HEADER]: "x" },
    ];
    for (const headers of broken) {
      const response = await requestChat(input, {
        fetch: withHeaders(headers),
      });
      expect(response.pass).toBeNull();
    }
  });

  it("断られたら、理由を付けて投げる", async () => {
    const cases: [Response, string][] = [
      [
        Response.json({ ok: false, error: "rate_limited" }, { status: 429 }),
        "rate_limited",
      ],
      [
        Response.json(
          { ok: false, error: "turnstile_failed" },
          { status: 403 },
        ),
        "verification",
      ],
      [
        Response.json({ ok: false, error: "not_configured" }, { status: 503 }),
        "unavailable",
      ],
      // 受け口より手前が断ったとき。Vercel Firewall の回数制限は、error がオブジェクトの JSON を返す
      // （2026-12-22 に、本番で見た形）
      [
        Response.json(
          { error: { code: "429", message: "Too Many Requests", id: "x" } },
          { status: 429 },
        ),
        "rate_limited",
      ],
      // JSON でない本文
      [new Response("Too Many Requests", { status: 429 }), "rate_limited"],
      [new Response("<html>", { status: 502 }), "unavailable"],
    ];
    for (const [response, failure] of cases) {
      const fakeFetch = (async () => response) as unknown as typeof fetch;
      const error = await requestChat(
        { question: "質問", history: [], token: "t" },
        { fetch: fakeFetch },
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ChatRequestError);
      expect((error as ChatRequestError).failure).toBe(failure);
    }
  });

  it("通信できなかったら、通信の失敗として投げる", async () => {
    const fakeFetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    const error = await requestChat(
      { question: "質問", history: [], token: "t" },
      { fetch: fakeFetch },
    ).catch((e: unknown) => e);
    expect((error as ChatRequestError).failure).toBe("network");
  });
});

describe("人かどうかの確認の出し分け（最初はトークン、続きは通行証）", () => {
  const NOW = 1_800_000_000_000;
  const INPUT = { question: "質問", history: [] };
  const BODY = '{"type":"done","reason":"ok"}\n';
  const GOOD: ChatPass = { value: "good-pass", expiresAt: NOW + 20 * 60_000 };
  const FRESH: ChatPass = { value: "fresh-pass", expiresAt: NOW + 30 * 60_000 };

  /**
   * にせものの受け口。通行証は GOOD だけを通し、トークンは "t" だけを通す。
   * トークンで通ったときは、新しい通行証（FRESH）を出す。
   */
  function fakeRoute() {
    const bodies: Record<string, unknown>[] = [];
    const send = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      bodies.push(body);
      if (body.pass === GOOD.value) return new Response(streamOf(BODY, 64));
      if (body.token === "t") {
        return new Response(streamOf(BODY, 64), {
          headers: {
            [CHAT_PASS_HEADER]: FRESH.value,
            [CHAT_PASS_EXPIRES_HEADER]: String(FRESH.expiresAt),
          },
        });
      }
      return Response.json(
        { ok: false, error: "turnstile_failed" },
        { status: 403 },
      );
    }) as unknown as typeof fetch;
    return { bodies, send };
  }

  it("期限まで余裕のある通行証だけを使う", () => {
    expect(passUsable(null, NOW)).toBe(false);
    expect(passUsable(GOOD, NOW)).toBe(true);
    const soon = { value: "p", expiresAt: NOW + CHAT_PASS_MARGIN_MS };
    expect(passUsable(soon, NOW)).toBe(false);
    expect(passUsable({ ...soon, expiresAt: soon.expiresAt + 1 }, NOW)).toBe(
      true,
    );
    expect(passUsable({ value: "p", expiresAt: NOW - 1 }, NOW)).toBe(false);
  });

  it("通行証が無いとき（最初の質問）は、確認のトークンで送り、出た通行証を返す", async () => {
    const route = fakeRoute();
    const takeToken = vi.fn(async () => "t");
    const response = await askChat(
      INPUT,
      { pass: null, takeToken, now: NOW },
      { fetch: route.send },
    );
    expect(await collect(response.events)).toEqual([
      { type: "done", reason: "ok" },
    ]);
    expect(response.pass).toEqual(FRESH);
    expect(takeToken).toHaveBeenCalledTimes(1);
    expect(route.bodies).toEqual([{ ...INPUT, token: "t" }]);
  });

  it("使える通行証があれば、それで送る。確認は走らせない", async () => {
    const route = fakeRoute();
    const takeToken = vi.fn(async () => "t");
    const response = await askChat(
      INPUT,
      { pass: GOOD, takeToken, now: NOW },
      { fetch: route.send },
    );
    await collect(response.events);
    // 新しい通行証は出ないので、同じものを次も使う
    expect(response.pass).toEqual(GOOD);
    expect(takeToken).not.toHaveBeenCalled();
    expect(route.bodies).toEqual([{ ...INPUT, pass: GOOD.value }]);
  });

  it("通行証が受け口に通らなかったら、確認をやり直して、送り直す", async () => {
    const route = fakeRoute();
    const takeToken = vi.fn(async () => "t");
    // 送信元が変わった、などで通らなくなった通行証（期限は残っている）
    const stale: ChatPass = { value: "stale-pass", expiresAt: GOOD.expiresAt };
    const response = await askChat(
      INPUT,
      { pass: stale, takeToken, now: NOW },
      { fetch: route.send },
    );
    await collect(response.events);
    expect(response.pass).toEqual(FRESH);
    expect(takeToken).toHaveBeenCalledTimes(1);
    expect(route.bodies).toEqual([
      { ...INPUT, pass: stale.value },
      { ...INPUT, token: "t" },
    ]);
  });

  it("期限の近い通行証は使わず、確認のトークンで送る", async () => {
    const route = fakeRoute();
    const takeToken = vi.fn(async () => "t");
    const response = await askChat(
      INPUT,
      { pass: { ...GOOD, expiresAt: NOW + 1000 }, takeToken, now: NOW },
      { fetch: route.send },
    );
    await collect(response.events);
    expect(response.pass).toEqual(FRESH);
    expect(route.bodies).toEqual([{ ...INPUT, token: "t" }]);
  });

  it("確認のトークンが取れなければ、送らずに、確認の失敗として投げる", async () => {
    const route = fakeRoute();
    const error = await askChat(
      INPUT,
      { pass: null, takeToken: async () => null, now: NOW },
      { fetch: route.send },
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ChatRequestError);
    expect((error as ChatRequestError).failure).toBe("verification");
    expect(route.bodies).toEqual([]);
  });

  it("確認のほかの理由で断られたときは、やり直さない", async () => {
    const calls: unknown[] = [];
    const limited = (async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      return Response.json(
        { ok: false, error: "rate_limited" },
        { status: 429 },
      );
    }) as unknown as typeof fetch;
    const takeToken = vi.fn(async () => "t");
    const error = await askChat(
      INPUT,
      { pass: GOOD, takeToken, now: NOW },
      { fetch: limited },
    ).catch((e: unknown) => e);
    expect((error as ChatRequestError).failure).toBe("rate_limited");
    expect(takeToken).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });
});

describe("受け口と画面の、やり取りの形が合っている", () => {
  it("確認用のモードの受け口と、2問つづけてやり取りできる（確認は最初の1回だけ）", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret-key");
    vi.stubEnv("AUTH_SECRET", "test-auth-secret");
    vi.stubEnv("CHAT_MOCK", "1");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    resetChatLimits();
    vi.spyOn(console, "log").mockImplementation(() => {});
    // 受け口が外へ出すのは、Turnstile の確認だけ（確認用のモードでは、AI も埋め込みも呼ばない）
    const outside = vi.fn(
      async () => new Response(JSON.stringify({ success: true })),
    );
    vi.stubGlobal("fetch", outside);

    // 画面の側の fetch を、受け口の関数に直接つなぐ
    const toRoute = (async (url: string, init: RequestInit) =>
      POST(
        new NextRequest(`https://example.com${url}`, {
          method: init.method,
          body: String(init.body),
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "203.0.113.20",
          },
        }),
      )) as unknown as typeof fetch;
    const takeToken = vi.fn(async () => "t");

    // 1問目: 通行証が無いので、確認のトークンで送る
    let exchange = startExchange(1, "React の経験はどれくらいありますか");
    const first = await askChat(
      { question: exchange.question, history: [] },
      { pass: null, takeToken },
      { fetch: toRoute },
    );
    for await (const event of first.events) {
      exchange = applyChatEvent(exchange, event);
    }
    exchange = closeExchange(exchange);

    expect(exchange).toEqual({
      id: 1,
      question: "React の経験はどれくらいありますか",
      answer: MOCK_ANSWER,
      sources: MOCK_SOURCES,
      status: "done",
      ending: "ok",
    });
    expect(first.pass).not.toBeNull();
    expect(passUsable(first.pass)).toBe(true);

    // 2問目: 受け口が出した通行証で送る。確認（Turnstile）は、もう走らない
    let second = startExchange(2, "それは何年ですか");
    const next = await askChat(
      { question: second.question, history: historyFor([exchange]) },
      { pass: first.pass, takeToken },
      { fetch: toRoute },
    );
    for await (const event of next.events) {
      second = applyChatEvent(second, event);
    }
    expect(closeExchange(second)).toMatchObject({
      status: "done",
      answer: MOCK_ANSWER,
    });
    expect(next.pass).toEqual(first.pass);
    expect(takeToken).toHaveBeenCalledTimes(1);
    expect(outside).toHaveBeenCalledTimes(1);
  });
});

describe("答えの中の、お問い合わせフォームの URL", () => {
  it("AI への指示に書いた URL と同じ", () => {
    expect(CONTACT_URL_IN_ANSWERS).toBe(CONTACT_URL);
  });

  it("その URL だけを、リンクにする部分として分ける", () => {
    expect(splitContactLinks("資料には書かれていません。")).toEqual([
      { text: "資料には書かれていません。", contact: false },
    ]);
    expect(
      splitContactLinks(`ご相談は、${CONTACT_URL} で受け付けています。`),
    ).toEqual([
      { text: "ご相談は、", contact: false },
      { text: CONTACT_URL, contact: true },
      { text: " で受け付けています。", contact: false },
    ]);
    expect(splitContactLinks(`${CONTACT_URL}と${CONTACT_URL}`)).toEqual([
      { text: CONTACT_URL, contact: true },
      { text: "と", contact: false },
      { text: CONTACT_URL, contact: true },
    ]);
    // ほかの URL は、文字のまま
    expect(
      splitContactLinks("https://example.com/contact を見てください"),
    ).toEqual([
      { text: "https://example.com/contact を見てください", contact: false },
    ]);
    expect(splitContactLinks("")).toEqual([]);
  });
});
