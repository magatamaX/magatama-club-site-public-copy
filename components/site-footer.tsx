import Link from "next/link";
import { Container } from "@/components/container";
import { Logo } from "@/components/logo";

/** 公開ページ共通のフッター */
export function SiteFooter() {
  return (
    <footer className="border-t border-line py-10 md:py-12">
      <Container>
        <div className="flex flex-wrap justify-between gap-x-8 gap-y-5 text-[13px] text-sub">
          <div>
            <span className="inline-flex items-center gap-2 text-sm font-extrabold text-ink">
              <Logo className="h-4.5 w-4.5 text-accent" />
              <span>
                magatama<span className="text-accent">.club</span>
              </span>
            </span>
            <br />
            日崎 智博（Tomohiro Hizaki）
          </div>
          <div className="text-left md:text-right">
            tomohiro.hizaki@magatama.club ｜{" "}
            <a
              className="text-accent"
              href="https://github.com/magatamaX"
              target="_blank"
              rel="noopener noreferrer"
            >
              github.com/magatamaX
            </a>
            <br />
            <Link className="text-accent" href="/contact">
              お問い合わせフォーム
            </Link>
          </div>
        </div>
        <p className="mt-6 text-[11.5px] text-sub/75">© 2026 magatama.club</p>
      </Container>
    </footer>
  );
}
