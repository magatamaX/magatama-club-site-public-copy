import { NextRequest, NextResponse } from "next/server";
import { scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import {
  SESSION_COOKIE,
  PASSWORD_SESSION_MAX_AGE,
  createSessionJwt,
} from "@/lib/auth";
import { safePath } from "@/lib/safe-path";
import { getUser } from "@/lib/users";

const scrypt = promisify(scryptCb) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

export async function POST(req: NextRequest) {
  const form = await req.formData();
  const username = String(form.get("username") ?? "").trim();
  const password = String(form.get("password") ?? "");
  const from = safePath(String(form.get("from") ?? ""));

  const fail = () => {
    const url = new URL("/login?reason=wrong", req.url);
    if (from !== "/") url.searchParams.set("from", from);
    return NextResponse.redirect(url, 303);
  };

  const user = await getUser(username);
  if (!user) {
    // ユーザー有無で応答時間が変わらないようダミー計算
    await scrypt(password, Buffer.alloc(16), 64);
    return fail();
  }

  const derived = await scrypt(password, Buffer.from(user.salt, "hex"), 64);
  const expected = Buffer.from(user.hash, "hex");
  if (
    expected.length !== derived.length ||
    !timingSafeEqual(derived, expected)
  ) {
    return fail();
  }

  console.log(`login: ${username}`);

  // セッション期限 = min(30日, アカウントの有効期限)
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.min(
    now + PASSWORD_SESSION_MAX_AGE,
    user.expiresAt ?? Number.POSITIVE_INFINITY,
  );
  const res = NextResponse.redirect(new URL(from, req.url), 303);
  res.cookies.set(SESSION_COOKIE, await createSessionJwt(username, exp), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: exp - now,
  });
  return res;
}
