/**
 * 文書の小分け（AI チャット、Issue #59）。
 *
 * 検索で選ぶ単位。文書を「## 見出し」ごとに分ける。案件は、1件が1つになる。
 * 毎回渡す文書（全体像、プロフィール、稼働の条件）は、検索の結果に関係なく渡すので、小分けにしない。
 */
import { createHash } from "node:crypto";
import type { ChatDoc } from "./docs";

/** 小分け1つの本文の上限（字）。超えたら、文書の側で見出しを分ける（テストで検査する） */
export const CHUNK_MAX_CHARS = 2000;

export type Chunk = {
  /** 「ファイル名#見出し」。見出しの無い文書は、ファイル名 */
  id: string;
  file: string;
  /** 文書の題名 */
  title: string;
  /** 「## 」の見出し。見出しの無い文書は、空 */
  heading: string;
  /** 文書の冒頭の、最初の見出しより前に書いた文（番号の読み方など）。AI には、どの小分けにも添えて渡す */
  lead: string;
  body: string;
  /** 文書の期限（YYYY-MM-DD）。この日を過ぎたら、AI に渡さない */
  expires?: string;
};

/** 文書1つを、見出しごとの小分けにする */
export function chunkDoc(doc: ChatDoc): Chunk[] {
  const sections: { heading: string; lines: string[] }[] = [
    { heading: "", lines: [] },
  ];
  for (const line of doc.body.split("\n")) {
    const heading = line.match(/^## +(.+?)\s*$/);
    if (heading) sections.push({ heading: heading[1], lines: [] });
    else sections[sections.length - 1].lines.push(line);
  }

  const base = {
    file: doc.file,
    title: doc.title,
    ...(doc.expires ? { expires: doc.expires } : {}),
  };
  const lead = sections[0].lines.join("\n").trim();
  const rest = sections.slice(1);
  if (rest.length === 0) {
    return [{ ...base, id: doc.file, heading: "", lead: "", body: lead }];
  }

  const seen = new Set<string>();
  return rest.map(({ heading, lines }) => {
    const body = lines.join("\n").trim();
    if (body === "") {
      throw new Error(`${doc.file}: 見出し「${heading}」に本文が無い`);
    }
    if (seen.has(heading)) {
      throw new Error(`${doc.file}: 見出し「${heading}」が重なっている`);
    }
    seen.add(heading);
    return { ...base, id: `${doc.file}#${heading}`, heading, lead, body };
  });
}

/** 検索の対象になる文書（毎回渡さないもの）を、すべて小分けにする */
export function chunkDocs(docs: ChatDoc[]): Chunk[] {
  return docs.filter((doc) => !doc.always).flatMap(chunkDoc);
}

/**
 * 検索に使う文字列。題名と見出しを添えて、どの文書のどの部分かが、それだけで分かるようにする。
 * 冒頭の文（lead）は、どの小分けにも同じものが付くので、検索には使わない。
 */
export function chunkSearchText(chunk: Chunk): string {
  const head = chunk.heading ? `${chunk.title}｜${chunk.heading}` : chunk.title;
  return `${head}\n\n${chunk.body}`;
}

/** 内容の指紋。文書を直したのに索引を作り直していないことを、テストで見つけるために使う */
export function chunkHash(chunk: Chunk): string {
  const parts = [
    chunk.id,
    chunk.title,
    chunk.heading,
    chunk.lead,
    chunk.body,
    chunk.expires ?? "",
  ];
  return createHash("sha256")
    .update(JSON.stringify(parts))
    .digest("hex")
    .slice(0, 16);
}
