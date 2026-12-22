import { NextRequest, NextResponse } from "next/server";
import { answerQuestion, type ChatEvent } from "@/lib/chat/answer";
import { getChatConfig } from "@/lib/chat/config";
import { allowChatRequest, allowChatToday } from "@/lib/chat/limits";
import { issueChatPass, verifyChatPass } from "@/lib/chat/pass";
import { todayInJapan } from "@/lib/chat/prompt";
import {
  CHAT_PASS_EXPIRES_HEADER,
  CHAT_PASS_HEADER,
  parseChatInput,
  type ChatPass,
} from "@/lib/chat/validate";
import { verifyTurnstile } from "@/lib/turnstile";

/**
 * AI チャットの受け口（Issue #59）
 * 1. 入力を検証する
 * 2. 機械的な送信を落とす（回数制限、Turnstile）。通らない送信は、どの API も呼ばない。
 *    Turnstile の確認は、最初の質問で1回。通ったら通行証を出し、続きの質問は通行証で通す（lib/chat/pass.ts）
 * 3. 質問に近い文書を検索し、Claude の API に渡して、答えを流す
 *
 * 断るときは { ok: false, error } を JSON で返す。
 * 受け付けたら、1行に1つの JSON（lib/chat/answer.ts の ChatEvent）を、出てきた順に流す。
 *
 * ログには、質問の文も答えの文も出さない（件数、トークンの数、検索の方法、終わり方だけ）。
 */

// 質問は300字、これまでのやり取りを入れても数千字。これを超える本文は読まずに断る
const MAX_BODY_BYTES = 32 * 1024;

function fail(error: string, status: number) {
  return NextResponse.json({ ok: false, error }, { status });
}

function clientIp(req: NextRequest): string {
  // Vercel は x-forwarded-for の先頭に接続元を入れる
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

export async function POST(req: NextRequest) {
  const config = getChatConfig();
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
  const parsed = parseChatInput(raw);
  if (!parsed.ok) return fail(parsed.error, 400);
  const { question, history, token, pass } = parsed.value;

  const ip = clientIp(req);
  if (!allowChatRequest(ip)) return fail("rate_limited", 429);
  // 通行証が通れば、Turnstile は確かめない。通らなければ（無い、期限切れ、別の送信元）、Turnstile で確かめ直す
  let issued: ChatPass | null = null;
  if (!(await verifyChatPass(pass, ip))) {
    if (!(await verifyTurnstile(config.turnstileSecretKey, token, ip))) {
      return fail("turnstile_failed", 403);
    }
    issued = await issueChatPass(ip);
  }
  if (!allowChatToday(todayInJapan())) return fail("daily_limit", 429);

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ChatEvent) =>
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      try {
        const events = answerQuestion({ question, history }, config, {
          signal: req.signal,
        });
        let next = await events.next();
        while (!next.done) {
          send(next.value);
          next = await events.next();
        }
        const log = next.value;
        console.log(
          `chat: answered model=${log.model} search=${log.search} hits=${log.hits} in=${log.inputTokens} out=${log.outputTokens} cacheRead=${log.cacheReadTokens} cacheWrite=${log.cacheWriteTokens} stop=${log.stop}`,
        );
      } catch {
        // 途中で切れた（訪問者が閉じた、想定していない例外）。文面は出さない
        console.error("chat: failed stop=exception");
        try {
          send({ type: "error", code: "unavailable" });
        } catch {
          // すでに閉じている
        }
      } finally {
        try {
          controller.close();
        } catch {
          // すでに閉じている
        }
      }
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
      ...(issued
        ? {
            [CHAT_PASS_HEADER]: issued.value,
            [CHAT_PASS_EXPIRES_HEADER]: String(issued.expiresAt),
          }
        : {}),
    },
  });
}
