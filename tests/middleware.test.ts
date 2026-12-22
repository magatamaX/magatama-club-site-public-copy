import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { SESSION_COOKIE, createSessionJwt } from "@/lib/auth";
import { getUser } from "@/lib/users";

vi.mock("@/lib/users", () => ({
  getUser: vi.fn(),
}));

const SECRET = "test-secret-for-middleware-tests";
const BASE = "https://example.com";

const VALID_USER = {
  hash: "ab",
  salt: "cd",
  expiresAt: null,
};

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function req(path: string, cookie?: string): NextRequest {
  return new NextRequest(`${BASE}${path}`, {
    headers: cookie ? { cookie } : {},
  });
}

async function sessionCookie(
  exp = nowSec() + 3600,
  sub = "test-user",
): Promise<string> {
  const jwt = await createSessionJwt(sub, exp);
  return `${SESSION_COOKIE}=${jwt}`;
}

beforeEach(() => {
  process.env.AUTH_SECRET = SECRET;
  process.env.EDGE_CONFIG = "https://edge-config.vercel.com/ecfg_test?token=t";
  vi.mocked(getUser).mockReset();
  vi.mocked(getUser).mockResolvedValue(VALID_USER);
});

describe("環境変数ガード", () => {
  it("AUTH_SECRET未設定なら500", async () => {
    delete process.env.AUTH_SECRET;
    const res = await middleware(req("/"));
    expect(res!.status).toBe(500);
  });

  it("EDGE_CONFIG未設定なら500", async () => {
    delete process.env.EDGE_CONFIG;
    const res = await middleware(req("/"));
    expect(res!.status).toBe(500);
  });
});

describe("公開パス", () => {
  it.each([
    "/",
    "/robots.txt",
    "/sitemap.xml",
    "/login",
    "/api/login",
    "/api/logout",
    "/contact",
    "/api/contact",
    "/api/chat",
  ])("%s は未認証でも通す", async (path) => {
    const res = await middleware(req(path));
    expect(res!.status).toBe(200);
  });

  it.each(["/", "/robots.txt", "/sitemap.xml"])(
    "%s にはnoindexを付けない（検索エンジンに載せる）",
    async (path) => {
      const res = await middleware(req(path));
      expect(res!.headers.get("x-robots-tag")).toBeNull();
    },
  );

  it("/login にはnoindexを付与する", async () => {
    const res = await middleware(req("/login"));
    expect(res!.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it.each(["/contact", "/api/contact", "/api/chat"])(
    "%s にはnoindexを付与する（お問い合わせフォームと AI チャットの受け口は検索に載せない）",
    async (path) => {
      const res = await middleware(req(path));
      expect(res!.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    },
  );

  it("/_next/ のアセットと /icon.svg は通す", async () => {
    expect((await middleware(req("/_next/static/css/app.css")))!.status).toBe(
      200,
    );
    expect((await middleware(req("/icon.svg")))!.status).toBe(200);
  });
});

describe("保護パス", () => {
  it("未認証なら /login へリダイレクト（fromに元パスを保持）", async () => {
    const res = await middleware(req("/skill-sheet"));
    expect(res!.status).toBe(307);
    const url = new URL(res!.headers.get("location")!);
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("from")).toBe("/skill-sheet");
  });

  it("自己紹介スライド（/intro）も、未認証なら /login へ", async () => {
    const res = await middleware(req("/intro"));
    expect(res!.status).toBe(307);
    const url = new URL(res!.headers.get("location")!);
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("from")).toBe("/intro");
  });

  it("?token= は特別扱いしない（旧アクセスリンクは廃止）", async () => {
    const res = await middleware(req("/skill-sheet?token=whatever"));
    expect(res!.status).toBe(307);
    expect(new URL(res!.headers.get("location")!).pathname).toBe("/login");
  });

  it("有効なセッション＋アカウント存在なら通す＋noindex", async () => {
    const res = await middleware(req("/skill-sheet", await sessionCookie()));
    expect(res!.status).toBe(200);
    expect(res!.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(vi.mocked(getUser)).toHaveBeenCalledWith("test-user");
  });

  it("セッションが有効でもアカウントが削除/期限切れなら失効（即時失効）", async () => {
    vi.mocked(getUser).mockResolvedValue(null);
    const res = await middleware(req("/skill-sheet", await sessionCookie()));
    expect(res!.status).toBe(307);
    const url = new URL(res!.headers.get("location")!);
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("reason")).toBe("expired");
  });

  it("期限切れセッションは /login?reason=expired へ（from付き）", async () => {
    const res = await middleware(
      req("/skill-sheet", await sessionCookie(nowSec() - 60)),
    );
    expect(res!.status).toBe(307);
    const url = new URL(res!.headers.get("location")!);
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("reason")).toBe("expired");
    expect(url.searchParams.get("from")).toBe("/skill-sheet");
  });
});
