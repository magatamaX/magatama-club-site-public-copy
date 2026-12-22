/**
 * React が出力した HTML（renderToStaticMarkup の結果）を、木の形に読み取る。
 *
 * 職務経歴書のページから AI チャット用の文書を作るために使う（lib/chat/from-skill-sheet.ts）。
 * ブラウザの HTML 全般を読むためのものではない。React の出力は、タグが必ず閉じていて、
 * 属性の値が二重引用符で囲まれ、本文の「<」「&」が文字参照になっている。その形だけを読む。
 * 読めない形に出会ったら、黙って飛ばさずに例外を投げる。
 */

export type HtmlNode = {
  tag: string;
  attrs: Record<string, string>;
  children: HtmlChild[];
};
export type HtmlChild = HtmlNode | string;

/** 閉じタグを持たない要素 */
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

/** 文字参照（&amp; や &#x27; など）を、元の文字に戻す */
export function decodeEntities(text: string): string {
  return text.replace(
    /&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
    (all, code: string) => {
      if (code.startsWith("#")) {
        const hex = code[1] === "x" || code[1] === "X";
        const point = parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10);
        return String.fromCodePoint(point);
      }
      const hit = NAMED_ENTITIES[code];
      if (hit === undefined) throw new Error(`知らない文字参照: ${all}`);
      return hit;
    },
  );
}

// コメント ｜ 閉じタグ ｜ 開きタグ（属性つき。末尾の / は自己終了）｜ 本文
const TOKEN =
  /<!--[\s\S]*?-->|<\/([A-Za-z][\w:-]*)\s*>|<([A-Za-z][\w:-]*)((?:\s+[^\s"'<>/=]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/y;
const ATTR = /([^\s"'<>/=]+)(?:="([^"]*)")?/g;

/** HTML の文字列を木にする。根は、タグ名が "#root" の入れ物 */
export function parseHtml(html: string): HtmlNode {
  const root: HtmlNode = { tag: "#root", attrs: {}, children: [] };
  const stack: HtmlNode[] = [root];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < html.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(html);
    if (!m) {
      throw new Error(
        `HTML を読めない（${at}文字目）: ${html.slice(at, at + 60)}`,
      );
    }
    const [token, closeTag, openTag, attrText, selfClose, text] = m;
    const parent = stack[stack.length - 1];
    if (text !== undefined) {
      parent.children.push(decodeEntities(text));
    } else if (openTag !== undefined) {
      const attrs: Record<string, string> = {};
      for (const a of attrText.matchAll(ATTR)) {
        attrs[a[1]] = decodeEntities(a[2] ?? "");
      }
      const node: HtmlNode = { tag: openTag, attrs, children: [] };
      parent.children.push(node);
      if (!selfClose && !VOID_TAGS.has(openTag)) stack.push(node);
    } else if (closeTag !== undefined) {
      if (stack.length === 1 || parent.tag !== closeTag) {
        throw new Error(
          `閉じタグが合わない（${at}文字目）: ${token}（開いているのは <${parent.tag}>）`,
        );
      }
      stack.pop();
    }
    // コメントは捨てる
  }
  if (stack.length !== 1) {
    throw new Error(`閉じていないタグがある: <${stack[stack.length - 1].tag}>`);
  }
  return root;
}

export function isNode(child: HtmlChild): child is HtmlNode {
  return typeof child !== "string";
}

export function hasClass(node: HtmlNode, name: string): boolean {
  return (node.attrs.class ?? "").split(/\s+/).includes(name);
}

/** 自分を含む子孫から、条件に合う要素を、文書の順に集める */
export function findAll(
  node: HtmlNode,
  test: (node: HtmlNode) => boolean,
): HtmlNode[] {
  const out: HtmlNode[] = [];
  const walk = (n: HtmlNode) => {
    if (test(n)) out.push(n);
    for (const child of n.children) if (isNode(child)) walk(child);
  };
  walk(node);
  return out;
}

/** 直下の子の要素だけ */
export function childNodes(node: HtmlNode): HtmlNode[] {
  return node.children.filter(isNode);
}

/**
 * 要素の中の文字を、つなげて返す。連続した空白は1つにまとめ、前後の空白は落とす。
 * skip に合う子孫は読み飛ばす。
 */
export function textOf(
  node: HtmlNode,
  skip?: (node: HtmlNode) => boolean,
): string {
  const parts: string[] = [];
  const walk = (n: HtmlNode) => {
    for (const child of n.children) {
      if (!isNode(child)) parts.push(child);
      else if (child.tag === "br") parts.push(" ");
      else if (!skip?.(child)) walk(child);
    }
  };
  walk(node);
  return parts.join("").replace(/\s+/g, " ").trim();
}
