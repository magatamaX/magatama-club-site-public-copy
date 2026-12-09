import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import SkillSheet, { generateMetadata } from "@/app/(sheet)/skill-sheet/page";
import { MASK, REAL_NAMES } from "@/app/(sheet)/skill-sheet/mask";

/** サーバーコンポーネントを直接呼び出してHTML文字列にする */
async function render(anon?: string): Promise<string> {
  const el = await SkillSheet({ searchParams: Promise.resolve({ anon }) });
  return renderToStaticMarkup(el);
}

describe("職務経歴書の匿名（秘匿）モード", () => {
  it("匿名モードでは実名・連絡先が一切出力されない", async () => {
    const html = await render("1");
    const leaked = REAL_NAMES.filter((name) => html.includes(name));
    expect(leaked).toEqual([]);
  });

  it("匿名モードでは代替表現が出力されている", async () => {
    const html = await render("1");
    for (const anon of new Set(Object.values(MASK))) {
      expect(html, `代替表現「${anon}」が出力されていない`).toContain(anon);
    }
  });

  it("実名モードでは実名がそのまま出力される", async () => {
    const html = await render();
    expect(html).toContain("株式会社サンプルA");
    expect(html).toContain("サンプルB株式会社");
    expect(html).toContain("日崎 智博");
  });

  it("匿名モードでは、ページの題名にも実名・連絡先が出ない", async () => {
    const meta = await generateMetadata({
      searchParams: Promise.resolve({ anon: "1" }),
    });
    const title = String(meta.title);
    expect(REAL_NAMES.filter((name) => title.includes(name))).toEqual([]);
  });

  it("実名モードでは、ページの題名に氏名が出る", async () => {
    const meta = await generateMetadata({ searchParams: Promise.resolve({}) });
    expect(String(meta.title)).toContain("日崎智博");
  });

  it("anon=1 以外の値では匿名モードにならない（誤って伏せない）", async () => {
    for (const v of ["0", "true", ""]) {
      expect(await render(v)).toContain("株式会社サンプルA");
    }
  });
});
