---
name: users
description: 職務経歴書サイト（magatama.club）の閲覧アカウントを対話形式で発行・変更・失効・一覧する。「アカウント発行して」「○○さん用のIDを作って」「○○を失効させて」「アカウント一覧見せて」などの依頼で使用。
argument-hint: "[add | update | remove | list]（引数なしでもOK・対話で確認する）"
---

# 閲覧アカウント管理（対話形式）

`pnpm users` コマンドで Vercel Edge Config 上のアカウント台帳を操作する。
**ユーザーにコマンドやオプションを覚えさせない**こと。必要な情報は対話で1つずつ確認し、実行前に必ずサマリーを見せて承認を得る。**本番の台帳を直接触る**ことを忘れずに。

## 前提（失敗したらこれを疑う）

- `.env.local` に `EDGE_CONFIG` があること
- Vercel CLI にログイン済みであること（`npx vercel whoami` で確認可）

## 対話フロー

### 何をしたいか不明なとき

まず操作を確認する: 発行（add）／変更（update）／失効（remove）／一覧（list）

### 発行（add）

以下を**1つずつ**確認する（AskUserQuestionを使い、選択肢＋自由入力で聞く）:

1. **誰に渡すか**（表示名になる。例: 「田中様」「株式会社○○ 採用ご担当者様」）
   - ログイン中にサイトのヘッダーへ表示される旨を添える
2. **有効期限** — 選択肢: 「7日（商談用・推奨）」「30日（検討期間が長い場合）」「永続（長期パートナー向け）」＋自由入力
3. **内部メモ**（任意。宛先の会社名・経緯など。画面には出ない）

聞き取り後:

4. **IDを提案する**（表示名から英数小文字・ハイフンで生成。例: 田中様→`tanaka`。重複時は`-2`等を付ける。規則: `[a-zA-Z0-9_-]{1,64}`）
5. **実行前サマリーを提示して承認を得る**:
   ```
   ID: tanaka ／ 表示名: 田中様 ／ 期限: 7日 ／ メモ: 株式会社○○
   ```
6. 承認されたら実行。**パスワードをチャットに表示しないため、必ずファイルへリダイレクト**:
   ```bash
   pnpm users add tanaka --name "田中様" --days 7 --note "株式会社○○" > .credentials-tanaka.txt
   ```
   （`.credentials-*` はgitignore済み）
7. 完了報告: 「`.credentials-tanaka.txt` を開いてID/パスワードを相手に共有してください。パスワードの再表示はできません（忘れたら remove → add で再発行）」

### 失効（remove）

1. 対象が曖昧なら `pnpm users list` を見せて選んでもらう
2. **取り消し不可・既存セッションも即時失効**することを伝え、対象IDを復唱して確認を取る
3. 実行後、`pnpm users list` で消えたことを確認して見せる

### 変更（update）

- 変えたい項目（表示名／メモ／期限）を確認して実行。**パスワードは変わらない**
- 期限切れの復活: `pnpm users update <id> --days N` または `--permanent`

### 一覧（list）

- `pnpm users list` の出力を整形して見せる（パスワードは含まれないのでそのまま可）

## コマンドリファレンス

```bash
pnpm users add <id> --name "表示名" [--days N] --note "内部メモ"
pnpm users update <id> [--name "…"] [--note "…"] [--days N | --permanent]
pnpm users remove <id>
pnpm users list
```

## その他

- 動作実験は `--days 1` の使い捨てアカウント（例: `test-taro`）で行い、終わったら削除する
- 誰がログインしたかは Vercel ダッシュボード → Logs で `login: <id>` を検索
