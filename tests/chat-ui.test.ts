import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import HomeLayout from "@/app/(home)/layout";
import { ChatLauncher } from "@/components/chat-launcher";
import { ChatPanel } from "@/components/chat-panel";
import { getChatSiteKey } from "@/lib/chat/config";
import { QUESTION_MAX_CHARS } from "@/lib/chat/validate";

/**
 * AI チャットの画面（右下のアイコンと、開いた枠）。
 * ブラウザは使わず、最初に描かれる HTML だけを確かめる（開閉や送信の動きは、ここでは見ない）。
 */

const CHAT_ENV = [
  "TURNSTILE_SECRET_KEY",
  "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
  "ANTHROPIC_API_KEY",
  "CHAT_MOCK",
];

function stubChatEnv(values: Record<string, string>) {
  for (const name of CHAT_ENV) vi.stubEnv(name, values[name] ?? "");
}

function renderLayout(): string {
  return renderToStaticMarkup(
    HomeLayout({ children: createElement("main", null, "本文") }),
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("チャットを出すかどうか", () => {
  it("受け口の設定と、Turnstile のサイトキーがそろっているときだけ出す", () => {
    expect(getChatSiteKey({})).toBeNull();
    // 受け口が動かない（API キーが無い）
    expect(
      getChatSiteKey({
        TURNSTILE_SECRET_KEY: "s",
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site",
      }),
    ).toBeNull();
    // サイトキーが無い
    expect(
      getChatSiteKey({ TURNSTILE_SECRET_KEY: "s", ANTHROPIC_API_KEY: "k" }),
    ).toBeNull();
    expect(
      getChatSiteKey({
        TURNSTILE_SECRET_KEY: "s",
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site",
        ANTHROPIC_API_KEY: "k",
      }),
    ).toBe("site");
    // 確認用のモードは、API キーが無くても出す
    expect(
      getChatSiteKey({
        TURNSTILE_SECRET_KEY: "s",
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site",
        CHAT_MOCK: "1",
      }),
    ).toBe("site");
  });

  it("設定が無いとき、公開ページのレイアウトに、チャットは出ない", () => {
    stubChatEnv({});
    const html = renderLayout();
    expect(html).toContain("本文");
    expect(html).not.toContain("chat-panel");
    expect(html).not.toContain("質問する");
  });

  it("設定がそろうと、レイアウトに右下のアイコンが出る", () => {
    stubChatEnv({
      TURNSTILE_SECRET_KEY: "s",
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site",
      CHAT_MOCK: "1",
    });
    const html = renderLayout();
    expect(html).toContain('aria-controls="chat-panel"');
    // 秘密の値は、画面に渡さない
    expect(html).not.toContain('"s"');
  });
});

describe("右下のアイコン（閉じた状態）", () => {
  const html = renderToStaticMarkup(
    createElement(ChatLauncher, { siteKey: "site" }),
  );

  it("押せるボタンで、読み上げ用の名前と、開閉の状態が付いている", () => {
    expect(html).toMatch(
      /<button[^>]*aria-label="経歴について AI に質問する"[^>]*>/,
    );
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="chat-panel"');
  });

  it("枠は閉じていて、操作も読み上げもできない", () => {
    expect(html).toMatch(/<div[^>]*id="chat-panel"[^>]*inert=""[^>]*>/);
    expect(html).toMatch(/<div[^>]*id="chat-panel"[^>]*scale-0[^>]*>/);
  });

  it("枠の中身は、開くまで作らない（Turnstile も、入力欄も無い）", () => {
    expect(html).toMatch(/<div[^>]*id="chat-panel"[^>]*><\/div>/);
    expect(html).not.toContain("textarea");
    expect(html).not.toContain("challenges.cloudflare.com");
  });

  it("印刷には出さない", () => {
    expect(html.match(/print:hidden/g)?.length).toBe(2);
  });
});

describe("開いた枠の中身", () => {
  const html = renderToStaticMarkup(
    createElement(ChatPanel, {
      siteKey: "site",
      open: true,
      onClose: () => {},
    }),
  );

  it("見出し、閉じるボタン、入力欄、送信ボタンがある", () => {
    expect(html).toContain("経歴について質問する");
    expect(html).toMatch(/<button[^>]*aria-label="閉じる"[^>]*>/);
    expect(html).toMatch(/<label[^>]*for="chat-question"[^>]*>質問<\/label>/);
    expect(html).toMatch(/<textarea[^>]*id="chat-question"[^>]*>/);
    // 質問が空で、送信元の確認も済んでいないので、送信は押せない
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""[^>]*>/);
  });

  it("質問の例が3つある（どれも、上限の字数に収まる）", () => {
    const examples = [
      ...html.matchAll(
        /<li><button type="button"[^>]*>([^<]+)<\/button><\/li>/g,
      ),
    ].map((found) => found[1]);
    expect(examples).toHaveLength(3);
    for (const example of examples) {
      expect([...example].length).toBeLessThanOrEqual(QUESTION_MAX_CHARS);
    }
  });

  it("注意書きが2つある（誤りを含みうること、外部のサービスに送られること）", () => {
    expect(html).toContain("誤りを含むことがあります");
    expect(html).toContain(
      "外部の AI サービス（Anthropic、Cloudflare）に送られます",
    );
    expect(html).toContain("個人情報や秘密の情報は、書かないでください");
    expect(html).toMatch(
      /<a[^>]*href="\/contact"[^>]*>お問い合わせフォーム<\/a>/,
    );
  });

  it("読み上げソフトに答えを伝える欄がある", () => {
    expect(html).toMatch(/<p[^>]*role="status"[^>]*aria-live="polite"[^>]*>/);
  });
});
