import { describe, it, expect, beforeEach } from "vitest";
import { SignJWT } from "jose";
import { createSessionJwt, verifyJwt, timingSafeEqual } from "@/lib/auth";

const SECRET = "test-secret-for-unit-tests";

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

async function signWith(
  secret: string,
  typ: string,
  sub: string,
  exp: number,
): Promise<string> {
  return new SignJWT({ typ })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(sub)
    .setExpirationTime(exp)
    .sign(new TextEncoder().encode(secret));
}

beforeEach(() => {
  process.env.AUTH_SECRET = SECRET;
});

describe("createSessionJwt / verifyJwt", () => {
  it("セッションJWTの署名→検証が往復できる", async () => {
    const exp = nowSec() + 3600;
    const jwt = await createSessionJwt("株式会社テスト", exp);
    const payload = await verifyJwt(jwt, "session");
    expect(payload).not.toBeNull();
    expect(payload!.sub).toBe("株式会社テスト");
    expect(payload!.exp).toBe(exp);
  });

  it("typが違うと拒否する（linkトークンをsessionとして使えない）", async () => {
    const link = await signWith(SECRET, "link", "宛先", nowSec() + 3600);
    expect(await verifyJwt(link, "session")).toBeNull();
    expect(await verifyJwt(link, "link")).not.toBeNull();
  });

  it("期限切れトークンを拒否する", async () => {
    const expired = await signWith(SECRET, "link", "宛先", nowSec() - 60);
    expect(await verifyJwt(expired, "link")).toBeNull();
  });

  it("別の鍵で署名されたトークンを拒否する", async () => {
    const forged = await signWith(
      "attacker-secret",
      "session",
      "x",
      nowSec() + 3600,
    );
    expect(await verifyJwt(forged, "session")).toBeNull();
  });

  it("改ざんされたトークンを拒否する", async () => {
    const jwt = await createSessionJwt("x", nowSec() + 3600);
    expect(await verifyJwt(jwt + "x", "session")).toBeNull();
    expect(await verifyJwt("not-a-jwt", "session")).toBeNull();
    expect(await verifyJwt("", "session")).toBeNull();
  });

  it("AUTH_SECRET未設定なら署名は例外を投げる", async () => {
    delete process.env.AUTH_SECRET;
    await expect(createSessionJwt("x", nowSec() + 10)).rejects.toThrow();
  });
});

describe("timingSafeEqual", () => {
  it("一致する文字列でtrue", () => {
    expect(timingSafeEqual("password123", "password123")).toBe(true);
    expect(timingSafeEqual("", "")).toBe(true);
    expect(timingSafeEqual("日本語パスワード", "日本語パスワード")).toBe(true);
  });

  it("不一致でfalse（長さ違い含む）", () => {
    expect(timingSafeEqual("password123", "password124")).toBe(false);
    expect(timingSafeEqual("short", "longer-string")).toBe(false);
    expect(timingSafeEqual("a", "")).toBe(false);
  });
});
