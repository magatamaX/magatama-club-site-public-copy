/**
 * 職務経歴書のページ（秘匿版）の HTML から、AI チャット用の文書を2つ作る。
 *
 *   経歴の全体像  紹介文、基本情報、スキル、全案件の一覧（1件1行）。質問のたびに必ず渡す
 *   案件の詳細    案件ごとの本文。検索で選ばれたものだけを渡す
 *
 * 入力は、秘匿版（?anon=1）を描いた HTML。会社名と製品名は、ページの側で伏せてある。
 * この処理は、名前の置き換えをしない。
 *
 * 入れないもの:
 *   - 冒頭の個人の欄（名前、年齢、拠点、学歴）。本人の情報は、手で書く文書にまとめる
 *   - 閲覧した日付。毎日変わるものを入れると、文書が毎日変わる
 *   - タイムラインの図、操作のボタン、フッター
 *
 * ページの形が変わって読み取れなくなったら、例外を投げる（中身が欠けた文書を、黙って作らない）。
 */
import { formatChatDoc } from "./docs";
import {
  childNodes,
  findAll,
  hasClass,
  parseHtml,
  textOf,
  type HtmlNode,
} from "./html";

export const OVERVIEW_FILE = "経歴の全体像.generated.md";
export const PROJECTS_FILE = "案件の詳細.generated.md";

const SOURCE =
  "職務経歴書（秘匿版）から自動で作る。手で直さない（pnpm chat:docs で作り直す）";

export type SkillSheetDocs = {
  /** 文書の文字列（ファイルにそのまま書く形） */
  overview: string;
  projects: string;
  /** 経歴書の最終更新日（YYYY-MM-DD） */
  updated: string;
  projectCount: number;
};

type Project = {
  no: string;
  title: string;
  period: string;
  featured: boolean;
  company: string;
  /** 会社名のあとに続く、契約の形・体制・役割 */
  terms: string;
  desc: string;
  items: string[];
  result: string;
  tags: string[];
  steps: string[];
};

type SkillTier = { head: string; rows: { label: string; skills: string[] }[] };

type Skills = {
  tiers: SkillTier[];
  /** 根拠の案件番号（例:（01・02））が付いた項目があるか */
  hasRefs: boolean;
};

const byClass = (name: string) => (node: HtmlNode) => hasClass(node, name);

function only(nodes: HtmlNode[], what: string): HtmlNode {
  if (nodes.length !== 1) {
    throw new Error(
      `経歴書の HTML で、${what} が${nodes.length}個（1個のはず）`,
    );
  }
  return nodes[0];
}

function required(value: string, what: string): string {
  if (value === "") throw new Error(`経歴書の HTML で、${what} が空`);
  return value;
}

/** 表（分類の列と、中身の列）を、行ごとに読む */
function tableRows(table: HtmlNode): { label: string; cell: HtmlNode }[] {
  return findAll(table, (n) => n.tag === "tr").map((tr) => {
    const cells = childNodes(tr).filter((n) => n.tag === "td");
    if (cells.length !== 2) {
      throw new Error(`経歴書の表の行が、${cells.length}列（2列のはず）`);
    }
    return { label: required(textOf(cells[0]), "表の分類"), cell: cells[1] };
  });
}

function readProject(work: HtmlNode): Project {
  const no = required(
    textOf(only(findAll(work, byClass("work-no")), "番号")),
    "番号",
  );
  const where = `案件${no}`;
  const one = (name: string, what: string) =>
    only(findAll(work, byClass(name)), `${where}の${what}`);

  const sub = one("work-sub", "取引先の行");
  const subText = required(textOf(sub), `${where}の取引先の行`);
  // 会社名は <b>。個人で請けた案件には、会社名が無いものがある
  const bold = childNodes(sub).filter((n) => n.tag === "b");
  const company = bold.length > 0 ? textOf(bold[0]) : "";
  if (company !== "" && !subText.startsWith(company)) {
    throw new Error(`${where}: 取引先の行が、会社名で始まっていない`);
  }
  const terms = subText.slice(company.length).replace(/^｜/, "").trim();

  const lists = childNodes(work).filter((n) => n.tag === "ul");
  const results = childNodes(work).filter(byClass("result"));
  const steps = textOf(one("proc", "工程"))
    .replace(/^工程[:：]/, "")
    .split("｜")
    .map((step) => step.replace(/●/g, "").trim())
    .filter(Boolean);

  return {
    no,
    title: required(textOf(one("work-title", "題名")), `${where}の題名`),
    period: required(textOf(one("work-period", "期間")), `${where}の期間`),
    featured: hasClass(work, "featured"),
    company,
    terms,
    desc: required(textOf(one("desc", "概要")), `${where}の概要`),
    items: lists.flatMap((ul) =>
      childNodes(ul)
        .filter((n) => n.tag === "li")
        .map((li) => textOf(li)),
    ),
    // 「成果・インパクト」という見出し（rt）は、文書の側で付ける
    result: results.map((r) => textOf(r, byClass("rt"))).join(" "),
    tags: findAll(work, byClass("tag")).map((tag) => textOf(tag)),
    steps,
  };
}

function overviewBody(
  lede: string[],
  basics: { label: string; value: string }[],
  skills: Skills,
  projects: Project[],
  worknote: string,
): string {
  const out: string[] = ["## 紹介", "", lede.join("\n\n"), ""];

  out.push("## 基本情報", "");
  for (const { label, value } of basics) out.push(`- ${label}: ${value}`);
  out.push("");

  out.push("## スキル", "");
  if (skills.hasRefs) {
    out.push(
      "（ ）内の2桁の数字は、根拠になる案件の番号（下の「案件の一覧」の番号）。",
      "",
    );
  }
  for (const tier of skills.tiers) {
    out.push(`### ${tier.head}`, "");
    for (const row of tier.rows) {
      out.push(`- ${row.label}: ${row.skills.join("、")}`);
    }
    out.push("");
  }

  out.push(
    `## 案件の一覧（全${projects.length}件。開始日の新しい順）`,
    "",
    "1行の並びは、番号｜期間｜案件｜取引先・契約の形・体制・役割。くわしい内容は「案件の詳細」にある。",
    "",
  );
  for (const p of projects) {
    const sub = [p.company, p.terms].filter(Boolean).join("｜");
    const mark = p.featured ? "｜主要案件" : "";
    out.push(`- ${p.no}｜${p.period}｜${p.title}｜${sub}${mark}`);
  }
  if (worknote !== "") out.push("", worknote);
  return out.join("\n");
}

function projectsBody(projects: Project[]): string {
  const out: string[] = [];
  for (const p of projects) {
    out.push(`## ${p.no} ${p.title}`, "");
    out.push(`- 期間: ${p.period}`);
    if (p.company !== "") out.push(`- 取引先: ${p.company}`);
    if (p.terms !== "") out.push(`- 契約の形・体制・役割: ${p.terms}`);
    if (p.featured) out.push("- 区分: 主要案件");
    out.push("", "### 概要", "", p.desc, "");
    if (p.items.length > 0) {
      out.push("### 担当したこと", "");
      for (const item of p.items) out.push(`- ${item}`);
      out.push("");
    }
    if (p.result !== "") {
      out.push("### 成果・インパクト", "", p.result, "");
    }
    if (p.tags.length > 0) {
      out.push("### 技術", "", p.tags.join("、"), "");
    }
    if (p.steps.length > 0) {
      out.push("### 工程", "", p.steps.join("、"), "");
    }
  }
  return out.join("\n");
}

/** 職務経歴書（秘匿版）の HTML から、2つの文書を作る */
export function skillSheetToDocs(html: string): SkillSheetDocs {
  const sheet = only(
    findAll(parseHtml(html), byClass("sheet")),
    "ページの本体",
  );

  const lede = findAll(
    only(findAll(sheet, byClass("lede")), "紹介文"),
    (n) => n.tag === "p",
  )
    .map((p) => textOf(p))
    .filter(Boolean);
  if (lede.length === 0) throw new Error("経歴書の HTML で、紹介文が空");

  // ページの本体の直下を、上から順に読む。章の見出し（h2.sec）で、いまどの章かを切り替える
  const basics: { label: string; value: string }[] = [];
  const tiers: SkillTier[] = [];
  let hasRefs = false;
  let section = "";
  let updated = "";
  let declaredCount = Number.NaN;
  for (const block of childNodes(sheet)) {
    if (block.tag === "h2" && hasClass(block, "sec")) {
      // 見出しの横の注記（note）は、章の名前に含めない
      section = textOf(block, byClass("note"));
      if (section.startsWith("B｜")) {
        const note = textOf(block);
        const date = note.match(
          /最終更新[:：]\s*(\d{4})年(\d{1,2})月(\d{1,2})日/,
        );
        if (date) {
          updated = `${date[1]}-${date[2].padStart(2, "0")}-${date[3].padStart(2, "0")}`;
        }
        const count = note.match(/全(\d+)件/);
        if (count) declaredCount = Number(count[1]);
      }
      continue;
    }
    if (section.startsWith("A｜") && block.tag === "table") {
      for (const row of tableRows(block)) {
        basics.push({ label: row.label, value: textOf(row.cell) });
      }
    }
    if (section.startsWith("C｜")) {
      if (block.tag === "h3") {
        tiers.push({
          head: required(textOf(block), "スキルの見出し"),
          rows: [],
        });
      } else if (block.tag === "table") {
        if (tiers.length === 0) {
          throw new Error("経歴書の HTML で、スキルの表の前に見出しが無い");
        }
        for (const row of tableRows(block)) {
          if (findAll(row.cell, byClass("ref")).length > 0) hasRefs = true;
          tiers[tiers.length - 1].rows.push({
            label: row.label,
            skills: findAll(row.cell, byClass("skill")).map((s) => textOf(s)),
          });
        }
      }
    }
  }

  const projects = childNodes(sheet).filter(byClass("work")).map(readProject);
  const worknote = childNodes(sheet)
    .filter((n) => n.tag === "p" && hasClass(n, "worknote"))
    .map((n) => textOf(n))
    .join("\n\n");

  if (updated === "")
    throw new Error("経歴書の HTML から、最終更新日を読めない");
  if (basics.length === 0)
    throw new Error("経歴書の HTML で、基本情報の表が空");
  if (tiers.length === 0 || tiers.some((t) => t.rows.length === 0)) {
    throw new Error("経歴書の HTML で、スキルの表が空");
  }
  if (projects.length === 0) throw new Error("経歴書の HTML で、案件が0件");
  if (projects.length !== declaredCount) {
    throw new Error(
      `読み取った案件が${projects.length}件で、ページの表示（全${declaredCount}件）と合わない`,
    );
  }

  return {
    overview: formatChatDoc(
      { title: "経歴の全体像", updated, always: true, source: SOURCE },
      overviewBody(lede, basics, { tiers, hasRefs }, projects, worknote),
    ),
    projects: formatChatDoc(
      { title: "案件の詳細", updated, always: false, source: SOURCE },
      projectsBody(projects),
    ),
    updated,
    projectCount: projects.length,
  };
}
