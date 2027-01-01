# Smart Spending

**One person, one bank account, many purposes. See what you really spend on each.**

On a busy day you pay for your own lunch, the family's groceries and a client's meal, often from the same bank account. The bank shows one long list, so you can't tell whether your life, your home or your work is what costs so much.

Smart Spending splits that list by **objective**: Personal, Family and Business. It is a phone app and a Telegram bot for money in Vietnamese đồng, and most payments log themselves from your bank's notifications.

**Open the app:** https://smart-spending-ten.vercel.app · **Telegram bot:** [@haji_spending_bot](https://t.me/haji_spending_bot)

## Objectives: what the money was for

Here is one made-up day. The bank only says that 2.465.000đ went out.

| You send | Objective | Wallet and label |
|---|---|---|
| `45k lunch` | **Personal** | Food, Eating out |
| `650k groceries for family` | **Family** | Food, Groceries |
| `480k lunch for business` | **Business** | Operations, Meals |
| `1tr2 ads for business` | **Business** | Marketing, Ads |
| `90k grab for business` | **Business** | Operations, Transport |

Split by objective, the same day reads differently:

| Objective | Spent |
|---|---|
| Personal | 45.000đ |
| Family | 650.000đ |
| Business | 1.770.000đ |

It wasn't an expensive day for you. It was a working day. Two of these payments are lunch, so a list by category alone would have mixed them.

**Each objective has its own:**

- **budget** for the month, so a busy month at work doesn't use up your own money on paper
- **wallets**, the parts of that budget, such as Food, Joy or Marketing
- **labels** inside a wallet, such as Groceries or Eating out
- **report**, with what is left and what changed. You can also see all of them together.

A wallet is a plan, not a bank account. Your money stays where it is, and you don't need a second card.

**You don't have to sort everything.** Name `family` or `business` anywhere in a message. For bank payments, the app chooses from the description, and you correct it in a tap or two. It remembers your choice for the next time.

Start with the objectives you need today, even if that is only Personal, and add the others later.

## Who it is for

- **Busy people with more than one role**, who pay for themselves, a home and work in the same day.
- **Freelancers and small shop owners** who use one bank account for both life and business.
- **Whoever pays for the home** and wants rent, food and children apart from their own spending.
- **People who often pay first for friends** and need to know which part was really theirs.

It may not suit you if you:

- use another currency. Amounts are in đồng only.
- want one budget shared by two people. Every account is private to one person for now.
- need bookkeeping or tax reports for a company.
- expect it to move money. It only reads what you send it, and never asks for a bank password or a login code.

## Why the numbers can be trusted

Splitting by purpose only helps when the numbers are right.

| In real life | What the app does |
|---|---|
| Your bank and Grab both announce one payment | It counts once, or the bot asks |
| You move money between your own accounts | It isn't spending |
| A shop refunds you | It comes off that spending, and isn't income |
| You pay the whole bill and friends pay you back | Only your part counts, and the rest is owed to you |
| A payment slips by | With Techcombank and MSB, the bot warns when the balance moved without a record |
| A budget is running out | Telegram tells you when a wallet reaches 80% of its limit |

## Start using it

1. **Create an account** in [the app](https://smart-spending-ten.vercel.app) and choose your objectives in the short setup. The suggested wallets are fine to begin with.
2. **Log one thing.** Type `45k lunch`. This works on any phone.
3. **Connect Telegram** with the bell on the Money out screen, to log by message and get reminders.
4. **Log bank payments by themselves** (iPhone with iOS 27 or later). Send `/auto` to the bot and follow its steps in the Shortcuts app.
5. **Check your balances** in Money in. Tap an account to correct it, and add your cash and other accounts.

How much a notification tells depends on the app that sends it:

| App | What is read |
|---|---|
| Techcombank, MSB | Amount, description and balance |
| Grab, Be, Green SM, Shopee, TikTok Shop, MoMo | Amount and the name of the service |
| Other banks | Often the amount only. Enter the balance by hand |

iOS doesn't promise to pass on every notification, so compare with your bank now and then.

## Your data

- Other users can't see your data. The person who runs the app has technical access to the database.
- Images are read on your phone and never uploaded.
- The shortcut sends the full text of the notifications you choose. The bot shows it to you in Telegram, and the database keeps only the amount, a short description, the balance and the last 4 digits of the account.

## Everything it does

- **Money out:** all spending in one list, with its objective and whether it matches a bank record. Type `45k lunch`, tap a favourite, or scan a receipt or payment screenshot and confirm.
- **Budget:** two layers above labels. An objective (Personal, Family or Business) has wallets, and a wallet has labels. The app suggests 7 or 8 wallets for each objective. Each month has its own budget, with an amount for each label, and Telegram asks for the next one on the last evening of the month. Money out shows what is left of each.
- **Giving:** what you pay for someone else keeps its type, such as Eating out, and counts in Giving.
- **Setup:** a new account goes through 6 short steps to set wallets, a budget and targets. Run it again from the Account screen.
- **Report:** a month shows your bank balance, how fast you spend, what will be left over, and what changed in each category against your usual month, by objective. A week shows the goal, with tips from fixed rules, and each wallet against its plan.
- **Supplies:** household items and when to restock them.
- **Money in:** the balance of each bank account, your cash, and what came in, from phone notifications. Refunds come off their spending, and cashback is not counted.
- **Friends who pay back:** only your own share counts as spending, and the rest is listed as owed to you.
- **To check:** one number for everything that still needs you, with a reminder at 22:00. Telegram goes through them with `/check`.
- **Cash:** Telegram asks once a week how much you have. Send `cash 200k` at any other time.
- **Telegram:** log spending by message, name `business` or `family` anywhere in it to log there, and get an evening message with reminders, limits, supplies and the Sunday report.

Money in a "set aside" wallet, such as savings, never counts as spending. Fixed costs, such as rent, stay out of the weekly goal. These rules and the suggested wallets are in `public/js/shared`.

Images are read on the device with [Tesseract.js](https://github.com/naptha/tesseract.js) and are never uploaded. Supabase handles login and data, and row level security keeps each person's data private.

## Run it

Needs Node.js 22 or later.

```sh
npm install
npm start        # http://localhost:4173
npm test
```

This uses the live Supabase project named in `public/js/config.js`. To use another one, apply `supabase/migrations` to it and set `SUPABASE_URL` and `SUPABASE_KEY` before `npm start`.

| Folder | What it holds |
|---|---|
| `public` | The app: `index.html`, `css`, and `js` with one file for each screen |
| `public/js/shared` | The rules that the app and the bot share |
| `supabase` | The Telegram bot and the database |
| `test`, `e2e` | The tests |

There is no bundler. `npm run build` copies the library files into `public/vendor`, and `public` is the finished site. If the Supabase address changes, update it in `vercel.json` too.

## Telegram bot

`supabase/functions/telegram` answers the bot and imports the app's own rules from `public/js/shared`. It needs the secret `TELEGRAM_BOT_TOKEN` and must be deployed with JWT checks off, because it checks its own secrets. To connect a chat, log in, tap the bell on the Money out screen and follow the steps. After the first deploy, or after changing the token, run `select private.call_telegram('setup')` in the database. To see whether Telegram is delivering messages, run it with `'status'`.

### Payments from iPhone notifications

Send `/auto` to the bot for the steps. A shortcut on the phone (iOS 27 or later) sends the notifications of the chosen apps to `/telegram/payment` with a private key. `public/js/shared/payments.js` reads them with fixed rules, and `log_payment` in the database saves each payment once, even when a bank and Grab both announce it. The bot shows every notification it receives, without login codes and full account numbers. The text itself is not stored in the database. The amount, description, balance and last 4 digits of the account are, for Money in, Money out and `/money`. When the balance shows that money moved without a notification, the bot says so.

## Libraries

| Library | Version | Used for |
|---|---|---|
| [@supabase/supabase-js](https://github.com/supabase/supabase-js) | 2.121.0 | Login and data |
| [tesseract.js](https://github.com/naptha/tesseract.js) | 7.0.0 | Reading images on the device |
| [@tesseract.js-data/vie](https://github.com/naptha/tessdata) | 1.0.0 | Vietnamese for Tesseract |
| [@fontsource-variable/inter-tight](https://fontsource.org/fonts/inter-tight) | 6.0.0 | The typeface |

## More

- `CLAUDE.md`: how the project is built, its rules, the design, and how to release.
- `CHANGELOG.md`: what changed in each version.
