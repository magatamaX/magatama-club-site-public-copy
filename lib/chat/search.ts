/**
 * 検索の計算（AI チャット、Issue #59）。
 *
 * 2つの方法で順位を付けて、合わせる。
 *   - キーワード検索（BM25）: 質問と同じ言葉を含む小分けを探す。技術の名前に強い。外部のサービスが要らない
 *   - ベクトル検索: 質問と意味が近い小分けを探す。言い回しや言語が違っても拾える
 *   - 順位の合成（RRF）: 2つの順位を合わせて、上位を選ぶ。それぞれの方法の上位2件は、必ず入れる
 * ベクトルが無いとき（埋め込みの API が使えないとき）は、キーワード検索だけで続ける。
 *
 * このファイルは計算だけを行う。ファイルも、ネットワークも使わない。
 */

/** AI に渡す小分けの数 */
export const SEARCH_LIMIT = 6;

/** BM25 の定数（広く使われている値） */
const BM25_K1 = 1.2;
const BM25_B = 0.75;
/** RRF の定数（広く使われている値） */
const RRF_K = 60;
/** それぞれの方法の上位のうち、合成の結果に関係なく、必ず先頭に入れる件数 */
const GUARANTEED_TOP = 2;

const HIRAGANA_ONLY = /^[\u3041-\u309f]+$/;
/** 英数字の語、または、かな・漢字の連なり（中黒「・」などの記号では切る） */
const WORD =
  /[a-z0-9]+|[\u3041-\u3096\u309d-\u309f\u30a1-\u30fa\u30fc-\u30ff\u3400-\u9fff々〆]+/g;

/**
 * 文字列を、検索の単位に分ける。
 *   - 英数字は、語のまま（2字以上。大文字と小文字、全角と半角を区別しない）
 *   - 日本語は単語の区切りが無いので、2字ずつに区切る。ひらがなだけの2字（「した」「ます」など）は、
 *     どの文にも出るので数えない
 */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  for (const [word] of text.normalize("NFKC").toLowerCase().matchAll(WORD)) {
    if (/^[a-z0-9]/.test(word)) {
      if (word.length >= 2) tokens.push(word);
      continue;
    }
    const chars = [...word];
    if (chars.length === 1) {
      if (!HIRAGANA_ONLY.test(word)) tokens.push(word);
      continue;
    }
    for (let i = 0; i < chars.length - 1; i++) {
      const pair = chars[i] + chars[i + 1];
      if (!HIRAGANA_ONLY.test(pair)) tokens.push(pair);
    }
  }
  return tokens;
}

export type KeywordIndex = {
  /** 小分けごとの、語の出現回数 */
  counts: Map<string, number>[];
  /** 小分けごとの、語の数 */
  lengths: number[];
  averageLength: number;
  /** 語ごとの、その語を含む小分けの数 */
  documentFrequency: Map<string, number>;
};

/** キーワード検索の下ごしらえ。小分けの文字列を、語の出現回数にしておく */
export function buildKeywordIndex(texts: string[]): KeywordIndex {
  const counts: Map<string, number>[] = [];
  const lengths: number[] = [];
  const documentFrequency = new Map<string, number>();
  for (const text of texts) {
    const tokens = tokenize(text);
    const count = new Map<string, number>();
    for (const token of tokens) count.set(token, (count.get(token) ?? 0) + 1);
    for (const token of count.keys()) {
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
    counts.push(count);
    lengths.push(tokens.length);
  }
  const total = lengths.reduce((sum, length) => sum + length, 0);
  return {
    counts,
    lengths,
    averageLength: texts.length > 0 ? total / texts.length : 0,
    documentFrequency,
  };
}

/** 質問に対する、小分けごとの BM25 の点。質問の語を1つも含まない小分けは 0 */
export function keywordScores(index: KeywordIndex, query: string): number[] {
  const terms = [...new Set(tokenize(query))];
  const size = index.counts.length;
  return index.counts.map((count, i) => {
    let score = 0;
    for (const term of terms) {
      const frequency = count.get(term);
      if (!frequency) continue;
      const containing = index.documentFrequency.get(term) ?? 0;
      const idf = Math.log(1 + (size - containing + 0.5) / (containing + 0.5));
      const norm =
        1 - BM25_B + (BM25_B * index.lengths[i]) / (index.averageLength || 1);
      score += (idf * frequency * (BM25_K1 + 1)) / (frequency + BM25_K1 * norm);
    }
    return score;
  });
}

/** 2つのベクトルの近さ（コサイン類似度）。長さが 0 のベクトルは 0 */
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) {
    throw new Error(`ベクトルの長さが違う（${a.length} と ${b.length}）`);
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / Math.sqrt(normA * normB);
}

/** 点の高い順に並べた、番号の列。点が同じなら、元の並びの順。keep に通らないものは外す */
function rankBy(
  scores: (number | null)[],
  keep: (score: number) => boolean,
): number[] {
  const ranked: { index: number; score: number }[] = [];
  scores.forEach((score, index) => {
    if (score !== null && keep(score)) ranked.push({ index, score });
  });
  return ranked
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.index);
}

/**
 * いくつかの順位を、1つに合わせる（RRF）。
 * それぞれの順位で r 番目のものに 1 / (60 + r) を足し、合計の高い順に並べる。
 * 点の大きさが違う方法どうしでも、順位だけで合わせられる。
 */
export function fuseRanks(lists: number[][]): number[] {
  const scores = new Map<number, number>();
  for (const list of lists) {
    list.forEach((index, position) => {
      scores.set(index, (scores.get(index) ?? 0) + 1 / (RRF_K + position + 1));
    });
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([index]) => index);
}

/**
 * いくつかの順位を合わせて、渡す順に並べる。
 * それぞれの順位の上位（GUARANTEED_TOP 件）を先頭に置き、残りを RRF の順で続ける。
 *
 * RRF だけだと、片方の方法が1番に挙げたものでも、もう片方の順位が低いと、上位から外れることがある
 * （その小分けにしか無い言葉で聞かれたのに、意味の近さでは下位、という場合など）。
 * どちらかの方法が強く推したものは、必ず渡す。
 */
export function mergeRanks(lists: number[][]): number[] {
  const head: number[] = [];
  for (let position = 0; position < GUARANTEED_TOP; position++) {
    for (const list of lists) {
      const index = list[position];
      if (index !== undefined && !head.includes(index)) head.push(index);
    }
  }
  return [
    ...head,
    ...fuseRanks(lists).filter((index) => !head.includes(index)),
  ];
}

/** 順位を付けた方法。keyword は、ベクトルが使えなかったとき */
export type SearchMethod = "hybrid" | "keyword" | "vector";

export type Ranking = {
  /** 小分けの番号を、近い順に並べたもの（全部。上位を取るのは呼ぶ側） */
  order: number[];
  method: SearchMethod;
  /** 方法ごとの順位（評価で見比べるためのもの） */
  keywordOrder: number[];
  vectorOrder: number[];
};

/**
 * 質問に近い順に、小分けを並べる。
 * queryVector が null のとき、または小分けにベクトルが無いときは、キーワード検索だけで並べる。
 */
export function rankItems(
  keywordIndex: KeywordIndex,
  vectors: (Float32Array | null)[],
  query: string,
  queryVector: Float32Array | null,
): Ranking {
  const keywordOrder = rankBy(
    keywordScores(keywordIndex, query),
    (score) => score > 0,
  );
  const vectorOrder = queryVector
    ? rankBy(
        vectors.map((vector) => (vector ? cosine(vector, queryVector) : null)),
        () => true,
      )
    : [];

  if (vectorOrder.length === 0) {
    return {
      order: keywordOrder,
      method: "keyword",
      keywordOrder,
      vectorOrder,
    };
  }
  if (keywordOrder.length === 0) {
    return { order: vectorOrder, method: "vector", keywordOrder, vectorOrder };
  }
  return {
    order: mergeRanks([vectorOrder, keywordOrder]),
    method: "hybrid",
    keywordOrder,
    vectorOrder,
  };
}
