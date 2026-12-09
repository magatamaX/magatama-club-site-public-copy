# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> これは公開用のコピーです。運用中のリポジトリ（非公開）にある職務経歴の中身、一部のスキル、作業ルールは含めていません。職務経歴書のページの案件は架空のサンプルです。以下の説明は運用中のリポジトリのもので、案件の件数（23件）、`main` の保護、Vercel の設定は、運用中のリポジトリを指します。くわしくは README.md を見てください。

## What this is

The public site of 屋号 "magatama.club" plus a private resume/skill sheet (職務経歴書), Next.js App Router on Vercel at magatama.club. The top page `/` is **public** (client names masked); `/skill-sheet` is gated by issued per-viewer credentials (Edge Config) + session cookie in `middleware.ts`. PDF distribution was replaced by a floating print button on the skill sheet (the page is print-styled A4, so browser print = always-current PDF).

## Commands

```bash
pnpm install
pnpm dev            # local dev server (needs .env.local, see below)
pnpm test               # Vitest — auth, masking and contact-form tests (tests/*.test.ts)
pnpm build          # production build + type check
pnpm users add <id> [--days N] [--note "宛先"]   # issue viewer credentials (password shown once)
pnpm users remove <id>                           # revoke immediately
pnpm users list
```

Run a single test file: `pnpm vitest run tests/middleware.test.ts`

Local env in `.env.local` (gitignored; template in `.env.example`): `AUTH_SECRET=…` and `EDGE_CONFIG=…` (the Edge Config connection string; same values as production). Without them every request returns 500. The contact-form variables are optional locally. Changing `AUTH_SECRET` **invalidates all sessions**. `manage-users.mjs` authenticates with the local Vercel CLI login (auth.json) and needs `.vercel/project.json` for the team id.

## Workflow (enforced)

Direct pushes to `main` are **rejected** (ruleset `main-protection`: PR required, status check `test` must pass, no force push, no bypass). Work on a branch → PR → merge. Merging to `main` **auto-deploys production** via the Vercel GitHub integration; PRs get preview deployments. `vercel.json` sets `buildCommand: pnpm test && next build`, so failing tests block every deploy independently of GitHub Actions (`.github/workflows/ci.yml`).

Package manager is **pnpm** (pinned via `packageManager`; Node 26 via `.nvmrc` / `engines` — local, CI, and Vercel all match). CI installs with `pnpm install --frozen-lockfile`, so commit `pnpm-lock.yaml` whenever dependencies change. (The old npm10-vs-npm11 lockfile drift problem is gone with pnpm.)

**The user usually has `pnpm dev` running (port 5963).** Never run `pnpm build`, `pnpm start`, or `pnpm dev` yourself — `next build` shares `.next` with the running dev server and crashes it. Local verification = `pnpm lint` + `pnpm format:check` + `pnpm test` — the CI `lint` job runs Prettier as a separate step, so `pnpm lint` (eslint only) passing is **not** enough; run `pnpm format` to fix. Build verification happens in CI and on Vercel after pushing. The user does visual verification themselves.

## Architecture

Auth = issued per-viewer credentials (Edge Config) + JWT session cookie (HS256 via `jose`):

- **Accounts** — stored in Vercel Edge Config as `user_<id>` items ({scrypt hash, salt, expiresAt|null, note}); managed only via `scripts/manage-users.mjs` (Vercel REST API using the local CLI token). `lib/users.ts#getUser` returns null for missing/expired/malformed records and **fails closed** on Edge Config errors.
- **`middleware.ts`** — matcher covers all paths (`/_next/*`, favicon, `/icon.svg` skipped inside). `PUBLIC_PATHS` = `/`, `/robots.txt`, `/sitemap.xml`, `/login`, `/api/login`, `/api/logout`, `/contact`, `/api/contact`; everything else needs a session **and** a still-existing account (`getUser` on every request → deleting an account revokes live sessions instantly). Stale cookie → `/login?reason=expired&from=…`. Adds `X-Robots-Tag: noindex, nofollow` to everything except `INDEXABLE_PATHS` (`/`, `/robots.txt`, `/sitemap.xml`).
- **Login** — `/login` form (ID+password) POSTs to `/api/login`; scrypt verify (dummy scrypt on unknown user to equalize timing), session exp = min(30 days, account expiry), logs `login: <id>`. `/api/logout` clears the cookie. Shared helpers in `lib/auth.ts`. The post-login return path (`from`) goes through `lib/safe-path.ts`, which resolves it as a URL and only keeps same-site paths — do not replace it with a prefix check (`/\evil.com` and `/<tab>/evil.com` resolve to an external site).
- **Tests** — `tests/` covers JWT round-trip/tamper/expiry/typ-confusion, middleware routing (public vs protected, account revocation), the login/logout routes, and the contact route (`tests/api-contact.test.ts`, with `fetch` stubbed for Turnstile and Resend). `vitest.config.ts` maps `@/` to the repo root.

Pages are **route groups with separate root layouts** so the skill sheet keeps its own standalone CSS (`sheet.css` and `globals.css` both style `body` and `:root` — they must not be bundled together):

- `app/(home)/` → `/` — public portfolio top page (`app/globals.css`, Tailwind, modern responsive). **Client company names and identifying product names are masked here** — keep it that way when editing. `/contact` (the contact form) lives in the same route group and shares the header/footer via `components/site-header.tsx` / `site-footer.tsx`.
- `app/(sheet)/skill-sheet/` → `/skill-sheet` — full career history with real names, 23 projects (`sheet.css`, print-styled A4: mm units, `@page` rules — keep the print layout intact)
- `app/(auth)/login/` → `/login` (shares `app/globals.css`)
- `components/print-button.tsx` — client-side floating 印刷・PDF保存 button on the skill sheet (hidden via `@media print`)

Navigation between pages is a full page load (separate root layouts) — intentional; do not merge the layouts or their CSS will conflict.

Contact form (`/contact` → `POST /api/contact`, public, noindex):

- **Flow** — `components/contact-form.tsx` (client, `react-hook-form`) validates with the same `parseContactInput` the API uses (as a custom resolver; the form is `noValidate`, so do not rely on browser validation) and posts JSON; `app/api/contact/route.ts` validates (`lib/contact.ts`), drops bots (honeypot field `website` → fake success, in-memory rate limit, Cloudflare Turnstile via `lib/turnstile.ts`), then sends via the Resend REST API with plain `fetch` (`lib/mail.ts`, no SDK): one notification to `CONTACT_TO` (Reply-To = the sender) and one auto-reply to the sender.
- **Abuse guards** — the auto-reply is a fixed text and must **never echo user input** (name included), otherwise the form becomes a relay for spam to third-party addresses. Suspicious content (`assessContact`: no Japanese, 3+ URLs, sales/spam phrases) is still delivered, tagged `【要確認】` in the subject, without an auto-reply. Auto-replies are capped at 20/day (`lib/contact-limits.ts`, in-memory, best effort) so the Resend free quota (100/day, notification + reply combined) is left for notifications.
- **Cost** — Resend free plan with **no payment method on file** (over-quota sends are rejected with 429, never billed), Turnstile free, Vercel Hobby. Do not add a paid dependency here without asking.
- **Env** — `RESEND_API_KEY`, `CONTACT_TO`, `CONTACT_FROM`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` (see `.env.example`). If any is missing the page shows a mail link instead of the form and the API returns 503, so a deploy without them is safe. The production Turnstile widget only accepts `magatama.club`; locally use Cloudflare's published test keys.
- **Analytics** — on success the form fires the GA4 event `generate_lead` with only the inquiry type (no personal data). `/contact` shares the `(home)` layout, so GA4 loads there too.
- Logs must not contain personal data (`contact: sent type=… suspicious=… autoReply=…` only).

SEO: `app/robots.ts` / `app/sitemap.ts` serve `/robots.txt` and `/sitemap.xml` (public top page only). GA4 loads on the `(home)` layout only (public top page and `/contact`), via `NEXT_PUBLIC_GA_ID` (Vercel env var, tag omitted when unset); Search Console ownership uses the `GOOGLE_SITE_VERIFICATION` meta tag the same way.

The skill-sheet page renders the career timeline as an inline SVG computed from the `TIMELINE_ROWS` array (each row is `{label, featured, start: "YYYY.MM", end: "YYYY.MM" | null}`); x/width, the year ticks, the viewBox and the "現在" dotted line are all derived at render time from those dates plus today's JST date (`end: null` = ongoing, bar extends to today). Do **not** hardcode SVG coordinates. `PROJECT_COUNT` (= `TIMELINE_ROWS.length`) feeds the "全◯件" labels, so the timeline rows and the B-section project cards must stay 1:1 and in the same order. Section C (skill summary) has no star ratings (removed 2026-12-03, do not bring them back): it lists skills in three tiers via `Skill`, with years only for the main languages/frameworks and B-section project numbers as evidence.

`/skill-sheet?anon=1` renders an **anonymised (秘匿) variant** — client names, product names and personal contact details are replaced from the `MASK` table in `app/(sheet)/skill-sheet/mask.ts` (helpers: `n()` for the table lookup, `p()` for explicit real/masked pairs, `maskedLabel` for timeline rows). The swap happens **server-side** via `searchParams`, so real names never reach the HTML in that mode — do not reimplement it as a client-side CSS toggle. `tests/mask.test.ts` renders the page in both modes and fails if any entry of `REAL_NAMES` leaks; since `vercel.json` runs `pnpm test` in the build, a masking leak blocks the deploy. Adding a project means adding its company to `MASK` and its short forms/product names to `REAL_NAMES`.

## Constraints

- Per-account revocation: `pnpm users remove <id>` (instant). Rotating `AUTH_SECRET` revokes every session at once.
