/**
 * 索引（小分けと、そのベクトル）のファイルの形と、それを使った検索（AI チャット、Issue #59）。
 *
 * 索引は、生成ファイル（index.generated.json）としてリポジトリに置く。データベースは使わない。
 * 文書・索引・コードが、同じコミットでそろう。作り直しは pnpm chat:index。
 * リポジトリに置いた索引を読むのは search-index.ts。
 */
import type { Chunk } from "./chunks";
import { chunkSearchText } from "./chunks";
import {
  SEARCH_LIMIT,
  buildKeywordIndex,
  rankItems,
  type KeywordIndex,
  type SearchMethod,
} from "./search";

/** 索引のファイルの、小分け1つ */
export type IndexFileChunk = Chunk & {
  /** 内容の指紋（chunkHash） */
  hash: string;
  /** ベクトル（32ビットの小数の列を、base64 にしたもの）。まだ作っていなければ null */
  vector: string | null;
};

/** 毎回渡す文書（全体像、プロフィール、稼働の条件）。検索では選ばず、質問のたびに渡す */
export type AlwaysDoc = {
  file: string;
  title: string;
  body: string;
  /** 文書の期限（YYYY-MM-DD）。この日を過ぎたら、AI に渡さない */
  expires?: string;
};

/** 索引のファイルの形 */
export type IndexFile = {
  note: string;
  /** 埋め込みのモデル */
  model: string;
  /** 質問文の前に付ける文 */
  queryPrefix: string;
  /** ベクトルの長さ */
  dims: number;
  /** 毎回渡す文書。受け口は、実行時に docs/ のファイルを読めないので、ここに持つ */
  always: AlwaysDoc[];
  chunks: IndexFileChunk[];
};

export type SearchIndex = {
  model: string;
  queryPrefix: string;
  always: AlwaysDoc[];
  chunks: IndexFileChunk[];
  vectors: (Float32Array | null)[];
  keywordIndex: KeywordIndex;
};

export type SearchHit = {
  chunk: Chunk;
  method: SearchMethod;
};

/** ベクトルを、ファイルに書く形（base64）にする */
export function encodeVector(vector: Float32Array): string {
  return Buffer.from(
    vector.buffer,
    vector.byteOffset,
    vector.byteLength,
  ).toString("base64");
}

/** ファイルに書いた形（base64）を、ベクトルに戻す */
export function decodeVector(encoded: string, dims: number): Float32Array {
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.byteLength !== dims * 4) {
    throw new Error(
      `ベクトルの長さが合わない（${bytes.byteLength / 4}、索引は ${dims}）`,
    );
  }
  // Buffer の中身は、4バイトの境界にそろっていないことがある。写してから読む
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Float32Array(copy.buffer);
}

/** 索引のファイルの中身を、検索できる形にする */
export function toSearchIndex(file: IndexFile): SearchIndex {
  return {
    model: file.model,
    queryPrefix: file.queryPrefix,
    always: file.always,
    chunks: file.chunks,
    vectors: file.chunks.map((chunk) =>
      chunk.vector ? decodeVector(chunk.vector, file.dims) : null,
    ),
    keywordIndex: buildKeywordIndex(file.chunks.map(chunkSearchText)),
  };
}

function toChunk(indexed: IndexFileChunk): Chunk {
  const { id, file, title, heading, lead, body, expires } = indexed;
  return {
    id,
    file,
    title,
    heading,
    lead,
    body,
    ...(expires ? { expires } : {}),
  };
}

/** 期限を過ぎていない、毎回渡す文書。today は YYYY-MM-DD（日本時間の日付） */
export function activeAlwaysDocs(
  index: SearchIndex,
  today: string,
): AlwaysDoc[] {
  return index.always.filter(
    (doc) => doc.expires === undefined || today <= doc.expires,
  );
}

/**
 * 質問に近い小分けを、上位から返す。
 * queryVector が null のときは、キーワード検索だけで選ぶ。
 * today（YYYY-MM-DD。日本時間の日付）を渡すと、期限を過ぎた文書の小分けを外す。
 */
export function search(
  index: SearchIndex,
  query: string,
  queryVector: Float32Array | null,
  { limit = SEARCH_LIMIT, today }: { limit?: number; today?: string } = {},
): SearchHit[] {
  const ranking = rankItems(
    index.keywordIndex,
    index.vectors,
    query,
    queryVector,
  );
  return ranking.order
    .map((i) => index.chunks[i])
    .filter(
      (chunk) =>
        today === undefined ||
        chunk.expires === undefined ||
        today <= chunk.expires,
    )
    .slice(0, limit)
    .map((chunk) => ({ chunk: toChunk(chunk), method: ranking.method }));
}
