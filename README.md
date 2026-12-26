# Smart Spending

A phone-friendly web app for logging daily spending in Vietnamese đồng with almost no typing.

- **Spending:** type `45k lunch`, tap a favourite, or scan a receipt or payment screenshot and confirm.
- **Budget:** a monthly budget, a weekly goal, and labels with monthly limits.
- **Report:** each week against the goal, with tips from fixed rules.
- **Supplies:** household items and when to restock them.
- **Telegram:** log spending by message, and get an evening message with reminders, limits, supplies and the Sunday report.

Images are read on the device with [Tesseract.js](https://github.com/naptha/tesseract.js) and are never uploaded. Supabase handles login and data, and row level security keeps each person's data private.

## Run it

Needs Node.js 22 or later.

```sh
npm install
npm start        # http://localhost:4173
npm test
```

This uses the live Supabase project named in `public/js/config.js`. To use another one, apply `supabase/migrations` to it and set `SUPABASE_URL` and `SUPABASE_KEY` before `npm start`.

There is no bundler. `npm run build` copies the library files into `public/vendor`, and `public` is the finished site. If the Supabase address changes, update it in `vercel.json` too.

## Telegram bot

`supabase/functions/telegram` answers the bot and imports the app's own rules from `public/js`. It needs the secret `TELEGRAM_BOT_TOKEN` and must be deployed with JWT checks off, because it checks its own secrets. After the first deploy, or after changing the token, run `select private.call_telegram('setup')` in the database.
