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
- **Given:** a spending paid for someone else (`spendings.given`). It keeps its label and counts in the wallet marked `giving`, which only Personal has.
- **Month budget:** the amounts of one objective for one month, in `month_budgets`. A month without a row goes on with the newest row before it.
- **Fixed cost:** a label such as rent. It counts in the month and stays out of the weekly goal.
- **Target:** an amount to save with one label.

## Rules that must stay true

- Amounts are whole đồng. Days are local calendar days, written `YYYY-MM-DD`.
- Money coming in is listed but never counts as spending or changes a budget.
- Money moved between the person's own bank accounts (`payments.state` `transfer`) is neither spending nor money in. `mark_transfer` sets it and takes it back.
- `place_payments` keeps the bank's own order in `placed_at`, because notifications can arrive out of order. A `gap` is money that moved unseen just before that row.
- Money set aside never counts as spending, in any total, goal, limit or report.
- Left to spend = monthly amount − `save` wallets − spending. Weekly goal suggestion = what is left after `save` wallets and fixed costs, × 12 / 52.
- A given spending counts once: in the Giving wallet, and not in its own label's wallet or limits. Where no wallet is marked `giving`, `given` changes nothing.
- Read amounts through `budgetAt()` and write them with `saveBudget()` in the app. `monthly_amount` and `weekly_goal` in `objectives`, and `monthly_amount` in `wallets`, are only the start for a month before any row.
- The next month's budget is asked at 22:00 Vietnam time on the last day of a month, and on the first three days while it has no row.
- "cho" means "for". Only "chợ" and "đi chợ" are the market.
- A spending's objective comes from its label's wallet, then from its own `objective_id`, then the main objective.
- Deleting a label or a wallet never deletes spending.
- Images are read on the device and never uploaded.
- The text of a phone notification is shown to its owner in Telegram and then dropped. It is never stored in the database or written to the logs. Only the amount, description, balance and last 4 digits of the account are kept, in `payments`. Login codes are never shown.
- Every table has row level security. The bot uses the service key, so every query there must name the person.
- The Content-Security-Policy in `vercel.json` blocks inline styles, inline scripts and other hosts. Set styles with classes or `el.style`.
- Text goes on the page through `h()` in `ui.js`, never as HTML.

## Where things are

| File | What it holds |
|---|---|
| `public/js/plan.js` | Objectives, wallets, the suggested sets, and the sums. Shared with the bot |
| `public/js/report.js`, `alerts.js` | Weekly report, limits, evening message. Shared with the bot |
| `public/js/money.js`, `dates.js`, `labels.js` | Reading amounts, dates, label suggestions by keyword. Shared with the bot |
| `public/js/payments.js` | Reading payment notifications, and the list of money in and out. Shared with the bot |
| `public/js/movements.js` | Money in, and the list in Money out |
| `public/js/icons.js`, `theme.js` | The picture of each type, and the light or dark choice, which runs before the page is drawn |
| `public/js/state.js` | What the app knows, loading, shared inputs |
| `public/js/app.js` | Money out, report, supplies, alerts, login, navigation |
| `public/js/budget.js`, `setup.js` | Budget screen and the budget of a new month, first-time setup |
| `public/js/ocr.js` | Finds, turns and flattens the paper in a photo, then reads it in four ways |
| `public/js/receipt.js` | Turns that text into details. Each one is voted on by the readings |
| `supabase/functions/telegram` | The bot. It imports the shared files, so they must not use browser features |
| `supabase/migrations` | The database, in order |

There is no framework and no bundler. Keep it that way unless asked.

## Design

International and minimal, made soft: one grid, everything flush left, white with pastel pink, round shapes, no shadows, no emoji in the app. The typeface is Inter Tight, and each screen has one large figure, in a pink card. All colours are variables at the top of `public/styles.css`.

- In a list, the colour of the round picture is the objective (pink Personal, green Family, blue Business) and the picture is the type. The objective is also written in words.
- Dark text on every pastel, because white is hard to read there.
- Over a limit is a solid dark pill and bar, never red, which would blend in with the pink.
- The app is light unless the person chooses Dark or Same as phone in Account. Every screen must work at 360 px wide and in both.

## Test

`npm test` covers the shared rules. For the screens or the database, run the migrations on a local Postgres behind PostgREST, with a stand-in for `auth.uid()`, and start the app with `SUPABASE_URL` and `SUPABASE_KEY`. `e2e/setup.sh <folder>` sets this up, and `node e2e/payments.e2e.mjs <folder>` runs every payment scenario through the bot, the database and the app. Skip `0003_telegram_schedule.sql` there, because it needs `pg_cron` and `pg_net`. The bot runs in Deno, and `TELEGRAM_API` can point it at a stand-in. Never test against the live project.

## Release

Pushing to GitHub releases nothing. The site and the bot are both pinned to a commit. Release only when the owner asks, in this order:

1. **Database:** apply new files in `supabase/migrations`. Keep them safe for the version that is still live.
2. **Bot:** deploy the function `telegram` with JWT checks off. Its `index.ts` is one line that imports `supabase/functions/telegram/index.ts` from `raw.githubusercontent.com` at the full commit id.
3. **Site:** create a Vercel production deployment from two files. `vercel.json` is the one in this repository. `package.json` has a `build` script that clones this repository, checks out the full commit id, runs `npm ci && npm run build`, and copies `public` up one level.

After a change to the bot's command menu, run `select private.call_telegram('setup')`.

To check the bot, run `select private.call_telegram('status')` in the database, then read the newest row of `net._http_response`. It shows whether Telegram is delivering. No errors and nothing pending means the messages are going to another chat.

## Decided, and left for later

- Later: shared family accounts, carrying unused money into the next month.
- `settings.monthly_budget`, `settings.weekly_goal` and `labels.icon` are left from version 1 and no longer used.
