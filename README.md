# magatama.club サイト（公開用のコピー）

屋号 **magatama.club** の公開サイトと、ログインつきの職務経歴書のソースコードです。
実際に運用しているリポジトリ（非公開）から、見せられる部分だけを書き出した**公開用のコピー**です。

- `/` … 公開トップページ（magatama.club で公開しているものと同じ内容です）
- `/contact` … お問い合わせフォーム
- `/skill-sheet` … 職務経歴書（要ログイン。A4 印刷用のスタイル）
- `/login` … ログイン画面

技術: Next.js 15（App Router）／React 19／TypeScript／Tailwind CSS 4／Vitest／pnpm／Node.js 26／Vercel

## このコピーについて

- **2026年12月9日時点の内容**です。運用中のリポジトリからスクリプトで書き出しており、コミットや PR の履歴は含みません。
- **職務経歴書（`/skill-sheet`）の案件とタイムラインは、架空のサンプルです。** 実在の会社や案件とは関係ありません。実際の職務経歴（23件）は、伏せ字にしたものも含めて、このページには載せていません。会社名の対応表（`mask.ts`）も架空の名前です。ページの仕組み（秘匿モード、タイムライン、印刷用の組み）は、運用中のものと同じです。
- 職務経歴書のうち、氏名、学歴、冒頭の1段落、スキル欄は本人のものです。生年月日の月日は仮の値で、拠点の最寄り駅は外しています。
- **公開トップ（`/`）は、magatama.club で公開しているページと同じ**で、社名を伏せた実績の紹介を含みます。
- **含めていないもの**: 経歴書の更新と調査に使う Claude Code のスキル、作業ルール（どちらも顧客や案件の経緯を含むため）、運用メモ、書き出し用のスクリプト。
- **実装は Claude Code で行っています。** 仕様の判断、画面の確認、マージは本人が行います。進め方は下の「開発の進め方」に書きました。

## 主な仕組み

### 1. 閲覧者ごとのアカウントと、即時の失効

`middleware.ts`、`lib/auth.ts`、`lib/users.ts`、`lib/safe-path.ts`、`app/api/login/route.ts`、`scripts/manage-users.mjs`

- アカウントは閲覧者ごとに発行し、Vercel Edge Config に置きます（scrypt のハッシュ、ソルト、期限）。
- ログインすると、署名つきの JWT（`jose`、HS256）をセッション Cookie に入れます。期限は、30日とアカウントの期限の短いほうです。
- middleware がリクエストのたびにアカウントの有無を確かめます。アカウントを消すと、発行済みのセッションもその場で使えなくなります。
- Edge Config に届かないときは、通さない側に倒します。
- 存在しない ID でも同じ計算（scrypt）を行い、応答時間から ID の有無が分からないようにしています。
- ログイン後の戻り先は、URL として解決して、同じサイトのパスだけを通します。「`/` で始まる」だけの確認では、`/\evil.com` のような値で外部のサイトへ飛ばせるためです。

### 2. お問い合わせフォーム

`components/contact-form.tsx`、`app/api/contact/route.ts`、`lib/contact.ts`、`lib/contact-limits.ts`、`lib/turnstile.ts`、`lib/mail.ts`

- 画面と API が、同じ検証関数（`parseContactInput`）を使います。
- 機械的な送信は、ハニーポット、回数の制限、Cloudflare Turnstile で落とします。
- メールは Resend の REST API を `fetch` で呼んで送ります（SDK は使っていません）。
- 自動返信は定型文だけで、入力された内容は載せません。フォームが、第三者あての迷惑メールの中継に使われないようにするためです。
- 環境変数が欠けているときは、フォームの代わりにメールアドレスを案内します。設定の無い環境にデプロイしても壊れません。
- お問い合わせのログには、個人の情報を出しません（区分と、判定の結果だけを残します）。

### 3. 職務経歴書の秘匿モード

`app/(sheet)/skill-sheet/page.tsx`、`app/(sheet)/skill-sheet/mask.ts`、`tests/mask.test.ts`

- `/skill-sheet?anon=1` で、顧客名・プロダクト名・連絡先を伏せた版を表示します。
- 差し替えはサーバー側で行うので、秘匿モードのページ本文の HTML に、伏せた語は入りません。
- テストが両方のモードでページを描画し、伏せる語の一覧（`REAL_NAMES`）にある語が、秘匿モードの出力に1語でも残っていれば失敗します。
- `vercel.json` のビルドコマンドにテストを入れてあるので、伏せ漏れがあるとデプロイが止まります。

### 4. 日付から計算するタイムライン

`app/(sheet)/skill-sheet/page.tsx` の `TIMELINE_ROWS` と `Timeline`

- 参画期間の図は、各行の開始・終了の年月と閲覧時点の日付から、SVG の座標を計算して描いています。棒の位置と長さ、年の目盛り、図の幅は手で書いていません（左端の年だけ定数です）。

### 5. テストと CI

`tests/`、`.github/workflows/ci.yml`、`vercel.json`

- 認証（JWT の往復・改ざん・期限切れ）、middleware の振り分け、ログインとログアウト、ログイン後の戻り先、お問い合わせの API、秘匿モードをテストしています。
- GitHub Actions（lint、Prettier、ビルド、テスト）と、Vercel のビルド（テストを含む）の両方で確かめます。

## 開発の進め方

- 運用中のリポジトリでは、`main` への直接の push を禁止しています。ブランチを切り、PR を出し、CI が通ってからマージします。マージすると本番に反映されます。
- `CLAUDE.md` に、コードベースの説明と、Claude Code に守らせる決まり（実行してはいけないコマンド、検証の手順、設計上の制約）を書いています。
- `.claude/skills/users/` は、閲覧アカウントの発行・失効を対話形式で行うためのスキルです。
- 手元での検証は `pnpm lint`、`pnpm format:check`、`pnpm test` です。

## ローカル開発

```bash
pnpm install                 # Node.js 26 と pnpm 11 が要ります（.nvmrc、package.json の packageManager）
cp .env.example .env.local   # AUTH_SECRET と EDGE_CONFIG を入れる
pnpm dev                     # http://localhost:5963
pnpm test
```

- `AUTH_SECRET` と `EDGE_CONFIG`（Vercel Edge Config の接続文字列）が無いと、ページは表示されません。
- `/skill-sheet` を開くには、さらに閲覧アカウントが要ります。アカウントは `pnpm users add` で発行しますが、これは Vercel にログインし、`vercel link` でプロジェクトにつないだ状態で、自分の Edge Config に書き込むコマンドです。
- 手元で動かさなくても、**テストは環境変数なしで動きます**。秘匿モードは、`pnpm test` が両方のモードでページを描画して確かめています。
- お問い合わせフォーム用の環境変数は、無くても動きます（`/contact` はメールアドレスの案内になります）。
