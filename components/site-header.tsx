import Link from "next/link";
import { Container } from "@/components/container";
import { Logo } from "@/components/logo";

/**
 * 公開ページ共通のヘッダー（ロゴ＋右側のナビ）。
 * ナビの中身はページごとに違うので、children で受け取る。
 */
export function SiteHeader({ children }: { children: React.ReactNode }) {
  return (
    <header className="sticky top-0 z-10 border-b border-line bg-white/85 backdrop-blur-md">
      <Container className="flex h-[60px] items-center justify-between gap-4">
        <Link
          href="/"
          className="flex items-center gap-2 text-[17px] font-extrabold"
        >
          <Logo className="h-6 w-6 text-accent" />
          <span>
            magatama<span className="text-accent">.club</span>
          </span>
        </Link>
        <nav className="flex items-center gap-4 text-[13px] font-semibold md:gap-6">
          {children}
        </nav>
      </Container>
    </header>
  );
}
