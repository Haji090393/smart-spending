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
- **Own share and owed:** `spendings.amount` is what the person spent themselves and `spendings.owed` what friends pay back. Together with `spendings.refunded` they are what was paid (`paidOf()`). `paybacks` holds what came back.
- **Refund:** money a shop gave back. `refunds` links it to its spending, whose `amount` goes down and `refunded` goes up. `payments.returned` is `refund` or `cashback`, and `settled` means nobody has to look at it.
- **Cash:** the view `cash_now`: the last count, then withdrawals, deposits, cash paybacks and spending paid in cash (`spendings.cash`) without a bank record. Before any count it starts at 0 with the first withdrawal, and is not part of "You have".
- **To check:** what `toCheck()` in `payments.js` finds in the last 30 days. `spendings.guessed` is a label the bot chose for a shop it didn't know, and `checked` means the person looked at it.
- **Monthly payment:** a row in `monthly_payments`, found again by its name in the bank's text and its amount.
- **Month budget:** the amounts of one objective for one month, in `month_budgets`: the month, its wallets and its labels. A month without a row goes on with the newest row before it.
- **Fixed cost:** a label such as rent. It counts in the month and stays out of the weekly goal.
- **Speed:** everyday spending a day in a month, without fixed costs and large purchases (a tenth of the plan or more).
- **Left over:** what stays of the plan at the end of the month at this speed, after fixed costs still to pay. It is not the bank balance.
- **Usual:** the average of up to 3 full months before, over the same days.
- **Target:** an amount to save with one label.

## Rules that must stay true

- Amounts are whole đồng. Days are local calendar days, written `YYYY-MM-DD`.
- Money coming in is listed but never counts as spending or changes a budget.
- Money moved between the person's own bank accounts (`payments.state` `transfer`) is neither spending nor money in. `mark_transfer` sets it and takes it back.
- `place_payments` keeps the bank's own order in `placed_at`, because notifications can arrive out of order. A `gap` is money that moved unseen just before that row.
- Money that a friend pays back is neither spending nor money in. Only what goes beyond the amount owed is money in. The app and the bot never link it without asking.
- A refund and cashback are neither spending nor money in. A refund is linked by itself only when the text says it is one, it is exactly what was paid, and only one kind of spending fits. Otherwise it stays in To check. The same refund told by an app and by the bank counts once.
- A refund comes off the own share first, then off what friends still owe.
- Compare a spending with a bank movement by `paidOf()`, never by `amount` alone.
- Cash taken out of the bank or put into it is neither spending nor money in (`payments.cash`). "You have" is the newest balance of each account plus counted cash, the same on every screen (`balancesOf()`).
- A balance the person enters (`balance_entries`) counts until a newer notification of that account. An account with a `name` has no notifications and stays as entered.
- One message at 22:00 Vietnam time (`telegram-night`): what is left to check, on Sundays the cash and what is owed, then the next month's budget. It stays silent when there is nothing.
- Money set aside never counts as spending, in any total, goal, limit or report.
- Left to spend = monthly amount − `save` wallets − spending. Weekly goal suggestion = what is left after `save` wallets and fixed costs, × 12 / 52.
- A given spending counts once: in the Giving wallet, and not in its own label's wallet or limits. Where no wallet is marked `giving`, `given` changes nothing.
- Read amounts through `budgetAt()` and write them with `saveBudget()` in the app. `monthly_amount` and `weekly_goal` in `objectives`, `monthly_amount` in `wallets` and `monthly_limit` in `labels` are only the start for a month before any row.
- In the plan of a month, a wallet gets what its labels need (`walletAmount()`). An amount for the whole wallet stays until the labels need more, and its rest is "Not split yet".
- A suggested split (`suggest.js`) goes in this order: the emergency fund until its target, other savings, bills, everyday labels. It never changes an amount the person typed, and uses all of the month in Personal and Family. Its shares are the numbers in `templates.js`, which add up to the share of each wallet.
- Once a month can be learned from (`canLearn()`: its labels had amounts, and 10 days have spending), the next split gives each everyday label the middle between its planned and actual share. What is free goes to savings, and what lacks comes off everyday labels, never off savings.
- Planned and actual shares (`monthShares()`) are percent of the whole month's amount, and are shown from the last day of the month.
- The lines of `budgetLines()` add up to all spending of the objective.
- The next month's budget is asked at 22:00 Vietnam time on the last day of a month, and on the first three days while it has no row.
- "cho" means "for". Only "chợ" and "đi chợ" are the market.
- Left over = left to spend − fixed costs still to pay − speed × days left, rounded to 10.000đ for each objective, so that the objectives add up. It is shown from day 7. A fixed cost without an amount is expected to cost what it did last month.
- The bank balance is known for each account, not for each objective, so the report shows it only for this month and all objectives.
- A category changed when it moved by more than 50.000đ and at least 10%. Fixed costs are compared only in a finished month.
- A spending's objective comes from its label's wallet, then from its own `objective_id`, then the main objective.
- Deleting a label or a wallet never deletes spending.
- Images are read on the device and never uploaded.
- The text of a phone notification is shown to its owner in Telegram and then dropped. It is never stored in the database or written to the logs. Only the amount, description, balance and last 4 digits of the account are kept, in `payments`. Login codes are never shown.
- Every table has row level security. The bot uses the service key, so every query there must name the person.
- The Content-Security-Policy in `vercel.json` blocks inline styles, inline scripts and other hosts. Set styles with classes or `el.style`.
- `sw.js` keeps the app's files on the phone, so a phone can use the version before for one more visit. Migrations must stay safe for it. It keeps no spending, and is left out on `localhost`; use `127.0.0.1` to try it.
- Text goes on the page through `h()` in `ui/ui.js`, never as HTML.

## Where things are

| Folder or file | What it holds |
|---|---|
| `public/index.html` | The empty page. Every screen is built in JavaScript with `h()` |
| `public/js/app.js` | Starting, navigation, and which screen is shown |
| `public/js/screens/` | One file for each screen: Money out, Money in, Budget, the budget of a new month, Report, Supplies, setup, signing in |
| `public/js/sheets/` | What slides up over a screen: a spending, a scanned image, favourites, a bank movement, what is left over, editing the budget, alerts, account |
| `public/js/shared/` | The rules, used by the app **and** the bot. They must not use browser features |
| `public/js/data/` | `db.js` talks to Supabase. `state.js` holds what the app knows and loads it |
| `public/js/ui/` | `ui.js` builds elements, rows and sheets. `inputs.js` has inputs that several screens share. `icons.js` has the picture of each type |
| `public/js/images/` | `ocr.js` finds, turns and flattens the paper in a photo and reads it in four ways. `receipt.js` turns that text into details, which the readings vote on |
| `public/js/theme.js` | The light or dark choice. A plain script in the head, so that it runs before the page is drawn |
| `public/css/` | `base`, `components`, `forms`, `frame`, `report`, `setup`. Loaded in that order, and later files win |
| `supabase/functions/telegram/` | The bot. `index.ts` has the routes, `messages.ts` what a person writes, `buttons.ts` what the buttons do, `payments.ts` the phone's notifications, `paybacks.ts` what friends owe, `refunds.ts` what shops gave back, `monthly.ts` payments that return, `review.ts` To check and cash, `schedule.ts` the evening messages |
| `scripts/` | `build.mjs` copies the libraries and writes `public/sw.js` from `sw.js`, with a version that changes with any file. `serve.mjs` is the local server |
| `supabase/migrations/` | The database, in order. Never change one that was applied |
| `test/`, `e2e/` | The rules, one file for each topic, and whole scenarios through the bot, the database and the app |

In `public/js/shared`:

| File | What it holds |
|---|---|
| `plan.js` | The sums over objectives, wallets, labels and month budgets |
| `templates.js` | The objectives there are, and the wallets and labels suggested for each |
| `suggest.js` | The suggested split of a month's amount over the labels. Only the app uses it |
| `shares.js` | The planned and actual share of each label in a month |
| `placing.js`, `labels.js` | Finding the objective and the label from words |
| `insight.js` | The monthly report: speed, left over, and what changed. Only the app uses it |
| `report.js`, `alerts.js` | Weekly report, limits, evening message |
| `payments.js` | Reading payment notifications, and the list of money in and out |
| `recurring.js`, `cash.js` | Payments that return each month, cash counts, and what was paid in cash |
| `money.js`, `dates.js` | Reading amounts, and dates |

A file imports only from its own folder or one further down this list: `app.js`, `screens` and `sheets`, `ui`, `data`, `shared`. A screen that has to call back up uses `app.render()` and `app.go()` from `state.js`.

## Code style

- One file for one subject. Split a file when it starts to cover a second one.
- Layout follows [Prettier](https://prettier.io) with `.prettierrc.json`. It isn't installed here: run `npx prettier@3 --write public scripts test supabase/functions`.
- Each file opens with a comment that says what it is for. Other comments say why, not what.

There is no framework and no bundler. Keep it that way unless asked.

## Design

International and minimal, made soft: one grid, everything flush left, white with pastel pink, round shapes, no shadows, no emoji in the app. The typeface is Inter Tight, and each screen has one large figure, in a pink card. All colours are variables at the top of `public/css/base.css`.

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
