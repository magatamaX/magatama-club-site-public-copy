/**
 * 閲覧アカウント管理CLI（Vercel Edge Config）
 *
 * 使い方:
 *   pnpm users add <id> [--name "表示名"] [--days N] [--note "内部メモ"]  # 発行（パスワードは一度だけ表示）
 *   pnpm users update <id> [--name ...] [--note ...] [--days N | --permanent]  # 属性変更（パスワードは不変）
 *   pnpm users remove <id>                                                # 削除（即時失効）
 *   pnpm users list                                                       # 一覧
 *
 * 認証: Vercel CLIのログイン情報を利用（npx vercel login 済みであること）
 * 接続先: .env.local の EDGE_CONFIG から店舗IDを取得
 */
import { scryptSync, randomBytes } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

function fail(msg) {
  console.error(`エラー: ${msg}`);
  process.exit(1);
}

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : undefined;
}

// ---- 設定の読み込み ----
const here = new URL("..", import.meta.url).pathname;

const envLocal = (() => {
  try {
    return readFileSync(join(here, ".env.local"), "utf8");
  } catch {
    fail(".env.local が見つかりません");
  }
})();
const conn = envLocal.match(/^EDGE_CONFIG=(.+)$/m)?.[1]?.trim();
if (!conn) fail(".env.local に EDGE_CONFIG がありません");
const storeId = conn.match(/edge-config\.vercel\.com\/([^?]+)/)?.[1];
if (!storeId) fail("EDGE_CONFIG の形式が不正です");

const authPaths = [
  join(homedir(), "Library/Application Support/com.vercel.cli/auth.json"),
  join(homedir(), ".vercel/auth.json"),
];
const authPath = authPaths.find((p) => existsSync(p));
if (!authPath)
  fail(
    "Vercel CLIの認証情報が見つかりません（npx vercel login を実行してください）",
  );
const token = JSON.parse(readFileSync(authPath, "utf8")).token;

const teamId = JSON.parse(
  readFileSync(join(here, ".vercel/project.json"), "utf8"),
).orgId;

const API = `https://api.vercel.com/v1/edge-config/${storeId}/items?teamId=${teamId}`;
const HEADERS = {
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
};

async function getItems() {
  const res = await fetch(API, { headers: HEADERS });
  if (!res.ok) fail(`一覧取得に失敗: ${res.status} ${await res.text()}`);
  return res.json();
}

async function patchItems(items) {
  const res = await fetch(API, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ items }),
  });
  if (!res.ok) fail(`更新に失敗: ${res.status} ${await res.text()}`);
}

function fmtDate(epochSec) {
  return new Date(epochSec * 1000).toLocaleString("ja-JP", {
    timeZone: "Asia/Tokyo",
  });
}

// ---- コマンド ----
const [, , cmd, id] = process.argv;
const USER_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

if (cmd === "add") {
  if (!id || !USER_ID_RE.test(id))
    fail("IDは英数・ハイフン・アンダースコア（64文字以内）で指定してください");
  const days = arg("days") ? Number(arg("days")) : null;
  if (days !== null && (!Number.isFinite(days) || days <= 0))
    fail("--days は正の数で指定してください");
  const note = arg("note") ?? "";
  const name = arg("name") ?? "";

  const password = randomBytes(12).toString("base64url"); // 16文字
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = days ? now + days * 24 * 60 * 60 : null;

  await patchItems([
    {
      operation: "upsert",
      key: `user_${id}`,
      value: {
        hash: hash.toString("hex"),
        salt: salt.toString("hex"),
        expiresAt,
        ...(name && { name }),
        note,
        createdAt: now,
      },
    },
  ]);

  console.log("");
  console.log(`✅ アカウントを発行しました`);
  console.log(`ID:       ${id}`);
  console.log(`パスワード: ${password}  ※この場でしか表示されません`);
  if (name) console.log(`表示名:   ${name}`);
  console.log(
    `有効期限: ${expiresAt ? `${fmtDate(expiresAt)}（${days}日間）` : "永続"}`,
  );
  if (note) console.log(`メモ:     ${note}`);
  console.log("");
} else if (cmd === "update") {
  if (!id) fail("IDを指定してください");
  const items = await getItems();
  const item = items.find((it) => it.key === `user_${id}`);
  if (!item) fail(`${id} は存在しません`);
  const v = { ...item.value };
  if (arg("name") !== undefined) v.name = arg("name");
  if (arg("note") !== undefined) v.note = arg("note");
  if (arg("days") !== undefined) {
    const days = Number(arg("days"));
    if (!Number.isFinite(days) || days <= 0)
      fail("--days は正の数で指定してください");
    v.expiresAt = Math.floor(Date.now() / 1000) + days * 24 * 60 * 60;
  }
  if (process.argv.includes("--permanent")) v.expiresAt = null;
  await patchItems([{ operation: "upsert", key: `user_${id}`, value: v }]);
  console.log(
    `✅ ${id} を更新しました（表示名: ${v.name ?? "-"} / 期限: ${v.expiresAt ? fmtDate(v.expiresAt) : "永続"}）`,
  );
} else if (cmd === "remove") {
  if (!id) fail("IDを指定してください");
  await patchItems([{ operation: "delete", key: `user_${id}` }]);
  console.log(`✅ ${id} を削除しました（既存セッションも即時失効します）`);
} else if (cmd === "list") {
  const items = await getItems();
  const users = items.filter((it) => it.key.startsWith("user_"));
  if (users.length === 0) {
    console.log("アカウントはありません");
  } else {
    const now = Date.now() / 1000;
    for (const it of users) {
      const v = it.value;
      const state =
        v.expiresAt && v.expiresAt < now
          ? "⛔期限切れ"
          : v.expiresAt
            ? `〜${fmtDate(v.expiresAt)}`
            : "永続";
      console.log(
        `${it.key.replace(/^user_/, "").padEnd(20)} ${(v.name ?? "-").padEnd(14)} ${state.padEnd(22)} ${v.note ?? ""}`,
      );
    }
  }
} else {
  console.log(
    '使い方: pnpm users <add|update|remove|list> [id] [--name "表示名"] [--days N | --permanent] [--note "メモ"]',
  );
  process.exit(1);
}
