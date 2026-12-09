import { SignJWT, jwtVerify } from "jose";

/**
 * 認証基盤（DB不要・すべて署名付きJWT）
 * - セッション（typ: "session"）… ID/パスワードログインで発行し、Cookieに保存
 * 署名鍵は AUTH_SECRET（ローカル: .env.local ／ Vercel: 環境変数）
 * typ "link" は廃止済みの旧アクセスリンクのトークン種別。発行はしないが、
 * 旧トークンがセッションとして通らないことをテストで担保するため型に残している。
 */

export const SESSION_COOKIE = "ss_session";

/** パスワードログイン時のセッション有効期間（秒） */
export const PASSWORD_SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30日

export type AuthPayload = {
  /** ログインしたアカウントのID */
  sub: string;
  /** 有効期限（epoch秒） */
  exp: number;
};

function secret(): Uint8Array {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return new TextEncoder().encode(s);
}

export async function createSessionJwt(
  userId: string,
  expEpochSec: number,
): Promise<string> {
  return new SignJWT({ typ: "session" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(expEpochSec)
    .sign(secret());
}

export async function verifyJwt(
  token: string,
  typ: "link" | "session",
): Promise<AuthPayload | null> {
  try {
    // 受け付ける署名方式を、発行時と同じ HS256 だけに限る
    const { payload } = await jwtVerify(token, secret(), {
      algorithms: ["HS256"],
    });
    if (
      payload.typ !== typ ||
      typeof payload.sub !== "string" ||
      typeof payload.exp !== "number"
    ) {
      return null;
    }
    return { sub: payload.sub, exp: payload.exp };
  } catch {
    return null; // 署名不正・期限切れ
  }
}

// タイミング攻撃対策の定数時間比較
export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.byteLength !== bb.byteLength) {
    // 長さが違っても比較時間を揃えるためのダミー処理（結果は使わない）
    let dummy = 0;
    for (let i = 0; i < ab.byteLength; i++) dummy |= ab[i] ^ 0;
    void dummy;
    return false;
  }
  let diff = 0;
  for (let i = 0; i < ab.byteLength; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}
