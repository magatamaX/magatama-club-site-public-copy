import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifyJwt } from "./lib/auth";
import { getUser } from "./lib/users";

/**
 * アクセス制御 middleware
 * 1. 公開パス（トップページ・ログイン関連・お問い合わせフォーム）はそのまま通す
 * 2. それ以外（/skill-sheet等の下層）はセッションCookie必須
 * 3. セッションが有効でも、発行アカウントが削除・期限切れなら即失効
 *    （アカウントはEdge Configで管理: scripts/manage-users.mjs）
 */

const PUBLIC_PATHS = new Set([
  "/",
  "/robots.txt",
  "/sitemap.xml",
  "/login",
  "/api/login",
  "/api/logout",
  // お問い合わせフォーム（誰でも送れる。検索エンジンには載せない）
  "/contact",
  "/api/contact",
  // AI チャットの受け口（誰でも送れる。検索エンジンには載せない）
  "/api/chat",
]);

// 検索エンジンに読ませる公開パス（noindexを付けない）
const INDEXABLE_PATHS = new Set(["/", "/robots.txt", "/sitemap.xml"]);

function redirectToLogin(req: NextRequest, reason?: string): NextResponse {
  const from = req.nextUrl.pathname; // クエリは引き継がない
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  const params = new URLSearchParams();
  if (reason) params.set("reason", reason);
  // ログイン成功後に元のページへ戻せるようにする
  if (from !== "/" && !from.startsWith("/login")) params.set("from", from);
  url.search = params.size > 0 ? `?${params.toString()}` : "";
  return NextResponse.redirect(url);
}

function withNoindex(res: NextResponse): NextResponse {
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

export async function middleware(req: NextRequest) {
  if (!process.env.AUTH_SECRET || !process.env.EDGE_CONFIG) {
    return new NextResponse(
      "AUTH_SECRET / EDGE_CONFIG が未設定です。README の手順で環境変数を設定してください。",
      { status: 500 },
    );
  }

  const { pathname } = req.nextUrl;

  // ログイン画面の表示に必要な静的アセット・faviconは認証不要
  if (
    pathname.startsWith("/_next/") ||
    pathname === "/favicon.ico" ||
    pathname === "/icon.svg"
  ) {
    return NextResponse.next();
  }

  if (PUBLIC_PATHS.has(pathname)) {
    // 公開トップとSEO用ファイルだけは検索エンジンに載せる
    if (INDEXABLE_PATHS.has(pathname)) {
      return NextResponse.next();
    }
    return withNoindex(NextResponse.next());
  }

  // セッション検証 ＋ アカウント存在・期限チェック（削除＝即時失効）
  const cookie = req.cookies.get(SESSION_COOKIE)?.value;
  const session = cookie ? await verifyJwt(cookie, "session") : null;
  const user = session ? await getUser(session.sub) : null;
  if (!session || !user) {
    // Cookieがあったのに無効＝期限切れ・失効の可能性が高い
    return redirectToLogin(req, cookie ? "expired" : undefined);
  }

  return withNoindex(NextResponse.next());
}

// 全パスを対象（静的アセットの除外は関数内で判定）
export const config = {
  matcher: ["/(.*)"],
};
