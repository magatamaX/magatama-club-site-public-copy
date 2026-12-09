import type { Metadata } from "next";
import Link from "next/link";
import { ContactForm } from "@/components/contact-form";
import { Container } from "@/components/container";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { FALLBACK_EMAIL, getContactConfig } from "@/lib/contact-config";

// レイアウトの canonical は "/" 固定なので、このページ用に上書きする
export const metadata: Metadata = {
  title: "お問い合わせ ｜ magatama.club",
  description:
    "magatama.club（日崎智博）へのお問い合わせフォーム。お仕事のご依頼・ご相談、案件のご紹介を受け付けています。",
  alternates: { canonical: "/contact" },
};

// 環境変数がそろっているかを、ビルド時ではなく表示のたびに見る
export const dynamic = "force-dynamic";

export default function Contact() {
  const config = getContactConfig();

  return (
    <>
      <SiteHeader>
        <Link href="/" className="text-sub transition-colors hover:text-accent">
          トップへ戻る
        </Link>
      </SiteHeader>

      <main className="py-12 md:py-20">
        <Container>
          <div className="mx-auto max-w-[680px]">
            <div className="mb-8 md:mb-10">
              <span className="mb-1.5 block text-xs font-bold tracking-[0.16em] text-accent">
                CONTACT
              </span>
              <h1 className="text-[24px] font-extrabold md:text-[30px]">
                お問い合わせ
              </h1>
              <p className="mt-3 text-sm text-sub md:text-[15px]">
                お仕事のご依頼・ご相談、案件のご紹介を受け付けています。
                <br />
                職務経歴書の閲覧をご希望の方も、こちらからご連絡ください。
              </p>
            </div>

            {config ? (
              <>
                <ContactForm
                  siteKey={config.turnstileSiteKey}
                  fallbackEmail={FALLBACK_EMAIL}
                />
                <p className="mt-8 text-xs leading-relaxed text-sub">
                  ご入力いただいた内容は、お問い合わせへの対応のためにだけ使います。
                  <br />
                  送信元の確認に、Cloudflare Turnstile を使っています。
                </p>
              </>
            ) : (
              <div className="rounded-2xl border border-line bg-tint px-6 py-9 md:px-10">
                <p className="text-sm text-sub">
                  ただいま、フォームを準備しています。お手数ですが、下記までメールでご連絡ください。
                </p>
                <p className="mt-3 text-[15px] font-bold">
                  <a className="text-accent" href={`mailto:${FALLBACK_EMAIL}`}>
                    {FALLBACK_EMAIL}
                  </a>
                </p>
              </div>
            )}
          </div>
        </Container>
      </main>

      <SiteFooter />
    </>
  );
}
