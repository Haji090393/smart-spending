# Smart Spending

A phone-friendly web app for logging daily spending in Vietnamese đồng with almost no typing, and planning it with wallets.

**Open it:** https://smart-spending-ten.vercel.app · **Telegram bot:** [@haji_spending_bot](https://t.me/haji_spending_bot)

- **Money out:** all spending in one list, with its objective and whether it matches a bank record. Type `45k lunch`, tap a favourite, or scan a receipt or payment screenshot and confirm.
- **Budget:** two layers above labels. An objective (Personal, Family or Business) has wallets, and a wallet has labels. The app suggests 7 or 8 wallets for each objective. Each month has its own budget, and Telegram asks for the next one on the last evening of the month.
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
