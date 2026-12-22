/**
 * AI チャット（Issue #59）が根拠にする文書の、形式と読み込み。
 *
 * 文書は Markdown で、CHAT_DOCS_DIR に置く。docs/ の中で、このフォルダだけを Git で追跡する。
 * ここに置いた文書は、AI に渡す。聞き方しだいで中身が出るので、公開したものとして扱う。
 *
 * ファイルの冒頭に、次の項目を「---」で囲んで書く（1行に「項目: 値」）。
 *   題名        必須
 *   最終更新日  必須。YYYY-MM-DD
 *   毎回渡す    必須。true（質問のたびに必ず渡す）か false（検索で選ばれたときだけ渡す）
 *   期限        任意。YYYY-MM-DD。この日を過ぎたら、AI に渡さない
 *   作り方      任意。自動で作った文書の、元になったもの
 */
import fs from "node:fs";
import path from "node:path";

/** 文書の置き場（リポジトリのルートから） */
export const CHAT_DOCS_DIR = "docs/AIチャット公開文書";

/** 毎回渡す文書の、本文の合計の上限（字）。文書が増えても、1問あたりの量が増えないようにする */
export const ALWAYS_DOCS_MAX_CHARS = 8000;

export type ChatDocMeta = {
  title: string;
  /** YYYY-MM-DD */
  updated: string;
  always: boolean;
  /** YYYY-MM-DD。この日まで有効 */
  expires?: string;
  source?: string;
};

export type ChatDoc = ChatDocMeta & {
  /** フォルダの中でのファイル名 */
  file: string;
  body: string;
};

const KEYS = {
  title: "題名",
  updated: "最終更新日",
  always: "毎回渡す",
  expires: "期限",
  source: "作り方",
} as const;
const KNOWN_KEYS: string[] = Object.values(KEYS);

const FRONT_MATTER = /^---\n([\s\S]*?)\n---(?:\n|$)/;

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function unquote(value: string): string {
  const quoted =
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")));
  return quoted ? value.slice(1, -1) : value;
}

/** 文書の文字列を読む。形式が合わなければ、ファイル名つきの例外を投げる */
export function parseChatDoc(file: string, raw: string): ChatDoc {
  const fail = (message: string): never => {
    throw new Error(`${file}: ${message}`);
  };
  const text = raw.replace(/\r\n/g, "\n");
  const front = text.match(FRONT_MATTER);
  if (!front) {
    return fail("冒頭の項目（「---」で囲んだ部分）が無い");
  }

  const values = new Map<string, string>();
  for (const line of front[1].split("\n")) {
    if (line.trim() === "") continue;
    const at = line.indexOf(":");
    if (at <= 0) fail(`冒頭の項目の行を読めない（${line}）`);
    const key = line.slice(0, at).trim();
    if (!KNOWN_KEYS.includes(key)) {
      fail(`知らない項目（${key}）。使えるのは ${KNOWN_KEYS.join("、")}`);
    }
    if (values.has(key)) fail(`項目が重なっている（${key}）`);
    values.set(key, unquote(line.slice(at + 1).trim()));
  }

  const need = (key: string): string => {
    const value = values.get(key);
    if (!value) fail(`「${key}」が無い`);
    return value as string;
  };
  const title = need(KEYS.title);
  const updated = need(KEYS.updated);
  if (!isDate(updated)) {
    fail(`「${KEYS.updated}」は YYYY-MM-DD で書く（${updated}）`);
  }
  const alwaysText = need(KEYS.always);
  if (alwaysText !== "true" && alwaysText !== "false") {
    fail(`「${KEYS.always}」は true か false で書く（${alwaysText}）`);
  }
  const expires = values.get(KEYS.expires) || undefined;
  if (expires !== undefined && !isDate(expires)) {
    fail(`「${KEYS.expires}」は YYYY-MM-DD で書く（${expires}）`);
  }
  const source = values.get(KEYS.source) || undefined;

  const body = text.slice(front[0].length).trim();
  if (body === "") fail("本文が無い");
  // AI には、文字のまま渡る。リンク先の文書は付いていかない
  if (body.includes("[[")) {
    fail("Obsidian のリンク（[[…]]）は書けない");
  }

  return {
    file,
    title,
    updated,
    always: alwaysText === "true",
    expires,
    source,
    body,
  };
}

/** 冒頭の項目と本文から、文書の文字列を作る（parseChatDoc の逆） */
export function formatChatDoc(meta: ChatDocMeta, body: string): string {
  const lines = [
    `${KEYS.title}: ${meta.title}`,
    `${KEYS.updated}: ${meta.updated}`,
    `${KEYS.always}: ${meta.always}`,
  ];
  if (meta.expires) lines.push(`${KEYS.expires}: ${meta.expires}`);
  if (meta.source) lines.push(`${KEYS.source}: ${meta.source}`);
  return `---\n${lines.join("\n")}\n---\n\n${body.trim()}\n`;
}

/**
 * フォルダの文書を、ファイル名の順に、すべて読む。
 * Markdown のほかのファイルや、下の階層のフォルダがあれば、例外を投げる
 * （間違って置かれたものを、気づかないまま追跡しないため）。
 */
export function loadChatDocs(
  dir: string = path.join(process.cwd(), CHAT_DOCS_DIR),
): ChatDoc[] {
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    // .DS_Store など、OS が置くもの
    .filter((entry) => !entry.name.startsWith("."));
  const docs: ChatDoc[] = [];
  for (const entry of entries) {
    // macOS は、濁点を分けた形でファイル名を返すことがある
    const name = entry.name.normalize("NFC");
    if (!entry.isFile() || !name.endsWith(".md")) {
      throw new Error(
        `${name}: ${CHAT_DOCS_DIR} に置けるのは、Markdown（.md）のファイルだけ`,
      );
    }
    docs.push(
      parseChatDoc(name, fs.readFileSync(path.join(dir, entry.name), "utf8")),
    );
  }
  return docs.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/** 期限を過ぎているか。today は YYYY-MM-DD（日本時間の日付を渡す） */
export function isExpired(doc: ChatDoc, today: string): boolean {
  return doc.expires !== undefined && today > doc.expires;
}

/** AI に渡してよい文書（期限を過ぎていないもの） */
export function activeChatDocs(docs: ChatDoc[], today: string): ChatDoc[] {
  return docs.filter((doc) => !isExpired(doc, today));
}
