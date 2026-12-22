import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionJwt, verifyJwt } from "@/lib/auth";
import {
  CHAT_PASS_TTL_SECONDS,
  issueChatPass,
  verifyChatPass,
} from "@/lib/chat/pass";
import { CHAT_PASS_MAX_CHARS, parseChatInput } from "@/lib/chat/validate";

/**
 * 質問の通行証（lib/chat/pass.ts）。
 * 人かどうかの確認に通ったあと、続きの質問を、確認なしで通すためのもの。
 */

const NOW = 1_800_000_000_000;
const IP = "203.0.113.10";

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "test-auth-secret");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("通行証", () => {
  it("出した通行証は、同じ送信元から、期限の中でだけ通る", async () => {
    const pass = await issueChatPass(IP, NOW);
    expect(pass).not.toBeNull();
    if (!pass) return;
    expect(pass.expiresAt).toBe(NOW + CHAT_PASS_TTL_SECONDS * 1000);
    expect(await verifyChatPass(pass.value, IP, NOW)).toBe(true);
    expect(await verifyChatPass(pass.value, IP, pass.expiresAt - 1000)).toBe(
      true,
    );
    // 期限を過ぎたら通らない。使っても、期限は延びない
    expect(await verifyChatPass(pass.value, IP, pass.expiresAt + 1000)).toBe(
      false,
    );
    // ほかの送信元へ持ち出しても通らない
    expect(await verifyChatPass(pass.value, "203.0.113.99", NOW)).toBe(false);
  });

  it("書き換えたもの、でたらめなもの、空のものは通らない", async () => {
    const pass = await issueChatPass(IP, NOW);
    if (!pass) throw new Error("通行証が出なかった");
    const [head, body, sign] = pass.value.split(".");
    const forged = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(body, "base64url").toString()),
        exp: Math.floor(NOW / 1000) + 365 * 24 * 60 * 60,
      }),
    ).toString("base64url");
    expect(await verifyChatPass(`${head}.${forged}.${sign}`, IP, NOW)).toBe(
      false,
    );
    expect(await verifyChatPass("でたらめ", IP, NOW)).toBe(false);
    expect(await verifyChatPass("", IP, NOW)).toBe(false);
  });

  it("別の鍵で作ったものは通らない", async () => {
    const pass = await issueChatPass(IP, NOW);
    if (!pass) throw new Error("通行証が出なかった");
    vi.stubEnv("AUTH_SECRET", "another-secret");
    expect(await verifyChatPass(pass.value, IP, NOW)).toBe(false);
  });

  it("ログインのセッションとは、互いに取り違えない", async () => {
    const now = Date.now();
    const pass = await issueChatPass(IP, now);
    if (!pass) throw new Error("通行証が出なかった");
    // 通行証は、セッションとして通らない
    expect(await verifyJwt(pass.value, "session")).toBeNull();
    // セッションは、通行証として通らない
    const session = await createSessionJwt(
      "someone",
      Math.floor(now / 1000) + 3600,
    );
    expect(await verifyChatPass(session, IP, now)).toBe(false);
  });

  it("通行証に、IP そのものは書かない", async () => {
    const pass = await issueChatPass(IP, NOW);
    if (!pass) throw new Error("通行証が出なかった");
    const payload = Buffer.from(
      pass.value.split(".")[1],
      "base64url",
    ).toString();
    expect(payload).not.toContain(IP);
    expect(JSON.parse(payload)).toMatchObject({ typ: "chat-pass" });
  });

  it("署名鍵が無ければ、通行証を出さない。確かめもしない", async () => {
    const pass = await issueChatPass(IP, NOW);
    vi.stubEnv("AUTH_SECRET", "");
    expect(await issueChatPass(IP, NOW)).toBeNull();
    expect(await verifyChatPass(pass?.value ?? "", IP, NOW)).toBe(false);
  });
});

describe("入力の検証（通行証の欄）", () => {
  it("文字列の通行証を受け取る。無ければ空。長すぎるものは、無いものとして扱う", () => {
    const read = (pass: unknown) => {
      const parsed = parseChatInput({ question: "質問", pass });
      return parsed.ok ? parsed.value.pass : null;
    };
    expect(read("abc.def.ghi")).toBe("abc.def.ghi");
    expect(read(undefined)).toBe("");
    expect(read(123)).toBe("");
    expect(read("p".repeat(CHAT_PASS_MAX_CHARS))).toHaveLength(
      CHAT_PASS_MAX_CHARS,
    );
    expect(read("p".repeat(CHAT_PASS_MAX_CHARS + 1))).toBe("");
  });
});
