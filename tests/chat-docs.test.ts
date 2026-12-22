import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import SkillSheet from "@/app/(sheet)/skill-sheet/page";
import { BIRTH_LABEL, REAL_NAMES } from "@/app/(sheet)/skill-sheet/mask";
import {
  ALWAYS_DOCS_MAX_CHARS,
  CHAT_DOCS_DIR,
  activeChatDocs,
  formatChatDoc,
  isExpired,
  loadChatDocs,
  parseChatDoc,
} from "@/lib/chat/docs";
import {
  OVERVIEW_FILE,
  PROJECTS_FILE,
  skillSheetToDocs,
} from "@/lib/chat/from-skill-sheet";
import {
  decodeEntities,
  findAll,
  hasClass,
  parseHtml,
  textOf,
} from "@/lib/chat/html";

const DOCS_DIR = path.join(process.cwd(), CHAT_DOCS_DIR);

/** `pnpm chat:docs` のとき。経歴書から作る文書を、比べる代わりに書き出す */
const WRITE = process.env.CHAT_DOCS_WRITE === "1";

/** 本人の氏名は、公開トップにも出している。文書に入れてよい */
const OWN_NAME = ["日崎", "Hizaki"];
/** 本人の情報をまとめる、手で書く文書 */
const PROFILE_FILE = "プロフィール.md";
/** 条件が変わる文書。期限を付ける */
const AVAILABILITY_FILE = "稼働の条件.md";
/** 手で書く文書 */
const HAND_WRITTEN = [
  PROFILE_FILE,
  AVAILABILITY_FILE,
  "強み.md",
  "担当範囲の事実.md",
  "連絡の方法.md",
];
/** 生年月日を書いてよい文書 */
const BIRTHDATE_ALLOWED_IN = [PROFILE_FILE];

/** 秘匿版の職務経歴書を、HTML の文字列にする */
async function renderMaskedSheet(): Promise<string> {
  const el = await SkillSheet({
    searchParams: Promise.resolve({ anon: "1" }),
  });
  return renderToStaticMarkup(el);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("HTML の読み取り", () => {
  it("入れ子の要素、属性、閉じタグの無い要素を読む", () => {
    const root = parseHtml(
      '<div class="a b" id="x"><p>一<b>二</b>三</p><br/><img src="y.png"><span>四</span></div>',
    );
    const div = root.children[0];
    expect(typeof div).not.toBe("string");
    if (typeof div === "string") return;
    expect(div.attrs).toEqual({ class: "a b", id: "x" });
    expect(hasClass(div, "b")).toBe(true);
    expect(hasClass(div, "c")).toBe(false);
    expect(findAll(root, (n) => n.tag === "span").length).toBe(1);
    expect(textOf(div)).toBe("一二三 四");
  });

  it("文字参照を元の文字に戻し、空白をまとめる", () => {
    expect(
      decodeEntities("A &amp; B &lt;c&gt; &quot;d&quot; &#x27;e&#39;"),
    ).toBe("A & B <c> \"d\" 'e'");
    const root = parseHtml("<p>  React\n   +   Vite &amp; Hono  </p>");
    expect(textOf(root)).toBe("React + Vite & Hono");
  });

  it("指定した要素の中は、読み飛ばせる", () => {
    const root = parseHtml('<h2>見出し<span class="note">注記</span></h2>');
    expect(textOf(root, (n) => hasClass(n, "note"))).toBe("見出し");
  });

  it("読めない形は、例外にする", () => {
    expect(() => parseHtml("<p>閉じていない")).toThrow();
    expect(() => parseHtml("<p>合わない</div>")).toThrow();
    expect(() => parseHtml("<p>a < b</p>")).toThrow();
    expect(() => decodeEntities("&unknown;")).toThrow();
  });
});

describe("文書の形式", () => {
  const sample = formatChatDoc(
    { title: "題", updated: "2026-12-01", always: false },
    "本文です。",
  );

  it("書き出した文書を、同じ内容で読み戻せる", () => {
    const full = formatChatDoc(
      {
        title: "稼働の条件",
        updated: "2026-12-22",
        always: true,
        expires: "2027-02-05",
        source: "手で書く",
      },
      "## 見出し\n\n本文",
    );
    expect(parseChatDoc("a.md", full)).toEqual({
      file: "a.md",
      title: "稼働の条件",
      updated: "2026-12-22",
      always: true,
      expires: "2027-02-05",
      source: "手で書く",
      body: "## 見出し\n\n本文",
    });
  });

  it("引用符で囲んだ値と、CRLF の改行も読める", () => {
    const doc = parseChatDoc(
      "a.md",
      '---\r\n題名: "題"\r\n最終更新日: 2026-12-01\r\n毎回渡す: true\r\n---\r\n\r\n本文\r\n',
    );
    expect(doc.title).toBe("題");
    expect(doc.always).toBe(true);
    expect(doc.body).toBe("本文");
  });

  it("冒頭の項目が無い・足りない・知らない項目がある文書は、読み込まない", () => {
    expect(() => parseChatDoc("a.md", "本文だけ")).toThrow("冒頭の項目");
    expect(() =>
      parseChatDoc("a.md", sample.replace("題名: 題\n", "")),
    ).toThrow("題名");
    expect(() =>
      parseChatDoc("a.md", sample.replace("毎回渡す: false\n", "")),
    ).toThrow("毎回渡す");
    expect(() =>
      parseChatDoc("a.md", sample.replace("---\n\n", "メモ: あ\n---\n\n")),
    ).toThrow("知らない項目");
  });

  it("日付と true/false の形が違う文書は、読み込まない", () => {
    expect(() =>
      parseChatDoc("a.md", sample.replace("2026-12-01", "2026/12/01")),
    ).toThrow("最終更新日");
    expect(() =>
      parseChatDoc("a.md", sample.replace("2026-12-01", "2026-02-30")),
    ).toThrow("最終更新日");
    expect(() =>
      parseChatDoc("a.md", sample.replace("毎回渡す: false", "毎回渡す: はい")),
    ).toThrow("毎回渡す");
    expect(() =>
      parseChatDoc("a.md", sample.replace("---\n\n", "期限: 来月\n---\n\n")),
    ).toThrow("期限");
  });

  it("本文が無い文書と、Obsidian のリンクがある文書は、読み込まない", () => {
    expect(() =>
      parseChatDoc("a.md", sample.replace("本文です。", "")),
    ).toThrow("本文");
    expect(() =>
      parseChatDoc("a.md", sample.replace("本文です。", "[[別の文書]] を参照")),
    ).toThrow("Obsidian");
  });

  it("期限を過ぎた文書は、渡す対象から外れる（期限の日までは渡す）", () => {
    const doc = parseChatDoc(
      "a.md",
      sample.replace("---\n\n", "期限: 2027-02-05\n---\n\n"),
    );
    const noLimit = parseChatDoc("b.md", sample);
    expect(isExpired(doc, "2027-02-05")).toBe(false);
    expect(isExpired(doc, "2027-02-06")).toBe(true);
    expect(isExpired(noLimit, "2099-01-01")).toBe(false);
    expect(activeChatDocs([doc, noLimit], "2027-02-06")).toEqual([noLimit]);
  });
});

describe("職務経歴書から作る文書", () => {
  it("いまの職務経歴書（秘匿版）から作り直したものと一致する", async () => {
    const docs = skillSheetToDocs(await renderMaskedSheet());
    const files: [string, string][] = [
      [OVERVIEW_FILE, docs.overview],
      [PROJECTS_FILE, docs.projects],
    ];
    if (WRITE) fs.mkdirSync(DOCS_DIR, { recursive: true });
    for (const [name, text] of files) {
      const file = path.join(DOCS_DIR, name);
      if (WRITE) {
        fs.writeFileSync(file, text);
        continue;
      }
      expect(fs.existsSync(file), `${name} が無い。pnpm chat:docs で作る`).toBe(
        true,
      );
      expect(
        fs.readFileSync(file, "utf8"),
        `${name} が、いまの職務経歴書と合わない。経歴書を直したあとは、pnpm chat:docs で作り直してコミットする`,
      ).toBe(text);
    }
  });

  it("閲覧する日が変わっても、同じ文書になる", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-10T03:00:00Z"));
    const a = skillSheetToDocs(await renderMaskedSheet());
    vi.setSystemTime(new Date("2031-07-28T15:30:00Z"));
    const b = skillSheetToDocs(await renderMaskedSheet());
    expect(b).toEqual(a);
  });

  it("案件の数が、2つの文書でそろっている", async () => {
    const docs = skillSheetToDocs(await renderMaskedSheet());
    const listed = docs.overview
      .split("\n")
      .filter((line) => /^- \d{2}｜/.test(line));
    const detailed = docs.projects
      .split("\n")
      .filter((line) => /^## \d{2} /.test(line));
    expect(docs.projectCount).toBeGreaterThan(0);
    expect(listed.length).toBe(docs.projectCount);
    expect(detailed.length).toBe(docs.projectCount);
    expect(docs.overview).toContain(`全${docs.projectCount}件`);
  });

  it("冒頭の個人の欄と、閲覧した日付が入っていない", async () => {
    const html = await renderMaskedSheet();
    const docs = skillSheetToDocs(html);
    const root = parseHtml(html);
    // 経歴書の、名前・年齢・拠点・学歴・閲覧日の欄に出ている文字
    const personal = [
      ...findAll(root, (n) => n.tag === "h1"),
      ...findAll(root, (n) => hasClass(n, "headmeta")).flatMap((meta) =>
        findAll(meta, (n) => n.tag === "span"),
      ),
      ...findAll(root, (n) => hasClass(n, "asof")),
    ].map((n) => textOf(n));
    expect(personal.length).toBeGreaterThanOrEqual(5);
    for (const text of personal) {
      expect(docs.overview).not.toContain(text);
      expect(docs.projects).not.toContain(text);
    }
  });
});

describe("AI チャットの文書のフォルダ", () => {
  it("どの文書も、冒頭の項目がそろっていて読み込める", () => {
    const docs = loadChatDocs(DOCS_DIR);
    const names = docs.map((doc) => doc.file);
    expect(names).toContain(OVERVIEW_FILE);
    expect(names).toContain(PROJECTS_FILE);
  });

  it("顧客と製品の実名が入っていない（本人の氏名は除く。生年月日は、決めた文書だけ）", () => {
    for (const doc of loadChatDocs(DOCS_DIR)) {
      const text = `${doc.file}\n${doc.title}\n${doc.body}`;
      const leaked = REAL_NAMES.filter(
        (name) =>
          !OWN_NAME.includes(name) &&
          !(name === BIRTH_LABEL && BIRTHDATE_ALLOWED_IN.includes(doc.file)) &&
          text.includes(name),
      );
      expect(leaked, `${doc.file} に実名がある`).toEqual([]);
    }
  });

  it("手で書く文書がそろっていて、毎回渡すのは、決めた3つだけ", () => {
    const docs = loadChatDocs(DOCS_DIR);
    const names = docs.map((doc) => doc.file);
    for (const name of HAND_WRITTEN) expect(names).toContain(name);
    expect(
      docs
        .filter((doc) => doc.always)
        .map((doc) => doc.file)
        .sort(),
    ).toEqual([OVERVIEW_FILE, PROFILE_FILE, AVAILABILITY_FILE].sort());
  });

  it("稼働の条件には、期限がある（条件が変わったあと、古いまま答え続けないため）", () => {
    const doc = loadChatDocs(DOCS_DIR).find(
      (d) => d.file === AVAILABILITY_FILE,
    );
    expect(doc?.expires).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("プロフィールには生年月日があり、年齢・最寄り駅・番地は無い", () => {
    const profile = loadChatDocs(DOCS_DIR).find((d) => d.file === PROFILE_FILE);
    const body = profile?.body ?? "";
    // 年齢は、受け口が生年月日から計算して渡す。文書に書くと、誕生日で古くなる
    expect(body).toContain(BIRTH_LABEL);
    expect(body).not.toMatch(/\d\s*歳/);
    // 住所は市区町村まで
    expect(body).not.toContain("駅");
    expect(body).not.toMatch(/丁目|番地|\d+-\d+-\d+/);
  });

  it("毎回渡す文書の合計が、上限に収まっている", () => {
    const always = loadChatDocs(DOCS_DIR).filter((doc) => doc.always);
    expect(always.length).toBeGreaterThan(0);
    const total = always.reduce((sum, doc) => sum + doc.body.length, 0);
    expect(total).toBeLessThanOrEqual(ALWAYS_DOCS_MAX_CHARS);
  });

  it("Markdown のほかのファイルや、冒頭の項目の無いファイルがあると、読み込みで止まる", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "chat-docs-"));
    try {
      fs.writeFileSync(
        path.join(tmp, "a.md"),
        formatChatDoc(
          { title: "題", updated: "2026-12-01", always: false },
          "本文",
        ),
      );
      fs.writeFileSync(path.join(tmp, ".DS_Store"), "");
      expect(loadChatDocs(tmp).map((doc) => doc.file)).toEqual(["a.md"]);

      fs.writeFileSync(path.join(tmp, "無題.md"), "間違って置いたメモ");
      expect(() => loadChatDocs(tmp)).toThrow("無題.md");
      fs.rmSync(path.join(tmp, "無題.md"));

      fs.writeFileSync(path.join(tmp, "図.png"), "");
      expect(() => loadChatDocs(tmp)).toThrow("図.png");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
