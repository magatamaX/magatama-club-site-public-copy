import { get } from "@vercel/edge-config";

/**
 * 発行アカウントの管理（Vercel Edge Config）
 * - キー: user_<id>（発行・削除は scripts/manage-users.mjs で行う）
 * - middlewareが毎リクエスト存在確認するため、削除＝即時失効
 */

export type UserRecord = {
  /** scryptハッシュ（hex） */
  hash: string;
  /** ソルト（hex） */
  salt: string;
  /** 有効期限（epoch秒）。null=永続 */
  expiresAt: number | null;
  /** 表示名（画面に出る。未設定ならIDを表示） */
  name?: string;
  /** 発行メモ（内部用。画面には出さない） */
  note?: string;
  createdAt?: number;
};

const USER_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/** 存在し、期限内のアカウントのみ返す */
export async function getUser(id: string): Promise<UserRecord | null> {
  if (!USER_ID_RE.test(id)) return null;
  let rec: UserRecord | undefined;
  try {
    rec = await get<UserRecord>(`user_${id}`);
  } catch {
    return null; // Edge Config未接続・障害時はフェイルクローズ
  }
  if (!rec || typeof rec.hash !== "string" || typeof rec.salt !== "string") {
    return null;
  }
  if (rec.expiresAt != null && rec.expiresAt < Date.now() / 1000) {
    return null; // 期限切れ
  }
  return rec;
}
