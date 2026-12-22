import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EMBED_MODEL,
  embedQuery,
  embedTexts,
  getEmbedConfig,
} from "@/lib/chat/embed";
import {
  decodeVector,
  encodeVector,
  search,
  toSearchIndex,
  type IndexFile,
} from "@/lib/chat/index-file";
import {
  SEARCH_LIMIT,
  buildKeywordIndex,
  cosine,
  fuseRanks,
  keywordScores,
  mergeRanks,
  rankItems,
  tokenize,
} from "@/lib/chat/search";

afterEach(() => {
  vi.unstubAllGlobals();
});

const vec = (...values: number[]) => Float32Array.from(values);

describe("検索の単位に分ける", () => {
  it("英数字は語のまま。大文字と小文字、全角と半角を区別しない", () => {
    expect(tokenize("Next.js と ＲＥＡＣＴ Native")).toEqual([
      "next",
      "js",
      "react",
      "native",
    ]);
  });

  it("1字の英数字は数えない", () => {
    expect(tokenize("a S3 x 5")).toEqual(["s3"]);
  });

  it("日本語は2字ずつに区切る。ひらがなだけの2字は数えない", () => {
    expect(tokenize("帳票を作りました")).toEqual([
      "帳票",
      "票を",
      "を作",
      "作り",
    ]);
    expect(tokenize("テスト")).toEqual(["テス", "スト"]);
  });

  it("1字だけの語は、ひらがなでなければ数える", () => {
    expect(tokenize("杭 と 図")).toEqual(["杭", "図"]);
  });

  it("記号や空白では、つながない", () => {
    expect(tokenize("設計・実装（基盤）")).toEqual(["設計", "実装", "基盤"]);
  });
});

describe("キーワード検索", () => {
  const texts = [
    "帳票のPDFを生成する基盤を実装した",
    "React Native でモバイルアプリを開発した",
    "React で管理画面を開発した。帳票の一覧もある",
  ];
  const index = buildKeywordIndex(texts);

  it("質問の語を含む小分けに点が付き、含まない小分けは 0", () => {
    const scores = keywordScores(index, "PDFの生成");
    expect(scores[0]).toBeGreaterThan(0);
    expect(scores[1]).toBe(0);
    expect(scores[2]).toBe(0);
  });

  it("めずらしい語（1つの小分けにしか無い語）のほうが、点が高い", () => {
    // native は1つ、react は2つの小分けにある
    const native = keywordScores(index, "native")[1];
    const react = keywordScores(index, "react")[1];
    expect(native).toBeGreaterThan(react);
  });

  it("質問に同じ語が何度あっても、1回分として数える", () => {
    expect(keywordScores(index, "React React React")).toEqual(
      keywordScores(index, "React"),
    );
  });

  it("どの小分けにも無い語だけの質問は、すべて 0", () => {
    expect(keywordScores(index, "How can I contact you?")).toEqual([0, 0, 0]);
  });
});

describe("ベクトルの近さ", () => {
  it("向きが同じなら 1、直角なら 0。長さには左右されない", () => {
    expect(cosine(vec(1, 0), vec(5, 0))).toBeCloseTo(1);
    expect(cosine(vec(1, 0), vec(0, 3))).toBeCloseTo(0);
    expect(cosine(vec(1, 1), vec(-1, -1))).toBeCloseTo(-1);
  });

  it("長さが 0 のベクトルは 0。長さの違うベクトルは例外", () => {
    expect(cosine(vec(0, 0), vec(1, 0))).toBe(0);
    expect(() => cosine(vec(1, 0), vec(1, 0, 0))).toThrow("長さ");
  });
});

describe("順位の合成", () => {
  it("順位の逆数を足して、合計の高い順に並べる（RRF）", () => {
    // 0 は 1番と3番、1 は 2番と2番、3 は 4番と1番、2 は 3番と4番
    expect(
      fuseRanks([
        [0, 1, 2, 3],
        [3, 1, 0, 2],
      ]),
    ).toEqual([0, 1, 3, 2]);
  });

  it("片方の順位にしか無いものも、結果に入る", () => {
    expect(fuseRanks([[3], [1, 2]])).toEqual([1, 3, 2]);
  });

  it("それぞれの方法の上位2件は、合成の順位に関係なく、先頭に入る", () => {
    // 9 は、1つ目の方法で1番、2つ目の方法には無い。RRF だけだと、両方に出る 0〜5 より下になる
    const a = [9, 0, 1, 2, 3, 4, 5];
    const b = [5, 4, 3, 2, 1, 0];
    expect(fuseRanks([a, b]).indexOf(9)).toBeGreaterThanOrEqual(SEARCH_LIMIT);
    const merged = mergeRanks([a, b]);
    expect(merged.slice(0, 4)).toEqual([9, 5, 0, 4]);
    expect([...merged].sort()).toEqual([0, 1, 2, 3, 4, 5, 9]);
  });
});

describe("小分けを並べる", () => {
  const texts = ["帳票のPDFを生成", "モバイルアプリを開発", "管理画面を開発"];
  const keywordIndex = buildKeywordIndex(texts);
  const vectors = [vec(1, 0, 0), vec(0, 1, 0), vec(0, 0, 1)];

  it("ベクトルがあれば、2つの方法を合わせる", () => {
    const ranking = rankItems(keywordIndex, vectors, "PDF", vec(0.9, 0.1, 0));
    expect(ranking.method).toBe("hybrid");
    expect(ranking.order[0]).toBe(0);
    expect(ranking.keywordOrder).toEqual([0]);
    expect(ranking.vectorOrder).toEqual([0, 1, 2]);
  });

  it("質問のベクトルが無ければ、キーワード検索だけで並べる", () => {
    const ranking = rankItems(keywordIndex, vectors, "開発", null);
    expect(ranking.method).toBe("keyword");
    // どちらも「開発」を1回含む。短い小分けのほうが、点が高い
    expect(ranking.order).toEqual([2, 1]);
  });

  it("小分けにベクトルが無いときも、キーワード検索だけで並べる", () => {
    const ranking = rankItems(
      keywordIndex,
      [null, null, null],
      "開発",
      vec(1, 0, 0),
    );
    expect(ranking.method).toBe("keyword");
  });

  it("同じ言葉が1つも無い質問（ほかの言語など）は、ベクトルだけで並べる", () => {
    const ranking = rankItems(
      keywordIndex,
      vectors,
      "mobile app",
      vec(0, 1, 0.2),
    );
    expect(ranking.method).toBe("vector");
    expect(ranking.order).toEqual([1, 2, 0]);
  });
});

describe("索引を使った検索", () => {
  const chunk = (id: string, body: string, expires?: string) => ({
    id,
    file: "a.md",
    title: "文書",
    heading: id,
    lead: "",
    body,
    ...(expires ? { expires } : {}),
    hash: id,
    vector: null,
  });
  const file: IndexFile = {
    note: "",
    model: EMBED_MODEL,
    queryPrefix: "",
    dims: 2,
    always: [],
    chunks: [
      chunk("一", "帳票のPDFを生成する"),
      chunk("二", "帳票の一覧を表示する", "2027-02-05"),
      chunk("三", "モバイルアプリを開発する"),
    ],
  };
  const index = toSearchIndex(file);

  it("質問に近い小分けを返す。索引だけに要る項目（指紋、ベクトル）は付けない", () => {
    const hits = search(index, "帳票", null);
    expect(hits.map((hit) => hit.chunk.heading).sort()).toEqual(["一", "二"]);
    expect(hits[0].method).toBe("keyword");
    expect(Object.keys(hits[0].chunk).sort()).toEqual(
      ["body", "file", "heading", "id", "lead", "title"].sort(),
    );
  });

  it("件数の上限で切る", () => {
    expect(search(index, "帳票", null, { limit: 1 }).length).toBe(1);
  });

  it("期限を過ぎた文書の小分けは返さない（期限の日までは返す）", () => {
    const names = (today: string) =>
      search(index, "帳票", null, { today }).map((hit) => hit.chunk.heading);
    expect(names("2027-02-05").sort()).toEqual(["一", "二"]);
    expect(names("2027-02-06")).toEqual(["一"]);
  });

  it("ベクトルを base64 にして、元に戻せる", () => {
    const vector = vec(0.25, -1.5, 3);
    expect([...decodeVector(encodeVector(vector), 3)]).toEqual([0.25, -1.5, 3]);
    expect(() => decodeVector(encodeVector(vector), 4)).toThrow("長さ");
  });
});

describe("埋め込みの API", () => {
  const config = { accountId: "account", token: "secret-token" };
  const ok = (data: number[][]) =>
    new Response(JSON.stringify({ success: true, result: { data } }), {
      status: 200,
    });

  it("環境変数が2つそろっているときだけ、設定を返す", () => {
    expect(
      getEmbedConfig({
        CLOUDFLARE_ACCOUNT_ID: "a",
        CLOUDFLARE_AI_API_TOKEN: "t",
      }),
    ).toEqual({ accountId: "a", token: "t" });
    expect(getEmbedConfig({ CLOUDFLARE_ACCOUNT_ID: "a" })).toBeNull();
    expect(getEmbedConfig({})).toBeNull();
  });

  it("文の列を送り、同じ順のベクトルを受け取る", async () => {
    const fetchMock = vi.fn(async () =>
      ok([
        [1, 2],
        [3, 4],
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const vectors = await embedTexts(["一", "二"], config);
    expect(vectors.map((vector) => [...vector])).toEqual([
      [1, 2],
      [3, 4],
    ]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/account/ai/run/${EMBED_MODEL}`,
    );
    expect(new Headers(init.headers).get("Authorization")).toBe(
      "Bearer secret-token",
    );
    expect(JSON.parse(init.body as string)).toEqual({ text: ["一", "二"] });
  });

  it("数が多いときは、何回かに分けて送る", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const { text } = JSON.parse(init.body as string) as { text: string[] };
      return ok(text.map((_, i) => [i]));
    });
    vi.stubGlobal("fetch", fetchMock);
    const texts = Array.from({ length: 40 }, (_, i) => `文${i}`);
    const vectors = await embedTexts(texts, config);
    expect(vectors.length).toBe(40);
    expect(fetchMock.mock.calls.length).toBe(3);
  });

  it("失敗したら例外を投げる。説明に、送った文とトークンを入れない", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              success: false,
              errors: [{ code: 3036, message: "送った文: 内緒の質問" }],
            }),
            { status: 429 },
          ),
      ),
    );
    const error = await embedTexts(["内緒の質問"], config).catch(
      (e: Error) => e,
    );
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain("429");
    expect(message).toContain("3036");
    expect(message).not.toContain("内緒の質問");
    expect(message).not.toContain("secret-token");
  });

  it("返ってきた数が合わないときも、例外を投げる", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ok([[1, 2]])),
    );
    await expect(embedTexts(["一", "二"], config)).rejects.toThrow("失敗");
  });

  it("質問の埋め込みは、設定が無い・失敗した・応答が無いときに null を返す", async () => {
    const fetchMock = vi.fn(async () => ok([[1, 2]]));
    vi.stubGlobal("fetch", fetchMock);
    expect(await embedQuery("質問", null)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    const vector = await embedQuery("質問", config, { prefix: "検索: " });
    expect(vector && [...vector]).toEqual([1, 2]);
    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(JSON.parse(init.body as string)).toEqual({ text: ["検索: 質問"] });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("upstream error", { status: 502 })),
    );
    expect(await embedQuery("質問", config)).toBeNull();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("timeout", "TimeoutError");
      }),
    );
    expect(await embedQuery("質問", config)).toBeNull();
  });
});
