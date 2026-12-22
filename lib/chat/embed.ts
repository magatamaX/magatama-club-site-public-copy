/**
 * 埋め込み（文章をベクトルにする）。Cloudflare Workers AI を fetch で呼ぶ（AI チャット、Issue #59）。
 *
 * 呼ぶのは2か所。
 *   - 索引を作り直すとき（開発用の Mac から。pnpm chat:index）
 *   - 質問が来たとき（受け口から。質問文を1つだけ）
 * 質問のときは、失敗しても例外にせず null を返す。呼ぶ側は、キーワード検索だけで続ける。
 */

/**
 * 索引と質問に使うモデル。索引のファイルにも同じ名前を書き、食い違いをテストで止める。
 * モデルを替えるときは、ここを直して pnpm chat:index で索引を作り直す。
 */
export const EMBED_MODEL = "@cf/baai/bge-m3";

/** 質問文の前に付ける文。モデルが、質問と文書を分けて扱うときに使う（いまのモデルでは付けない） */
export const EMBED_QUERY_PREFIX = "";

/** 1回の呼び出しで送る文の数 */
const BATCH_SIZE = 16;

export type EmbedConfig = { accountId: string; token: string };

/** 環境変数から設定を読む。そろっていなければ null（そのときは、キーワード検索だけで動く） */
export function getEmbedConfig(
  env: Record<string, string | undefined> = process.env,
): EmbedConfig | null {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_AI_API_TOKEN;
  if (!accountId || !token) return null;
  return { accountId, token };
}

type EmbedOptions = {
  model?: string;
  /** この時間で応答が無ければ、打ち切る（ミリ秒） */
  timeoutMs?: number;
};

/** 文の列を、同じ順のベクトルの列にする。失敗したら例外を投げる */
export async function embedTexts(
  texts: string[],
  config: EmbedConfig,
  { model = EMBED_MODEL, timeoutMs = 30_000 }: EmbedOptions = {},
): Promise<Float32Array[]> {
  const url = `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/ai/run/${model}`;
  const vectors: Float32Array[] = [];
  for (let start = 0; start < texts.length; start += BATCH_SIZE) {
    const batch = texts.slice(start, start + BATCH_SIZE);
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: batch }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json: unknown = await response.json().catch(() => null);
    const data = readVectors(json);
    if (!response.ok || !data || data.length !== batch.length) {
      // 応答の本文は載せない（送った文が、エラーの説明に入ることがある）
      throw new Error(
        `埋め込みの API が失敗した（${model}、HTTP ${response.status}${errorCodes(json)}）`,
      );
    }
    vectors.push(...data);
  }
  return vectors;
}

/**
 * 質問文を1つ、ベクトルにする。設定が無いとき、失敗したとき、時間切れのときは null。
 * 質問は訪問者を待たせるので、短い時間で打ち切る。
 */
export async function embedQuery(
  query: string,
  config: EmbedConfig | null,
  {
    model = EMBED_MODEL,
    prefix = EMBED_QUERY_PREFIX,
    timeoutMs = 3_000,
  }: EmbedOptions & { prefix?: string } = {},
): Promise<Float32Array | null> {
  if (!config) return null;
  try {
    const [vector] = await embedTexts([`${prefix}${query}`], config, {
      model,
      timeoutMs,
    });
    return vector ?? null;
  } catch {
    return null;
  }
}

/** 応答から、ベクトルの列を取り出す（result.data が、数の配列の配列） */
function readVectors(json: unknown): Float32Array[] | null {
  if (!isRecord(json) || json.success !== true || !isRecord(json.result)) {
    return null;
  }
  const data = json.result.data;
  if (!Array.isArray(data)) return null;
  const vectors: Float32Array[] = [];
  for (const row of data) {
    if (!Array.isArray(row) || row.length === 0) return null;
    if (!row.every((value) => typeof value === "number")) return null;
    vectors.push(Float32Array.from(row as number[]));
  }
  return vectors;
}

function errorCodes(json: unknown): string {
  if (!isRecord(json) || !Array.isArray(json.errors)) return "";
  const codes = json.errors
    .map((error) => (isRecord(error) ? error.code : undefined))
    .filter((code) => typeof code === "number");
  return codes.length > 0 ? `、コード ${codes.join("・")}` : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
