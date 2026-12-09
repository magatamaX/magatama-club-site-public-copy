import { describe, it, expect, beforeEach, vi } from "vitest";
import { scryptSync, randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/login/route";
import { GET as logout } from "@/app/api/logout/route";
import { SESSION_COOKIE, verifyJwt } from "@/lib/auth";
import { getUser, type UserRecord } from "@/lib/users";

vi.mock("@/lib/users", () => ({
  getUser: vi.fn(),
}));

const BASE = "https://example.com";
const PASSWORD = "correct-password";

function makeUser(overrides: Partial<UserRecord> = {}): UserRecord {
  const salt = randomBytes(16);
  return {
    hash: scryptSync(PASSWORD, salt, 64).toString("hex"),
    salt: salt.toString("hex"),
    expiresAt: null,
    ...overrides,
  };
}

function loginReq(
  username: string,
  password: string,
  from?: string,
): NextRequest {
  return new NextRequest(`${BASE}/api/login`, {
    method: "POST",
    body: new URLSearchParams({
      username,
      password,
      ...(from !== undefined && { from }),
    }),
    headers: { "content-type": "application/x-www-form-urlencoded" },
  });
}

beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret-for-api-tests";
  vi.mocked(getUser).mockReset();
});

describe("POST /api/login", () => {
  it("正しいID/パスワードでセッションCookieを発行し / へ303", async () => {
    vi.mocked(getUser).mockResolvedValue(makeUser());
    const res = await POST(loginReq("tanaka", PASSWORD));
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/");
    const cookie = res.cookies.get(SESSION_COOKIE);
    expect(cookie).toBeDefined();
    const payload = await verifyJwt(cookie!.value, "session");
    expect(payload!.sub).toBe("tanaka");
  });

  it("誤ったパスワードは /login?reason=wrong へ・Cookieなし", async () => {
    vi.mocked(getUser).mockResolvedValue(makeUser());
    const res = await POST(loginReq("tanaka", "wrong-password"));
    expect(res.status).toBe(303);
    const url = new URL(res.headers.get("location")!);
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("reason")).toBe("wrong");
    expect(res.cookies.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("存在しない（or 期限切れ）IDは拒否する", async () => {
    vi.mocked(getUser).mockResolvedValue(null);
    const res = await POST(loginReq("unknown", PASSWORD));
    expect(
      new URL(res.headers.get("location")!).searchParams.get("reason"),
    ).toBe("wrong");
    expect(res.cookies.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("期限付きアカウントはセッション期限がアカウント期限を超えない", async () => {
    const expiresAt = Math.floor(Date.now() / 1000) + 3600; // 1時間後
    vi.mocked(getUser).mockResolvedValue(makeUser({ expiresAt }));
    const res = await POST(loginReq("tanaka", PASSWORD));
    const payload = await verifyJwt(
      res.cookies.get(SESSION_COOKIE)!.value,
      "session",
    );
    expect(payload!.exp).toBe(expiresAt);
  });

  it("永続アカウントはセッション期限が30日", async () => {
    vi.mocked(getUser).mockResolvedValue(makeUser());
    const before = Math.floor(Date.now() / 1000);
    const res = await POST(loginReq("tanaka", PASSWORD));
    const payload = await verifyJwt(
      res.cookies.get(SESSION_COOKIE)!.value,
      "session",
    );
    expect(payload!.exp).toBeGreaterThanOrEqual(before + 30 * 24 * 3600 - 5);
  });

  it("fromがあればログイン成功後に元のページへ戻す", async () => {
    vi.mocked(getUser).mockResolvedValue(makeUser());
    const res = await POST(loginReq("tanaka", PASSWORD, "/skill-sheet"));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/skill-sheet");
  });

  it.each([
    "//evil.com",
    "https://evil.com",
    "evil",
    "/\\evil.com",
    "/\t/evil.com",
    "/\n/evil.com",
  ])(
    "不正なfrom（%s）は / へフォールバック（オープンリダイレクト対策）",
    async (from) => {
      vi.mocked(getUser).mockResolvedValue(makeUser());
      const res = await POST(loginReq("tanaka", PASSWORD, from));
      const location = new URL(res.headers.get("location")!);
      expect(location.origin).toBe(BASE);
      expect(location.pathname).toBe("/");
    },
  );

  it("誤ったパスワードでもfromを保持する（再入力後に戻れる）", async () => {
    vi.mocked(getUser).mockResolvedValue(makeUser());
    const res = await POST(
      loginReq("tanaka", "wrong-password", "/skill-sheet"),
    );
    const url = new URL(res.headers.get("location")!);
    expect(url.searchParams.get("reason")).toBe("wrong");
    expect(url.searchParams.get("from")).toBe("/skill-sheet");
  });
});

describe("GET /api/logout", () => {
  it("Cookieを削除して /（公開トップ）へ303", async () => {
    const res = await logout(new NextRequest(`${BASE}/api/logout`));
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/");
    const cookie = res.cookies.get(SESSION_COOKIE);
    expect(cookie?.value ?? "").toBe("");
  });
});
