import Link from "next/link";
import { cookies } from "next/headers";
import { SESSION_COOKIE, verifyJwt } from "@/lib/auth";
import { getUser } from "@/lib/users";
import { Container } from "@/components/container";
import { Logo } from "@/components/logo";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";

const BTN_PRIMARY =
  "inline-block rounded-full bg-accent px-7 py-3 text-sm font-bold text-white shadow-sm transition hover:-translate-y-px hover:bg-accent-dark hover:shadow-lg";
const BTN_GHOST =
  "inline-block rounded-full border-[1.5px] border-line bg-white px-7 py-3 text-sm font-bold text-ink transition hover:border-accent hover:text-accent";

function SectionHead({ en, title }: { en: string; title: string }) {
  return (
    <div className="mb-8 md:mb-10">
      <span className="mb-1.5 block text-xs font-bold tracking-[0.16em] text-accent">
        {en}
      </span>
      <h2 className="text-[21px] font-extrabold md:text-[27px]">{title}</h2>
    </div>
  );
}

function Tags({ items }: { items: string[] }) {
  return (
    <div className="mt-3.5 flex flex-wrap gap-1.5">
      {items.map((t) => (
        <span
          key={t}
          className="rounded-md border border-line bg-tint px-2 py-0.5 text-[11px] font-semibold text-sub"
        >
          {t}
        </span>
      ))}
    </div>
  );
}

/** ログイン中の閲覧者（表示名つき）。未ログイン・失効済みならnull */
async function getViewer(): Promise<{ id: string; label: string } | null> {
  const cookie = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = cookie ? await verifyJwt(cookie, "session") : null;
  if (!session) return null;
  const user = await getUser(session.sub); // 失効済みアカウントはログイン扱いにしない
  if (!user) return null;
  return { id: session.sub, label: user.name || session.sub };
}

export default async function Home() {
  const viewer = await getViewer();

  return (
    <>
      <SiteHeader>
        <a
          href="#services"
          className="hidden text-sub transition-colors hover:text-accent sm:inline"
        >
          できること
        </a>
        <a
          href="#works"
          className="hidden text-sub transition-colors hover:text-accent sm:inline"
        >
          実績
        </a>
        <a
          href="#skills"
          className="hidden text-sub transition-colors hover:text-accent sm:inline"
        >
          スキル
        </a>
        <Link
          href="/contact"
          className="hidden text-sub transition-colors hover:text-accent sm:inline"
        >
          お問い合わせ
        </Link>
        {viewer ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-xs text-sub">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              {viewer.label} さん
            </span>
            <Link
              href="/skill-sheet"
              className="rounded-full bg-accent px-4 py-2 text-white transition-colors hover:bg-accent-dark"
            >
              職務経歴書
            </Link>
            <a
              href="/api/logout"
              className="text-sub transition-colors hover:text-accent"
            >
              ログアウト
            </a>
          </>
        ) : (
          <Link
            href="/login"
            className="rounded-full border-[1.5px] border-line px-4 py-2 text-ink transition-colors hover:border-accent hover:text-accent"
          >
            ログイン
          </Link>
        )}
      </SiteHeader>

      <main>
        <section className="hero-bg isolate overflow-hidden pb-12 pt-16 md:pb-20 md:pt-28">
          <Container className="relative">
            {/* 装飾: 薄い勾玉ロゴ（コンテナ右端・静止） */}
            <Logo className="pointer-events-none absolute right-5 top-1/2 -z-10 hidden h-[360px] w-[360px] -translate-y-1/2 text-accent opacity-[0.07] md:block md:right-8 lg:h-[430px] lg:w-[430px]" />
            <p className="mb-3.5 text-xs font-bold tracking-[0.16em] text-accent">
              FULL-STACK ENGINEER × AI-DRIVEN DEVELOPMENT
            </p>
            <h1 className="mb-2 text-[28px] font-extrabold leading-[1.35] md:text-[44px]">
              AI駆動開発を実務で回す、
              <br />
              フルスタックエンジニア。
            </h1>
            <p className="mb-5 text-sm font-bold text-sub md:text-base">
              magatama.club ｜ <b className="text-ink">日崎 智博</b>（Tomohiro
              Hizaki）
            </p>
            <p className="mb-8 max-w-[720px] text-sm text-sub md:text-[15.5px]">
              Web開発歴12年。直近ではB2B
              SaaSの新規開発（0→1）で、メイン開発者として立ち上げ期からリリースまでを担当しました。Claude
              Code等によるAI駆動開発は「使う」だけでなく、
              <strong className="font-bold text-accent">
                チーム向けの規約・カスタムスキル群の設計まで実務で担当
              </strong>
              。フロント（React / Vue /
              Astro）・バックエンド（Node.js）・モバイル（React
              Native）を横断して担当し、APIとDBの設計・実装からテスト基盤・CIの整備まで手がけます。少人数で立ち上げるフェーズでもチームの手薄な領域を埋められます。
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Link className={BTN_PRIMARY} href="/contact">
                お問い合わせフォーム
              </Link>
              <Link className={BTN_GHOST} href="/skill-sheet">
                詳細な職務経歴を見る
              </Link>
            </div>
          </Container>
        </section>

        <section className="bg-tint py-14 md:py-22" id="services">
          <Container>
            <SectionHead en="SERVICES" title="提供できること" />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {[
                {
                  no: "01.",
                  title: "フルスタックSaaS開発",
                  body: "フロント（Next.js / Nuxt）からバックエンド（Hono + Prisma）まで。APIのユースケース層・リポジトリ層の実装、DBスキーマ設計、帳票PDF生成基盤、電子署名・決済等の外部連携、テスト基盤とCIの整備、0→1立ち上げ。",
                },
                {
                  no: "02.",
                  title: "AI駆動開発の導入・伴走",
                  body: "Claude Code等を実案件で運用してきたノウハウ（開発規約・カスタムスキル・テストとCIの整備）をチームに展開。開発プロセスの生産性改善を支援。",
                },
                {
                  no: "03.",
                  title: "業務システムの開発",
                  body: "契約管理、帳票のPDF発行、請求の計算など、業務のルールが複雑な領域の開発。仕様の整理から設計、実装、運用まで。",
                },
              ].map((c) => (
                <div
                  key={c.no}
                  className="rounded-2xl border border-line bg-white p-6 shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg"
                >
                  <h3 className="mb-2.5 text-base font-extrabold">
                    <span className="text-accent">{c.no}</span> {c.title}
                  </h3>
                  <p className="text-[13.5px] text-sub">{c.body}</p>
                </div>
              ))}
            </div>
          </Container>
        </section>

        <section className="py-14 md:py-22" id="works">
          <Container>
            <SectionHead en="SELECTED WORKS" title="代表実績" />
            <div className="grid gap-4">
              <div className="rounded-2xl border border-line bg-white p-6 shadow-sm md:p-7">
                <div className="mb-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-2">
                  <h3 className="text-[15px] font-extrabold md:text-[17px]">
                    B2B製造業向け 見積・発注プラットフォーム — 新規開発 0→1
                  </h3>
                </div>
                <p className="mb-2.5 text-xs text-sub">
                  <b className="text-ink">製造業DX系スタートアップ</b>
                  ｜2026年6月〜10月｜フルスタック（メイン開発者）
                </p>
                <p className="text-[13.5px] text-sub">
                  <span className="font-bold text-accent">
                    Claude
                    Code前提の開発規約・カスタムスキル群をチーム向けに設計
                  </span>
                  し、チームのAI駆動開発環境を構築。単体／統合／E2Eの三層テスト基盤も見本テストとあわせて整備し、メンバーが同じ形で書ける土台をつくった。機能面ではフロントからAPIサーバー（Hono
                  +
                  Prisma）のユースケース層・リポジトリ層、DBスキーマ設計までを横断し、帳票PDFの発行基盤や、図面に注釈を書き込めるPDF・画像ビューアーなどを開発。チームとともにリリースまでを担った。
                </p>
                <Tags
                  items={[
                    "React + Vite",
                    "Hono",
                    "Prisma (PostgreSQL)",
                    "Zod",
                    "fabric.js / pdf.js",
                    "Turborepo",
                    "Vitest",
                    "Playwright",
                    "Claude Code",
                  ]}
                />
              </div>
              <div className="rounded-2xl border border-line bg-white p-6 shadow-sm md:p-7">
                <div className="mb-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-2">
                  <h3 className="text-[15px] font-extrabold md:text-[17px]">
                    AI営業DXプラットフォーム — 新規開発〜運用（21ヶ月）
                  </h3>
                </div>
                <p className="mb-2.5 text-xs text-sub">
                  <b className="text-ink">上場IT企業</b>
                  ｜フロントエンド＋一部バックエンド
                </p>
                <p className="text-[13.5px] text-sub">
                  LLM活用のBtoB営業支援SaaSを、4〜5名のチームで0→1から運用まで。フロントエンドを担当し、
                  <span className="font-bold text-accent">
                    シグナル検索・企業検索・統計ダッシュボード等の画面
                  </span>
                  を実装。
                </p>
                <Tags
                  items={[
                    "Next.js (App Router)",
                    "FastAPI",
                    "Tailwind CSS",
                    "Storybook",
                  ]}
                />
              </div>
              <div className="rounded-2xl border border-line bg-white p-6 shadow-sm md:p-7">
                <div className="mb-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-2">
                  <h3 className="text-[15px] font-extrabold md:text-[17px]">
                    エージェント契約管理システム — 新規開発（4ヶ月）
                  </h3>
                </div>
                <p className="mb-2.5 text-xs text-sub">
                  <b className="text-ink">上場IT企業</b>
                  ｜フロントエンド＋バックエンド
                </p>
                <p className="text-[13.5px] text-sub">
                  契約・帳票・請求を扱う業務システムの新規開発で、主要機能をフロント・バックの両面から担当。
                  <span className="font-bold text-accent">
                    帳票PDFをサーバーサイド生成へ移す基盤を実装
                  </span>
                  。バックエンドはクリーンアーキテクチャ構成で、帳票のユースケース・API・自動送付バッチとそのテストを実装。
                </p>
                <Tags
                  items={[
                    "Next.js",
                    "Hono",
                    "クリーンアーキテクチャ",
                    "帳票PDF生成基盤",
                    "電子署名連携",
                  ]}
                />
              </div>
            </div>
          </Container>
        </section>

        <section className="bg-tint py-14 md:py-22" id="skills">
          <Container>
            <SectionHead
              en="SKILLS & DOMAINS"
              title="技術スタックと業務ドメイン"
            />
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {[
                [
                  [
                    "フロント",
                    "React / Next.js / Vue / Nuxt / Astro / TypeScript / React Native",
                  ],
                  [
                    "バックエンド",
                    "Node.js (Hono) / Prisma / PostgreSQL / MySQL（既存の Python・Go・PHP のバックエンドの改修にも対応）",
                  ],
                  [
                    "AI / LLM",
                    "LLMプロダクトのフロントエンド開発（チャットUI・ストリーミング応答） / Claude Code等のAI駆動開発運用",
                  ],
                  [
                    "インフラ他",
                    "AWS (S3・Amplify) / Firebase / Vercel / Docker / GitHub Actions (CI) / モノレポ (pnpm・turbo)",
                  ],
                ],
                [
                  [
                    "契約・帳票",
                    "契約管理、電子署名連携、履歴書・契約書等のPDF生成基盤",
                  ],
                  [
                    "金融・請求",
                    "プリペイドカードアプリ、請求ワークフロー、給与関連の帳票",
                  ],
                  [
                    "HR・営業",
                    "転職支援サービス、スキマバイト、営業DX（SFA/CRM連携）",
                  ],
                  [
                    "その他",
                    "旅行予約プラットフォーム、コーポレートサイト制作",
                  ],
                ],
              ].map((table, i) => (
                <dl
                  key={i}
                  className="rounded-2xl border border-line bg-white px-6 py-2 shadow-sm"
                >
                  {table.map(([dt, dd]) => (
                    <div
                      key={dt}
                      className="flex gap-4 border-b border-line py-3.5 last:border-b-0"
                    >
                      <dt className="w-24 flex-none pt-0.5 text-[12.5px] font-bold text-sub">
                        {dt}
                      </dt>
                      <dd className="text-[13.5px]">{dd}</dd>
                    </div>
                  ))}
                </dl>
              ))}
            </div>
          </Container>
        </section>

        <section className="py-14 md:py-22">
          <Container>
            <div className="rounded-3xl bg-gradient-to-br from-accent to-accent-dark px-6 py-9 text-center text-white md:px-14 md:py-14">
              <h2 className="mb-2.5 text-[19px] font-extrabold md:text-[25px]">
                詳細な職務経歴書（全23案件）をご用意しています
              </h2>
              <p className="mx-auto mb-6 max-w-[620px] text-[13.5px] opacity-90">
                クライアント名を含む詳細版は認証付きで公開しています。お渡ししたIDとパスワードでログインしてご覧ください。閲覧ページからそのまま印刷・PDF保存も可能です。
              </p>
              <Link
                href="/skill-sheet"
                className="inline-block rounded-full bg-white px-7 py-3 text-sm font-bold text-accent transition hover:-translate-y-px hover:shadow-xl"
              >
                職務経歴書を見る
              </Link>
              <p className="mt-5 text-[12.5px] opacity-90">
                ID・パスワードをご希望の方は、
                <Link
                  href="/contact"
                  className="font-bold underline underline-offset-2"
                >
                  お問い合わせフォーム
                </Link>
                からご連絡ください。
              </p>
            </div>
          </Container>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
