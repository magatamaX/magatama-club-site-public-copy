import type { Metadata } from "next";
import Link from "next/link";
import { PrintButton } from "@/components/print-button";
import { Zoomable } from "@/components/zoomable";
import { BIRTH, BIRTH_LABEL, MASK } from "./mask";

// 「〜現在」表記を閲覧時点の日付にするため動的レンダリング
export const dynamic = "force-dynamic";

/** 経歴内容の最終更新日（案件を追記・修正したらここを更新する） */
const CONTENT_UPDATED = "2026年12月9日";

/** 閲覧時点の日付（JST） */
function todayJP(): string {
  return new Date().toLocaleDateString("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/** 閲覧時点の年月（JST・「2026年8月」形式） */
function thisMonthJP(): string {
  const { year, month } = jstToday();
  return `${year}年${month}月`;
}

/** 閲覧時点の年・月・日（JST） */
function jstToday(): { year: number; month: number; day: number } {
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date())
    .split("-")
    .map(Number);
  return { year, month, day };
}

/** 閲覧時点の満年齢（JST）。誕生日を過ぎると自動で1つ増える */
function ageJP(): number {
  const { year, month, day } = jstToday();
  const hadBirthday =
    month > BIRTH.month || (month === BIRTH.month && day >= BIRTH.day);
  return year - BIRTH.year - (hadBirthday ? 0 : 1);
}

// スキル1件。years があれば「（7年以上）」のように添える。refs は根拠になる案件の項番
function Skill({
  name,
  years,
  refs,
}: {
  name: string;
  years?: string;
  refs?: string;
}) {
  return (
    <span className="skill">
      <span className="n">{name}</span>
      {years && <span className="yrs">（{years}）</span>}
      {refs && <span className="ref">{refs}</span>}
    </span>
  );
}

function Tags({ items }: { items: string[] }) {
  return (
    <div className="tags">
      {items.map((t) => (
        <span key={t} className="tag">
          {t}
        </span>
      ))}
    </div>
  );
}

// 参画タイムライン（B-0）の描画パラメータ（SVG座標）
const TL_START_YEAR = 2015; // 目盛りの左端の年
const TL_ORIGIN_X = 200; // TL_START_YEAR 1月の x 座標
const TL_PX_PER_YEAR = 790 / 12; // 1年あたりの横幅（≒65.83px）
const TL_MIN_WIDTH = 1038; // viewBox の最小幅
const TL_NOW_LABEL_W = 76; // 「▶ 継続中」ラベル用に右端へ確保する幅
const TL_TOP_Y = 20; // 1行目のバーの y 座標
const TL_ROW_H = 14; // 1行あたりの高さ

/** 年月（＋月内の進捗 0〜1）から x 座標を求める */
function tlPos(year: number, month: number, monthFraction = 0): number {
  const elapsedYears = year - TL_START_YEAR + (month - 1 + monthFraction) / 12;
  return TL_ORIGIN_X + elapsedYears * TL_PX_PER_YEAR;
}

/** "2026.06" 形式の年月から x 座標を求める（その月の頭を指す） */
function tlPosOf(ym: string): number {
  const [year, month] = ym.split(".").map(Number);
  return tlPos(year, month);
}

type TimelineRow = {
  label: string;
  /** 匿名モードで使うラベル（顧客名・プロダクト名を伏せたもの） */
  maskedLabel: string;
  featured: boolean;
  /** 参画開始年月 "YYYY.MM" */
  start: string;
  /** 終了年月 "YYYY.MM"（B章の work-period と同じ値）。null = 継続中 */
  end: string | null;
};

// 開始日の新しい順。B章の掲載順・番号と一致させること
const TIMELINE_ROWS: TimelineRow[] = [
  {
    label: "01 (株)サンプルA｜天体観測の記録サイト",
    maskedLabel: "01 天文機材（サンプル）｜記録サイト",
    featured: true,
    start: "2024.03",
    end: null,
  },
  {
    label: "02 サンプルB｜家庭菜園アプリ",
    maskedLabel: "02 園芸用品（サンプル）｜記録アプリ",
    featured: false,
    start: "2020.11",
    end: "2023.09",
  },
  {
    label: "03 サンプルC｜蔵書検索",
    maskedLabel: "03 図書館システム（サンプル）｜蔵書検索",
    featured: false,
    start: "2016.05",
    end: "2021.02",
  },
];

/** 掲載案件数（タイムラインとB章の件数は必ず一致させる） */
const PROJECT_COUNT = TIMELINE_ROWS.length;

function Timeline({ masked }: { masked: boolean }) {
  const today = jstToday();
  // 「現在」の位置は日割りで進める（月内の経過割合を月幅に按分）
  const daysInMonth = new Date(
    Date.UTC(today.year, today.month, 0),
  ).getUTCDate();
  const nowX = tlPos(today.year, today.month, (today.day - 1) / daysInMonth);

  // 年目盛りは閲覧時点の年まで自動で伸ばす（年をまたいでも手当て不要）
  const years: number[] = [];
  for (let y = TL_START_YEAR; y <= today.year; y++) years.push(y);

  const width = Math.max(TL_MIN_WIDTH, nowX + TL_NOW_LABEL_W);
  const height = TL_TOP_Y + TIMELINE_ROWS.length * TL_ROW_H + 4;

  return (
    <div
      style={{
        border: "1px solid var(--line)",
        borderRadius: 10,
        padding: "10px 12px 6px",
        breakInside: "avoid",
        pageBreakInside: "avoid",
      }}
    >
      <svg
        viewBox={`0 0 ${width.toFixed(1)} ${height}`}
        xmlns="http://www.w3.org/2000/svg"
        style={{ width: "100%", height: "auto" }}
      >
        {years.map((year) => {
          const x = tlPos(year, 1);
          return (
            <g key={year}>
              <line
                x1={x}
                y1={14}
                x2={x}
                y2={height - 4}
                stroke="#e9edf3"
                strokeWidth={1}
              />
              <text
                x={x + 2}
                y={10}
                fontSize={8.5}
                fill="#8a93a5"
                fontFamily="sans-serif"
              >
                {year}
              </text>
            </g>
          );
        })}
        {/* 閲覧時点を示す点線 */}
        <line
          x1={nowX}
          y1={14}
          x2={nowX}
          y2={height - 4}
          stroke="#2456d6"
          strokeWidth={1}
          strokeDasharray="3,2"
          opacity={0.55}
        />
        {TIMELINE_ROWS.map((row, i) => {
          const labelY = TL_TOP_Y + 7 + i * TL_ROW_H;
          const rectY = TL_TOP_Y + i * TL_ROW_H;
          const barX = tlPosOf(row.start);
          // 継続中のバーは閲覧時点まで伸びる
          const barW = Math.max((row.end ? tlPosOf(row.end) : nowX) - barX, 0);
          return (
            <g key={row.label}>
              <text
                x={192}
                y={labelY}
                fontSize={8.8}
                fill={row.featured ? "#1a2333" : "#5a6578"}
                fontWeight={row.featured ? 700 : 400}
                textAnchor="end"
                fontFamily="sans-serif"
              >
                {masked ? row.maskedLabel : row.label}
              </text>
              <rect
                x={barX}
                y={rectY}
                width={barW}
                height={8}
                rx={4}
                fill={row.featured ? "#2456d6" : "#b9c5d8"}
              />
              {row.end === null && (
                <text
                  x={nowX + 3}
                  y={labelY + 0.5}
                  fontSize={8}
                  fill="#2456d6"
                  fontWeight={700}
                  fontFamily="sans-serif"
                >
                  ▶ 継続中
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * ページの題名。匿名（秘匿）モードでは氏名を出さない。
 * 題名は、ブラウザのタブのほか、印刷・PDF保存のときの題名や既定のファイル名にも使われる。
 */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ anon?: string }>;
}): Promise<Metadata> {
  const masked = (await searchParams).anon === "1";
  return {
    title: masked
      ? "Skill Sheet — T.H."
      : "Skill Sheet — 日崎智博（Tomohiro Hizaki）",
  };
}

export default async function SkillSheet({
  searchParams,
}: {
  searchParams: Promise<{ anon?: string }>;
}) {
  // 匿名（秘匿）モード。サーバー側で差し替えるので、HTMLに実名は一切出力されない
  const masked = (await searchParams).anon === "1";
  /** 実名 → 匿名名（MASK テーブル引き） */
  const n = (real: string) => (masked ? (MASK[real] ?? real) : real);
  /** 実名と匿名名を個別に指定する（鉤括弧ごと落とす等、単純置換では表せないもの） */
  const p = (real: string, anon: string) => (masked ? anon : real);
  return (
    <div className="sheet">
      <div className="fab-stack">
        <Link href="/" className="fab fab-ghost">
          ← トップページ
        </Link>
        <Link
          href={masked ? "/skill-sheet" : "/skill-sheet?anon=1"}
          className="fab fab-ghost"
          // 切り替えても読んでいた位置に留まる（既定では最上部へ飛ばされる）
          scroll={false}
        >
          {masked ? "実名版を表示" : "秘匿版を表示"}
        </Link>
        <PrintButton />
      </div>
      <header className="doc">
        <div className="headtop">
          <div className="kicker">
            SKILL SHEET ｜ FULL-STACK ENGINEER × AI-DRIVEN DEVELOPMENT
          </div>
          <div className="asof">{todayJP()}現在</div>
        </div>
        <h1>
          {p("日崎 智博", "T.H.")}
          {!masked && <span className="en">Tomohiro Hizaki</span>}
        </h1>
        <div className="headmeta">
          {masked ? (
            <span>
              年齢: <strong>{ageJP()}歳</strong>
            </span>
          ) : (
            <span>
              生年月日:{" "}
              <strong>
                {BIRTH_LABEL}（{ageJP()}歳）
              </strong>
            </span>
          )}
          <span>
            拠点: <strong>東京</strong>
          </span>
          <span>
            学歴: <strong>日本大学 経済学部 卒（2012年3月）</strong>
          </span>
          {!masked && (
            <span>
              GitHub: <strong>github.com/magatamaX</strong>
            </span>
          )}
        </div>
        <div className="lede">
          <p>
            Web開発歴12年。フロントエンドを主軸に、バックエンド・モバイルアプリまで担当してきたフルスタックエンジニア。直近は
            <strong>Claude Code等を使ったAI駆動開発</strong>
            を軸に活動しています。
          </p>
        </div>
      </header>

      <p className="worknote" style={{ margin: "10px 0 0" }}>
        ※
        これは公開用のコピーです。B章の案件とタイムラインは架空のサンプルで、実在の会社や案件とは関係ありません。氏名・学歴とA章・C章は本人のものです。生年月日の月日は仮の値です。
      </p>

      <h2 className="sec">A｜基本デベロップ情報</h2>
      <table className="startable">
        <tbody>
          <tr>
            <td className="cat">分野</td>
            <td>Webアプリケーション ／ 業務アプリケーション</td>
          </tr>
          <tr>
            <td className="cat">職種</td>
            <td>フロントエンド ／ サーバサイド ／ スマホアプリ</td>
          </tr>
          <tr>
            <td className="cat">開発手法</td>
            <td>アジャイル（スクラム） ／ ウォーターフォール</td>
          </tr>
        </tbody>
      </table>

      <h2 className="sec">
        B-0｜参画タイムライン
        <span className="note">
          ■ 青＝主要案件｜点線＝現在（{thisMonthJP()}
          ）｜フリーランスのため複数案件を並行稼働
        </span>
      </h2>
      <Zoomable>
        <Timeline masked={masked} />
      </Zoomable>

      <h2 className="sec">
        B｜従事プロジェクト経歴
        <span className="note">
          開始日の新しい順（逆時系列）・全{PROJECT_COUNT}件（最終更新:{" "}
          {CONTENT_UPDATED}）｜
          <span style={{ color: "var(--accent)", fontWeight: 700 }}>
            青枠＝主要案件
          </span>
        </span>
      </h2>

      {/* 01 */}
      <div className="work featured">
        <div className="work-head">
          <span className="work-no">01</span>
          <span className="work-title">
            {p(
              "（サンプル）天体観測の記録サイト「サンプルスター」の開発",
              "（サンプル）天体観測の記録サイトの開発",
            )}
          </span>
          <span className="badge now">継続中</span>
          <span className="work-period">2024.03 〜 現在</span>
        </div>
        <div className="work-sub">
          <b>{n("株式会社サンプルA")}</b>
          ｜業務委託｜チーム7名｜フロントエンド
        </div>
        <p className="desc">
          （サンプル）観測した日時と天体を記録して、一覧と星図で振り返るサイト。
        </p>
        <ul>
          <li>（サンプル）観測記録の入力画面と一覧画面</li>
          <li>（サンプル）星図の表示</li>
        </ul>
        <div className="result">
          <div className="rt">成果・インパクト</div>
          <p>
            （サンプル）
            <span className="impact">強調したい成果</span>
            は、この形で書く。
          </p>
        </div>
        <Tags items={["TypeScript", "React"]} />
        <p className="proc">
          工程: 基本設計 <b>●</b>｜コード <b>●</b>｜単体テスト <b>●</b>
        </p>
      </div>

      {/* 02 */}
      <div className="work">
        <div className="work-head">
          <span className="work-no">02</span>
          <span className="work-title">
            （サンプル）家庭菜園の栽培記録アプリの開発
          </span>
          <span className="work-period">2020.11 〜 2023.09（35ヶ月）</span>
        </div>
        <div className="work-sub">
          <b>{n("サンプルB株式会社")}</b>
          ｜業務委託｜チーム2名｜モバイルアプリ
        </div>
        <p className="desc">
          （サンプル）種まきから収穫までを、写真つきで記録するスマートフォン向けのアプリ。
        </p>
        <Tags items={["Kotlin", "Swift"]} />
        <p className="proc">
          工程: コード <b>●</b>｜単体テスト <b>●</b>
        </p>
      </div>

      {/* 03 */}
      <div className="work">
        <div className="work-head">
          <span className="work-no">03</span>
          <span className="work-title">
            （サンプル）図書館の蔵書検索の画面の刷新
          </span>
          <span className="work-period">2016.05 〜 2021.02（58ヶ月）</span>
        </div>
        <div className="work-sub">
          <b>{n("サンプルC合同会社")}</b>
          ｜業務委託｜チーム9名｜フロントエンド
        </div>
        <p className="desc">
          （サンプル）蔵書を検索して予約する画面を、新しい構成に作り替える案件。
        </p>
        <Tags items={["JavaScript", "HTML / CSS"]} />
        <p className="proc">
          工程: 要件定義 <b>●</b>｜コード <b>●</b>｜保守運用 <b>●</b>
        </p>
      </div>

      <h2 className="sec">C｜スキルセットサマリー</h2>
      <h3 className="skillhead">主力（長く、直近まで使っている）</h3>
      <table className="startable">
        <tbody>
          <tr>
            <td className="cat">言語</td>
            <td>
              <Skill name="TypeScript" years="7年以上" />
              <Skill name="JavaScript / HTML / CSS" years="11年以上" />
            </td>
          </tr>
          <tr>
            <td className="cat">FW・UI</td>
            <td>
              <Skill name="React" years="7年以上" />
              <Skill name="Next.js" years="3年以上" />
              <Skill name="Tailwind CSS" />
              <Skill name="Storybook" />
            </td>
          </tr>
          <tr>
            <td className="cat">AI駆動開発</td>
            <td>
              <Skill name="Claude Code：チーム向けの開発規約・カスタムスキルの設計と運用" />
            </td>
          </tr>
        </tbody>
      </table>
      <h3 className="skillhead">実務で担当してきた領域</h3>
      <table className="startable">
        <tbody>
          <tr>
            <td className="cat">バックエンド</td>
            <td>
              <Skill name="Node.js（Hono + Prisma）：API・ユースケース層・リポジトリ層の実装、統合テスト" />
            </td>
          </tr>
          <tr>
            <td className="cat">DB</td>
            <td>
              <Skill name="PostgreSQL / MySQL：スキーマ設計・マイグレーション" />
            </td>
          </tr>
          <tr>
            <td className="cat">テスト・CI</td>
            <td>
              <Skill name="Vitest / Testing Library" />
              <Skill name="Playwright（E2E）" />
              <Skill name="GitHub ActionsによるCIの構築" />
            </td>
          </tr>
          <tr>
            <td className="cat">フロント・モバイル</td>
            <td>
              <Skill name="Vue.js / Nuxt" />
              <Skill name="React Native" />
              <Skill name="Astro" />
            </td>
          </tr>
          <tr>
            <td className="cat">帳票PDF</td>
            <td>
              <Skill name="Puppeteer / Konva / jsPDF による生成基盤" />
            </td>
          </tr>
        </tbody>
      </table>
      <h3 className="skillhead">案件の一部で使用</h3>
      <table className="startable">
        <tbody>
          <tr>
            <td className="cat">言語・FW</td>
            <td>
              <Skill name="Python（FastAPI）" />
              <Skill name="Go（GraphQL）" />
              <Skill name="PHP（CakePHP / WordPress）" />
              <Skill name="Angular" />
            </td>
          </tr>
          <tr>
            <td className="cat">クラウド</td>
            <td>
              <Skill name="AWS：S3" />
              <Skill name="Amplify" />
              <Skill name="Cognito / AppSync" />
              <Skill name="Firebase：認証・Firestore" />
            </td>
          </tr>
          <tr>
            <td className="cat">DB・ツール</td>
            <td>
              <Skill name="MongoDB / DynamoDB" />
              <Skill name="Docker" />
              <Skill name="Figma" />
              <Skill name="Photoshop / Illustrator" />
            </td>
          </tr>
        </tbody>
      </table>

      <footer className="doc">
        <div>
          <strong style={{ color: "var(--ink)", fontSize: 13 }}>
            {p("日崎 智博（Tomohiro Hizaki）", "T.H.")}
          </strong>
          {!masked && (
            <>
              <br />
              tomohiro.hizaki@magatama.club ｜{" "}
              <a
                href="https://github.com/magatamaX"
                target="_blank"
                rel="noopener noreferrer"
              >
                github.com/magatamaX
              </a>
            </>
          )}
        </div>
        <div style={{ textAlign: "right" }}>{todayJP()}現在</div>
      </footer>
    </div>
  );
}
