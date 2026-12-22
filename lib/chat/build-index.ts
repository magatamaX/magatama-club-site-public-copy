/**
 * 索引を作る（AI チャット、Issue #59）。pnpm chat:index から使う。
 *
 * 前の索引に、同じモデルで作った同じ内容の小分けがあれば、そのベクトルを使い回す。
 * 直した小分けだけを埋め込みの API に送るので、直していない小分けのベクトルは変わらない。
 */
import { chunkHash, chunkSearchText, type Chunk } from "./chunks";
import type { ChatDoc } from "./docs";
import {
  encodeVector,
  type AlwaysDoc,
  type IndexFile,
  type IndexFileChunk,
} from "./index-file";

const NOTE =
  "AI チャットの索引と、毎回渡す文書。自動で作るファイル。手で直さない（pnpm chat:index で作り直す）";

/** 毎回渡す文書を、索引のファイルに入れる形にする */
export function alwaysDocs(docs: ChatDoc[]): AlwaysDoc[] {
  return docs
    .filter((doc) => doc.always)
    .map((doc) => ({
      file: doc.file,
      title: doc.title,
      body: doc.body,
      ...(doc.expires ? { expires: doc.expires } : {}),
    }));
}

export type BuildResult = {
  file: IndexFile;
  /** 埋め込みの API に送った小分けの数 */
  embedded: number;
};

export async function buildIndexFile(
  chunks: Chunk[],
  previous: IndexFile | null,
  model: { name: string; queryPrefix: string },
  embed: (texts: string[]) => Promise<Float32Array[]>,
  always: AlwaysDoc[] = [],
): Promise<BuildResult> {
  const reusable = new Map<string, string>();
  if (previous && previous.model === model.name) {
    for (const chunk of previous.chunks) {
      if (chunk.vector) reusable.set(chunk.hash, chunk.vector);
    }
  }

  const hashes = chunks.map(chunkHash);
  const missing = chunks
    .map((chunk, i) => ({ chunk, i }))
    .filter(({ i }) => !reusable.has(hashes[i]));
  const fresh =
    missing.length > 0
      ? await embed(missing.map(({ chunk }) => chunkSearchText(chunk)))
      : [];
  if (fresh.length !== missing.length) {
    throw new Error(
      `埋め込みの数が合わない（送った ${missing.length}、返ってきた ${fresh.length}）`,
    );
  }
  const created = new Map(
    missing.map(({ i }, n) => [hashes[i], encodeVector(fresh[n])]),
  );

  const indexed: IndexFileChunk[] = chunks.map((chunk, i) => ({
    ...chunk,
    hash: hashes[i],
    vector: reusable.get(hashes[i]) ?? created.get(hashes[i]) ?? null,
  }));
  const lengths = new Set(
    indexed.map((chunk) =>
      chunk.vector ? Buffer.from(chunk.vector, "base64").byteLength / 4 : 0,
    ),
  );
  if (lengths.size !== 1 || lengths.has(0)) {
    throw new Error(
      `ベクトルの長さがそろっていない（${[...lengths].join("、")}）`,
    );
  }

  return {
    file: {
      note: NOTE,
      model: model.name,
      queryPrefix: model.queryPrefix,
      dims: [...lengths][0],
      always,
      chunks: indexed,
    },
    embedded: missing.length,
  };
}

/** 索引のファイルに書く文字列 */
export function serializeIndexFile(file: IndexFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}
