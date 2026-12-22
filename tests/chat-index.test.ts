import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BIRTH_LABEL, REAL_NAMES } from "@/app/(sheet)/skill-sheet/mask";
import {
  alwaysDocs,
  buildIndexFile,
  serializeIndexFile,
} from "@/lib/chat/build-index";
import {
  CHUNK_MAX_CHARS,
  chunkDoc,
  chunkDocs,
  chunkHash,
  chunkSearchText,
} from "@/lib/chat/chunks";
import { CHAT_DOCS_DIR, loadChatDocs, parseChatDoc } from "@/lib/chat/docs";
import {
  EMBED_MODEL,
  EMBED_QUERY_PREFIX,
  embedTexts,
  getEmbedConfig,
} from "@/lib/chat/embed";
import {
  decodeVector,
  encodeVector,
  type IndexFile,
} from "@/lib/chat/index-file";

const DOCS_DIR = path.join(process.cwd(), CHAT_DOCS_DIR);
const INDEX_FILE = path.join(process.cwd(), "lib/chat/index.generated.json");

/** `pnpm chat:index` のとき。索引を、比べる代わりに作り直す */
const WRITE = process.env.CHAT_INDEX_WRITE === "1";

/** 本人の氏名は、公開トップにも出している。文書に入れてよい */
const OWN_NAME = ["日崎", "Hizaki"];
/** 生年月日を書いてよい文書 */
const BIRTHDATE_ALLOWED_IN = ["プロフィール.md"];

const readIndexFile = (): IndexFile =>
  JSON.parse(fs.readFileSync(INDEX_FILE, "utf8")) as IndexFile;

const doc = (body: string, extra = "") =>
  parseChatDoc(
    "a.md",
    `---\n題名: 文書の題\n最終更新日: 2026-12-01\n毎回渡す: false\n${extra}---\n\n${body}\n`,
  );

describe("文書の小分け", () => {
  it("「## 見出し」ごとに分ける。「### 見出し」では分けない", () => {
    const chunks = chunkDoc(
      doc("## 一つ目\n\n本文A\n\n### 細目\n\n本文B\n\n## 二つ目\n\n本文C"),
    );
    expect(chunks.map((chunk) => chunk.id)).toEqual([
      "a.md#一つ目",
      "a.md#二つ目",
    ]);
    expect(chunks[0].body).toBe("本文A\n\n### 細目\n\n本文B");
    expect(chunks[1]).toEqual({
      id: "a.md#二つ目",
      file: "a.md",
      title: "文書の題",
      heading: "二つ目",
      lead: "",
      body: "本文C",
    });
  });

  it("最初の見出しより前の文は、どの小分けにも添える（検索には使わない）", () => {
    const chunks = chunkDoc(
      doc("番号の読み方\n\n## 一\n\n本文A\n\n## 二\n\n本文B"),
    );
    expect(chunks.map((chunk) => chunk.lead)).toEqual([
      "番号の読み方",
      "番号の読み方",
    ]);
    expect(chunkSearchText(chunks[0])).toBe("文書の題｜一\n\n本文A");
  });

  it("見出しの無い文書は、全体で1つ", () => {
    const chunks = chunkDoc(doc("本文だけ"));
    expect(chunks).toEqual([
      {
        id: "a.md",
        file: "a.md",
        title: "文書の題",
        heading: "",
        lead: "",
        body: "本文だけ",
      },
    ]);
    expect(chunkSearchText(chunks[0])).toBe("文書の題\n\n本文だけ");
  });

  it("文書の期限を、小分けに引き継ぐ", () => {
    const chunks = chunkDoc(doc("## 一\n\n本文", "期限: 2027-02-05\n"));
    expect(chunks[0].expires).toBe("2027-02-05");
  });

  it("見出しの重なりと、本文の無い見出しは、例外にする", () => {
    expect(() => chunkDoc(doc("## 一\n\n本文\n\n## 一\n\n本文"))).toThrow(
      "重なっている",
    );
    expect(() => chunkDoc(doc("## 一\n\n## 二\n\n本文"))).toThrow("本文が無い");
  });

  it("毎回渡す文書は、小分けにしない", () => {
    const always = parseChatDoc(
      "b.md",
      "---\n題名: 全体\n最終更新日: 2026-12-01\n毎回渡す: true\n---\n\n## 一\n\n本文\n",
    );
    expect(chunkDocs([always, doc("## 二\n\n本文")]).map((c) => c.id)).toEqual([
      "a.md#二",
    ]);
  });

  it("内容が変わると、指紋が変わる", () => {
    const [chunk] = chunkDoc(doc("前書き\n\n## 一\n\n本文"));
    const hash = chunkHash(chunk);
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    expect(chunkHash({ ...chunk })).toBe(hash);
    expect(chunkHash({ ...chunk, body: "本文。" })).not.toBe(hash);
    expect(chunkHash({ ...chunk, lead: "" })).not.toBe(hash);
    expect(chunkHash({ ...chunk, title: "別の題" })).not.toBe(hash);
    expect(chunkHash({ ...chunk, expires: "2027-02-05" })).not.toBe(hash);
  });
});

describe("索引を作る", () => {
  const chunks = chunkDoc(doc("## 一\n\n本文A\n\n## 二\n\n本文B"));
  const model = { name: "model-a", queryPrefix: "" };
  const fake = (calls: string[][]) => async (texts: string[]) => {
    calls.push(texts);
    return texts.map((text) => Float32Array.from([text.length, 1]));
  };

  it("小分けごとに、指紋とベクトルを持つ", async () => {
    const calls: string[][] = [];
    const { file, embedded } = await buildIndexFile(
      chunks,
      null,
      model,
      fake(calls),
    );
    expect(embedded).toBe(2);
    expect(calls).toEqual([chunks.map(chunkSearchText)]);
    expect(file.model).toBe("model-a");
    expect(file.dims).toBe(2);
    expect(file.chunks.map((chunk) => chunk.hash)).toEqual(
      chunks.map(chunkHash),
    );
    expect([...decodeVector(file.chunks[0].vector as string, 2)]).toEqual([
      chunkSearchText(chunks[0]).length,
      1,
    ]);
    expect(serializeIndexFile(file).endsWith("}\n")).toBe(true);
  });

  it("前の索引にある、同じ内容の小分けは、埋め込みをやり直さない", async () => {
    const first = await buildIndexFile(chunks, null, model, fake([]));
    const changed = [chunks[0], { ...chunks[1], body: "本文B を直した" }];
    const calls: string[][] = [];
    const second = await buildIndexFile(
      changed,
      first.file,
      model,
      fake(calls),
    );
    expect(second.embedded).toBe(1);
    expect(calls).toEqual([[chunkSearchText(changed[1])]]);
    expect(second.file.chunks[0].vector).toBe(first.file.chunks[0].vector);
    expect(second.file.chunks[1].vector).not.toBe(first.file.chunks[1].vector);
  });

  it("モデルを替えたら、すべてやり直す", async () => {
    const first = await buildIndexFile(chunks, null, model, fake([]));
    const second = await buildIndexFile(
      chunks,
      first.file,
      { name: "model-b", queryPrefix: "" },
      fake([]),
    );
    expect(second.embedded).toBe(2);
    expect(second.file.model).toBe("model-b");
  });

  it("返ってきたベクトルの数や長さが合わなければ、例外にする", async () => {
    await expect(
      buildIndexFile(chunks, null, model, async () => [Float32Array.from([1])]),
    ).rejects.toThrow("数が合わない");
    await expect(
      buildIndexFile(chunks, null, model, async () => [
        Float32Array.from([1]),
        Float32Array.from([1, 2]),
      ]),
    ).rejects.toThrow("そろっていない");
  });
});

describe.skipIf(!WRITE)("索引を作り直す（pnpm chat:index）", () => {
  it("いまの文書から索引を作って、書き出す", async () => {
    if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
    const config = getEmbedConfig();
    if (!config) {
      throw new Error(
        "CLOUDFLARE_ACCOUNT_ID と CLOUDFLARE_AI_API_TOKEN が要る（.env.local）",
      );
    }
    const docs = loadChatDocs(DOCS_DIR);
    const chunks = chunkDocs(docs);
    const previous = fs.existsSync(INDEX_FILE) ? readIndexFile() : null;
    const { file, embedded } = await buildIndexFile(
      chunks,
      previous,
      { name: EMBED_MODEL, queryPrefix: EMBED_QUERY_PREFIX },
      (texts) => embedTexts(texts, config),
      alwaysDocs(docs),
    );
    const next = serializeIndexFile(file);
    // 中身が同じなら、書き直さない（ほかのテストが、同じときに読んでいることがある）
    if (
      !fs.existsSync(INDEX_FILE) ||
      fs.readFileSync(INDEX_FILE, "utf8") !== next
    ) {
      fs.writeFileSync(INDEX_FILE, next);
    }
    console.log(
      `索引: 小分け ${file.chunks.length}個（埋め込みをやり直したもの ${embedded}個）、${file.model}、${file.dims}次元`,
    );
  }, 120_000);
});

describe.skipIf(WRITE)("リポジトリに置いた索引", () => {
  const REBUILD =
    "文書を直したあとは、pnpm chat:index で索引を作り直してコミットする";

  it("いまの文書から作った小分けと、合っている", () => {
    const chunks = chunkDocs(loadChatDocs(DOCS_DIR));
    const file = readIndexFile();
    expect(
      file.chunks.map((chunk) => chunk.id),
      `索引の小分けが、いまの文書と合わない。${REBUILD}`,
    ).toEqual(chunks.map((chunk) => chunk.id));
    expect(
      file.chunks.map((chunk) => chunk.hash),
      `索引の指紋が、いまの文書と合わない。${REBUILD}`,
    ).toEqual(chunks.map(chunkHash));
    // 索引に入っている本文そのものも、文書と同じ
    expect(
      file.chunks.map((indexed) => {
        const chunk: Record<string, unknown> = { ...indexed };
        delete chunk.hash;
        delete chunk.vector;
        return chunk;
      }),
    ).toEqual(chunks);
  });

  it("毎回渡す文書が、いまの文書と同じ内容で入っている", () => {
    const docs = loadChatDocs(DOCS_DIR);
    expect(
      readIndexFile().always,
      `毎回渡す文書が、いまの文書と合わない。${REBUILD}`,
    ).toEqual(alwaysDocs(docs));
    expect(readIndexFile().always.length).toBeGreaterThan(0);
  });

  it("毎回渡す文書の小分けは、入っていない", () => {
    const always = loadChatDocs(DOCS_DIR)
      .filter((d) => d.always)
      .map((d) => d.file);
    expect(always.length).toBeGreaterThan(0);
    for (const chunk of readIndexFile().chunks) {
      expect(always).not.toContain(chunk.file);
    }
  });

  it("どの小分けも、大きさの上限に収まっている", () => {
    for (const chunk of readIndexFile().chunks) {
      expect(
        chunk.body.length,
        `${chunk.id} が大きい。文書の側で、見出しを分ける`,
      ).toBeLessThanOrEqual(CHUNK_MAX_CHARS);
    }
  });

  it("どの小分けにも、決めたモデルのベクトルがある", () => {
    const file = readIndexFile();
    expect(file.model, `モデルが違う。${REBUILD}`).toBe(EMBED_MODEL);
    expect(file.queryPrefix).toBe(EMBED_QUERY_PREFIX);
    expect(file.dims).toBeGreaterThan(0);
    for (const chunk of file.chunks) {
      expect(chunk.vector, `${chunk.id} にベクトルが無い`).not.toBeNull();
      const vector = decodeVector(chunk.vector as string, file.dims);
      expect(vector.every((value) => Number.isFinite(value))).toBe(true);
      expect(encodeVector(vector)).toBe(chunk.vector);
    }
  });

  it("顧客と製品の実名が入っていない（本人の氏名は除く。生年月日は、決めた文書だけ）", () => {
    // ベクトル（base64）は、文字の並びが偶然当たることがあるので、本文の項目だけを見る
    const file = readIndexFile();
    const texts: [string, string][] = [
      ...file.chunks.map((chunk): [string, string] => [
        chunk.file,
        [chunk.id, chunk.title, chunk.heading, chunk.lead, chunk.body].join(
          "\n",
        ),
      ]),
      ...file.always.map((doc): [string, string] => [
        doc.file,
        [doc.file, doc.title, doc.body].join("\n"),
      ]),
    ];
    for (const [name, text] of texts) {
      const leaked = REAL_NAMES.filter(
        (term) =>
          !OWN_NAME.includes(term) &&
          !(term === BIRTH_LABEL && BIRTHDATE_ALLOWED_IN.includes(name)) &&
          text.includes(term),
      );
      expect(leaked, `${name} に実名がある`).toEqual([]);
    }
  });

  it("受け口が読む索引（search-index.ts）は、同じファイル", async () => {
    // 索引を作り直すとき（ファイルがまだ無いことがある）に読み込まないよう、ここで読む
    const { loadSearchIndex } = await import("@/lib/chat/search-index");
    const index = loadSearchIndex();
    const file = readIndexFile();
    expect(index.model).toBe(file.model);
    expect(index.chunks).toEqual(file.chunks);
    expect(index.vectors.length).toBe(file.chunks.length);
  });
});
