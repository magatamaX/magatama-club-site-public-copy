import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AnswerLog, ChatEvent } from "@/lib/chat/answer";
import { CHAT_RATE_MAX, resetChatLimits } from "@/lib/chat/limits";
import { issueChatPass } from "@/lib/chat/pass";
import {
  CHAT_PASS_EXPIRES_HEADER,
  CHAT_PASS_HEADER,
} from "@/lib/chat/validate";

const BASE = "https://example.com";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const QUESTION = "内緒の質問です";

const LOG: AnswerLog = {
  model: "claude-test",
  search: "hybrid",
  hits: 6,
  inputTokens: 100,
  outputTokens: 20,
  cacheReadTokens: 5000,
  cacheWriteTokens: 0,
  stop: "end_turn",
};

// Claude を呼ぶ所は、にせものに差し替える（中身は tests/chat-answer.test.ts で確かめている）
const answerCalls: { question: string }[] = [];
let answerEvents: ChatEvent[] = [];
vi.mock("@/lib/chat/answer", () => ({
  answerQuestion: async function* (input: { question: string }) {
    answerCalls.push(input);
    for (const event of answerEvents) yield event;
    return LOG;
  },
}));

const { POST } = await import("@/app/api/chat/route");

let turnstileOk: boolean;
let fetchMock: ReturnType<typeof vi.fn>;
let logs: string[];

function chatReq(body: unknown, ip = "203.0.113.10"): NextRequest {
  return new NextRequest(`${BASE}/api/chat`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
  });
}

beforeEach(() => {
  process.env.TURNSTILE_SECRET_KEY = "secret-key";
  process.env.ANTHROPIC_API_KEY = "sk-test";
  process.env.AUTH_SECRET = "test-auth-secret";
  delete process.env.CHAT_MOCK;
  resetChatLimits();
  answerCalls.length = 0;
  answerEvents = [
    { type: "text", text: "答えの" },
    { type: "text", text: "文です。" },
    { type: "sources", sources: ["文書（見出し）"] },
    { type: "done", reason: "ok" },
  ];
  turnstileOk = true;
  fetchMock = vi.fn(async (url: string) => {
    if (url === SITEVERIFY) {
      return new Response(JSON.stringify({ success: turnstileOk }));
    }
    throw new Error(`想定していない送信先: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  logs = [];
  vi.spyOn(console, "log").mockImplementation((...args) => {
    logs.push(args.join(" "));
  });
  vi.spyOn(console, "error").mockImplementation((...args) => {
    logs.push(args.join(" "));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/chat", () => {
  it("質問を受け付けて、答えと根拠を、1行に1つの JSON で流す", async () => {
    const res = await POST(chatReq({ question: QUESTION, token: "t" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const lines = (await res.text()).trim().split("\n");
    expect(lines.map((line) => JSON.parse(line))).toEqual(answerEvents);
    expect(answerCalls).toEqual([{ question: QUESTION, history: [] }]);
  });

  it("ログに、質問の文と答えの文を出さない", async () => {
    const res = await POST(chatReq({ question: QUESTION, token: "t" }));
    await res.text();
    expect(logs).toEqual([
      "chat: answered model=claude-test search=hybrid hits=6 in=100 out=20 cacheRead=5000 cacheWrite=0 stop=end_turn",
    ]);
    expect(logs.join("\n")).not.toContain(QUESTION);
    expect(logs.join("\n")).not.toContain("答えの");
  });

  it("形の違う入力、長すぎる質問、多すぎる往復を断る（どの API も呼ばない）", async () => {
    const cases: [unknown, string][] = [
      ["{こわれた JSON", "invalid"],
      [{ question: "" }, "empty"],
      [{ question: "あ".repeat(301), token: "t" }, "too_long"],
      [
        {
          question: "a",
          token: "t",
          history: Array.from({ length: 5 }, () => ({
            question: "q",
            answer: "a",
          })),
        },
        "too_many_turns",
      ],
    ];
    for (const [body, error] of cases) {
      const res = await POST(chatReq(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ ok: false, error });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(answerCalls).toEqual([]);
  });

  it("大きすぎる本文は、読まずに断る", async () => {
    const res = await POST(chatReq({ question: "あ".repeat(40_000) }));
    expect(res.status).toBe(413);
    expect(answerCalls).toEqual([]);
  });

  it("Turnstile の確認に通らない送信は、Claude を呼ばない", async () => {
    turnstileOk = false;
    const res = await POST(chatReq({ question: QUESTION, token: "bad" }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ ok: false, error: "turnstile_failed" });
    expect(answerCalls).toEqual([]);
  });

  it("同じ送信元からの回数が上限を超えたら、429 を返す", async () => {
    for (let i = 0; i < CHAT_RATE_MAX; i++) {
      const res = await POST(chatReq({ question: QUESTION, token: "t" }));
      expect(res.status).toBe(200);
      await res.text();
    }
    const res = await POST(chatReq({ question: QUESTION, token: "t" }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ ok: false, error: "rate_limited" });
    // 別の送信元は、受け付ける
    const other = await POST(
      chatReq({ question: QUESTION, token: "t" }, "203.0.113.99"),
    );
    expect(other.status).toBe(200);
    expect(answerCalls.length).toBe(CHAT_RATE_MAX + 1);
  });

  it("API が使えないときは、決めた合図を流す", async () => {
    answerEvents = [{ type: "error", code: "unavailable" }];
    const res = await POST(chatReq({ question: QUESTION, token: "t" }));
    expect(res.status).toBe(200);
    expect(JSON.parse((await res.text()).trim())).toEqual({
      type: "error",
      code: "unavailable",
    });
  });

  describe("通行証（人かどうかの確認は、最初の質問で1回だけ）", () => {
    /** Turnstile の確認（Cloudflare への送信）が走った回数 */
    const turnstileCalls = () =>
      fetchMock.mock.calls.filter(([url]) => url === SITEVERIFY).length;

    it("確認に通ったら、通行証を出す。続きの質問は、通行証だけで通る", async () => {
      const first = await POST(chatReq({ question: QUESTION, token: "t" }));
      expect(first.status).toBe(200);
      await first.text();
      const pass = first.headers.get(CHAT_PASS_HEADER);
      const expires = Number(first.headers.get(CHAT_PASS_EXPIRES_HEADER));
      expect(pass).toBeTruthy();
      expect(expires).toBeGreaterThan(Date.now());
      expect(turnstileCalls()).toBe(1);

      // トークンは付けない。Turnstile は、もう確かめない
      const second = await POST(chatReq({ question: QUESTION, pass }));
      expect(second.status).toBe(200);
      await second.text();
      expect(turnstileCalls()).toBe(1);
      // 通行証で通ったときは、新しい通行証を出さない（期限は延びない）
      expect(second.headers.get(CHAT_PASS_HEADER)).toBeNull();
      expect(answerCalls).toHaveLength(2);
    });

    it("ほかの送信元の通行証は通らない。トークンが無ければ断る", async () => {
      const pass = (await issueChatPass("203.0.113.99"))?.value;
      const res = await POST(chatReq({ question: QUESTION, pass }));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        ok: false,
        error: "turnstile_failed",
      });
      expect(answerCalls).toEqual([]);
    });

    it("期限の切れた通行証は通らない。トークンがあれば、確かめ直して、新しい通行証を出す", async () => {
      const old = await issueChatPass(
        "203.0.113.10",
        Date.now() - 2 * 60 * 60 * 1000,
      );
      const rejected = await POST(
        chatReq({ question: QUESTION, pass: old?.value }),
      );
      expect(rejected.status).toBe(403);

      const res = await POST(
        chatReq({ question: QUESTION, pass: old?.value, token: "t" }),
      );
      expect(res.status).toBe(200);
      await res.text();
      const fresh = res.headers.get(CHAT_PASS_HEADER);
      expect(fresh).toBeTruthy();
      expect(fresh).not.toBe(old?.value);
      expect(turnstileCalls()).toBe(1);
    });

    it("通行証があっても、回数の制限は掛かる", async () => {
      const pass = (await issueChatPass("203.0.113.10"))?.value;
      for (let i = 0; i < CHAT_RATE_MAX; i++) {
        const res = await POST(chatReq({ question: QUESTION, pass }));
        expect(res.status).toBe(200);
        await res.text();
      }
      const res = await POST(chatReq({ question: QUESTION, pass }));
      expect(res.status).toBe(429);
      expect(turnstileCalls()).toBe(0);
    });

    it("署名鍵が無いときは、通行証を出さない（質問のたびに、確認が要る）", async () => {
      delete process.env.AUTH_SECRET;
      const res = await POST(chatReq({ question: QUESTION, token: "t" }));
      expect(res.status).toBe(200);
      await res.text();
      expect(res.headers.get(CHAT_PASS_HEADER)).toBeNull();
    });
  });

  it("環境変数がそろっていなければ、受け付けない", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const res = await POST(chatReq({ question: QUESTION, token: "t" }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(answerCalls).toEqual([]);
  });
});
