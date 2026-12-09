import Link from "next/link";
import { Logo } from "@/components/logo";
import { safePath } from "@/lib/safe-path";

const MESSAGES: Record<string, string> = {
  expired:
    "セッションまたはアカウントの有効期限が切れています。お手数ですが、再ログインいただくか、発行元までご連絡ください。",
  wrong: "IDまたはパスワードが違います。",
};

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string; from?: string }>;
}) {
  const { reason, from } = await searchParams;
  // reason は URL から来る値。__proto__ などを引かないよう、自前のキーだけを見る
  const message =
    reason && Object.hasOwn(MESSAGES, reason) ? MESSAGES[reason] : undefined;

  return (
    <main className="w-full max-w-[400px] rounded-2xl border border-line bg-white p-8 shadow-lg shadow-ink/5">
      <div className="mb-1.5 flex items-center gap-2 text-[11px] font-bold tracking-[0.14em] text-accent">
        <Logo className="h-5 w-5" />
        SKILL SHEET ｜ TOMOHIRO HIZAKI
      </div>
      <h1 className="mb-1 text-xl font-extrabold">日崎智博 — 職務経歴書</h1>
      <p className="mb-5 text-xs text-sub">
        このサイトは閲覧用に保護されています。発行されたID・パスワードでログインしてください
      </p>
      {message && (
        <p className="mb-4 rounded-lg bg-red-50 px-3 py-2.5 text-xs text-red-700">
          {message}
        </p>
      )}
      <form method="post" action="/api/login">
        <input type="hidden" name="from" value={safePath(from)} />
        <label
          htmlFor="username"
          className="mb-1.5 block text-xs font-bold text-sub"
        >
          ID
        </label>
        <input
          id="username"
          name="username"
          type="text"
          autoComplete="username"
          autoFocus
          required
          className="w-full rounded-lg border border-line px-3 py-2.5 text-[15px] outline-none focus:border-accent"
        />
        <label
          htmlFor="password"
          className="mt-4 mb-1.5 block text-xs font-bold text-sub"
        >
          パスワード
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="w-full rounded-lg border border-line px-3 py-2.5 text-[15px] outline-none focus:border-accent"
        />
        <button
          type="submit"
          className="mt-5 w-full rounded-lg bg-accent py-2.5 text-sm font-bold text-white transition hover:opacity-90"
        >
          ログイン
        </button>
      </form>
      <p className="mt-5 text-center text-[11px] text-sub">
        ID・パスワードの発行をご希望の方は、
        <Link
          href="/contact"
          className="text-accent underline underline-offset-2"
        >
          お問い合わせフォーム
        </Link>
        からご連絡ください。
      </p>
    </main>
  );
}
