# Smart Spending: project context

Read this before changing anything. `README.md` is for people who use or run the app.

## What it is

A phone-first web app that logs daily spending in Vietnamese đồng with almost no typing, plus a Telegram bot. The interface is in English. It understands amounts and shop words in Vietnamese and English (`45k lunch`, `1tr2 tiền nhà`).

- Live site: https://smart-spending-ten.vercel.app (Vercel project `smart-spending`)
- Database, login and bot: Supabase project `lpczohppzuscxbogtqql`
- Bot: `@haji_spending_bot`

The GitHub repository is public. Never commit secrets, email addresses or real spending. The Supabase key in `public/js/config.js` is meant to be public.

## Words used in the code and the app

- **Objective:** `personal`, `family` or `business`, at most one of each. The one with the lowest `position` is the main one. Family is one person's own view and is not shared.
- **Wallet:** a part of an objective's month. `spend` wallets have a limit. `save` wallets hold money set aside. A wallet is a plan, not a bank account.
- **Label:** what a spending is for. It belongs to one wallet, or to none.
- **Fixed cost:** a label such as rent. It counts in the month and stays out of the weekly goal.
- **Target:** an amount to save with one label.
- **Safe to spend:** what is left of the month after unpaid fixed costs, spread over the days left, less today's spending.
- **Cut:** one habit to pay for less often, for 4 weeks. At most one running for each objective.
- **Quiet day:** a day the person says they spent nothing. It counts as logged.

## Rules that must stay true

- Amounts are whole đồng. Days are local calendar days, written `YYYY-MM-DD`.
- Money set aside never counts as spending, in any total, goal, limit or report.
- Left to spend = monthly amount − `save` wallets − spending. Weekly goal suggestion = what is left after `save` wallets and fixed costs, × 12 / 52.
- Safe to spend = (left to spend − unpaid fixed costs + today's everyday spending) / days left, then − today's everyday spending. A fixed cost without an amount is expected to cost what it did last month.
- A wallet goes too fast when at least half is used and it is 15 points ahead of the days gone, with fixed costs taken out. Alerts fire on that, or when it is over.
- A "usual month" is the average of up to 3 full months before, over the same days. Months logged only in part are left out.
- A spending's objective comes from its label's wallet, then from its own `objective_id`, then the main objective.
- Deleting a label or a wallet never deletes spending.
- Images are read on the device and never uploaded.
- Every table has row level security. The bot uses the service key, so every query there must name the person.
- The Content-Security-Policy in `vercel.json` blocks inline styles, inline scripts and other hosts. Set styles with classes or `el.style`.
- Text goes on the page through `h()` in `ui.js`, never as HTML.

## Where things are

| File | What it holds |
|---|---|
| `public/js/plan.js` | Objectives, wallets, the suggested sets, and the sums. Shared with the bot |
| `public/js/report.js`, `alerts.js` | Weekly report, limits, evening message. Shared with the bot |
| `public/js/insight.js` | Safe to spend, forecast, what changed, cuts, days logged. Shared with the bot |
| `public/js/dashboard.js` | The monthly report screen |
| `public/js/money.js`, `dates.js`, `labels.js` | Reading amounts, dates, label suggestions by keyword. Shared with the bot |
| `public/js/state.js` | What the app knows, loading, shared inputs |
| `public/js/app.js` | Spending, report, supplies, alerts, login, navigation |
| `public/js/budget.js`, `setup.js` | Budget screen, first-time setup |
| `public/js/receipt.js`, `ocr.js` | Reading receipts and payment screenshots |
| `supabase/functions/telegram` | The bot. It imports the shared files, so they must not use browser features |
| `supabase/migrations` | The database, in order |

There is no framework and no bundler. Keep it that way unless asked.

## Design

Swiss / International: one grid, everything flush left, black rules, square corners, no shadows, no emoji in the app. The typeface is Inter Tight, and each screen has one large figure. All colours are variables at the top of `public/styles.css`.

- Coral `#f75c3c` is the only accent, with dark text on it, because white on coral is hard to read.
- Over a limit is a solid dark label and bar, never red, which would blend in with the coral.
- Every screen must work at 360 px wide and in dark mode.

## Test

`npm test` covers the shared rules. For the screens or the database, run the migrations on a local Postgres behind PostgREST, with a stand-in for `auth.uid()`, and start the app with `SUPABASE_URL` and `SUPABASE_KEY`. Skip `0003_telegram_schedule.sql` there, because it needs `pg_cron` and `pg_net`. The bot runs in Deno, and `TELEGRAM_API` can point it at a stand-in. Never test against the live project.

## Release

Pushing to GitHub releases nothing. The site and the bot are both pinned to a commit. Release only when the owner asks, in this order:

1. **Database:** apply new files in `supabase/migrations`. Keep them safe for the version that is still live.
2. **Bot:** deploy the function `telegram` with JWT checks off. Its `index.ts` is one line that imports `supabase/functions/telegram/index.ts` from `raw.githubusercontent.com` at the full commit id.
3. **Site:** create a Vercel production deployment from two files. `vercel.json` is the one in this repository. `package.json` has a `build` script that clones this repository, checks out the full commit id, runs `npm ci && npm run build`, and copies `public` up one level.

To check the bot, run `select private.call_telegram('status')` in the database, then read the newest row of `net._http_response`. It shows whether Telegram is delivering. No errors and nothing pending means the messages are going to another chat.

## Decided, and left for later

- Later: shared family accounts, bank balances, carrying unused money into the next month.
- `settings.monthly_budget`, `settings.weekly_goal` and `labels.icon` are left from version 1 and no longer used.
