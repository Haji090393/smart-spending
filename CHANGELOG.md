# Changelog

## 2.1.0 (27 December 2026)

- The report opens on the month: safe to spend today, a forecast for month end, wallets against an even pace, what changed from a usual month and why, one habit to cut for 4 weeks, and the days logged. Past months work as a review.
- Unpaid fixed costs are held back. The weekly report no longer promises more than the month can pay for.
- Limit alerts follow the day of the month: a wallet that goes too fast warns early, and one that is on course late in the month stays quiet.
- "I spent nothing today", in the report and in the evening Telegram message.
- Telegram's /today and /week show what is safe to spend.
- Needs migration `0006_dashboard`, before the bot and the site.

## Telegram labelling (26 December 2026)

- A message can name its objective anywhere: `2tr lunch for business` goes to Business.
- Business has a Meals label in Operations. Needs migration `0005_business_meals`.
- Change label in Telegram can also move a spending to another objective, and the choice is remembered for the same words.
- A spending that names no objective, and fits no label in the main one, goes to another objective with a fitting label, such as Ads in Business.

## 2.0.1 (26 December 2026)

- Telegram can be connected in three ways: the app, the browser, or a message to copy. The page notices the connection by itself.
- The bot explains how to connect a chat it doesn't know, and has a protected `status` check.

## 2.0.0 (26 December 2026)

- Budgets have two layers above labels: objectives (Personal, Family, Business) and wallets, with 7 suggested wallets each.
- A first-time setup in 6 steps.
- Savings targets, money set aside, and fixed costs outside the weekly goal.
- The report, alerts and Telegram bot work by wallet and objective.
- A new Swiss / International design in coral, with dark mode.

## 1.0.0 (26 December 2026)

- Quick add, favourites, receipt and payment screenshot reading, labels with limits, weekly report, supplies and the Telegram bot.
