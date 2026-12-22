/**
 * 質問の「通行証」（AI チャット、Issue #59）。サーバーの側だけで使う。
 *
 * 人かどうかの確認（Turnstile）は、最初の質問で1回だけ行う。通ったら、短いあいだだけ使える通行証を出し、
 * 続きの質問は、通行証で通す。質問のたびに確認を走らせると、訪問者にチェックを求める回数が増えるため。
 *
 * 通行証は、署名を付けたトークン（JWT、HS256）。サーバーの側に記録は持たない。
 *   - 確認に通った送信元（IP）でだけ使える。ほかの送信元へ持ち出しても通らない
 *   - 期限は、確認に通った時から数える。使っても延びない
 *   - 回数の制限と費用の上限は、通行証があっても、そのまま掛かる
 *
 * 署名鍵は AUTH_SECRET（ログインのセッションと同じ鍵）。種類（typ）を別にして、取り違えないようにする。
 * 鍵が無いときは、通行証を出さない（そのとき、画面は質問のたびに確認を行う）。
 */
import { createHash } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type { ChatPass } from "./validate";

/** 通行証の期限（秒）。確認に通った時から */
export const CHAT_PASS_TTL_SECONDS = 30 * 60;

const PASS_TYP = "chat-pass";

function secret(): Uint8Array | null {
  const value = process.env.AUTH_SECRET;
  return value ? new TextEncoder().encode(value) : null;
}

/** 送信元を、通行証に書く形にする（IP そのものは書かない） */
function senderMark(ip: string): string {
  return createHash("sha256")
    .update(`${PASS_TYP}:${ip}`)
    .digest("hex")
    .slice(0, 32);
}

/** 通行証を出す。署名鍵が無ければ null */
export async function issueChatPass(
  ip: string,
  now: number = Date.now(),
): Promise<ChatPass | null> {
  const key = secret();
  if (!key) return null;
  const issuedAt = Math.floor(now / 1000);
  const expiresAt = issuedAt + CHAT_PASS_TTL_SECONDS;
  const value = await new SignJWT({ typ: PASS_TYP, from: senderMark(ip) })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(issuedAt)
    .setExpirationTime(expiresAt)
    .sign(key);
  return { value, expiresAt: expiresAt * 1000 };
}

/** 通行証が、この送信元のもので、期限の中なら true。それ以外（改ざん、期限切れ、別の種類）は false */
export async function verifyChatPass(
  value: string,
  ip: string,
  now: number = Date.now(),
): Promise<boolean> {
  const key = secret();
  if (!key || value === "") return false;
  try {
    // 受け付ける署名方式を、発行時と同じ HS256 だけに限る
    const { payload } = await jwtVerify(value, key, {
      algorithms: ["HS256"],
      currentDate: new Date(now),
    });
    return (
      payload.typ === PASS_TYP &&
      typeof payload.exp === "number" &&
      payload.from === senderMark(ip)
    );
  } catch {
    return false;
  }
}
