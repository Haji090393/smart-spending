# Changelog

## A budget for each label (1 January 2027)

- The budget of a month gives each label its own amount, such as Eating out or Transport, for one objective after the other. A wallet is the sum of its labels. What a wallet had before stays as "Not split yet" until it is given to labels.
- Each label shows what it used in the month before. What is left to give out stays in view.
- Money out shows the budget of each objective, and of each label once an objective is chosen, with what is most used up first. A tap on a label lists only its spending. Earlier months keep the budget they had.
- **Suggest a split** fills in the whole month from one total: the emergency fund first, with all of the 20% for savings until its target is reached, then bills at what they cost last month, then everyday labels by fixed shares. Amounts that were typed stay, and the rest is fitted around them. Rent is asked for, not guessed. In Business it is the reserve fund, then what each label used last month.
- From the last day of a month, Report shows the planned and the actual share of each label, with the largest difference first, and what was left or overspent. The message that evening names the two labels furthest from plan.
- The first month uses fixed shares. After that, **Suggest a split** goes from the month before: each everyday label gets the middle between its planned and its actual share, and what was left over goes to the emergency fund. When more was spent than planned, savings stay and everyday labels shrink. It needs at least 10 days with spending; otherwise it uses the fixed shares.
- After a spending is added, the app and Telegram say what is left for its label.
- The budget of the running month can be changed the same way, from Budget.
- New suggested label Fashion in Personal and Family, and Investment in Family. Clothes and shoes go to Fashion.
- Needs migration `0013_label_budgets`, then the bot, then the website.

## Real balances (31 December 2026)

- "You have" no longer includes cash that was never counted.
- Tap an account in Money in to enter its real balance. It is used until the next notification of that account.
- Accounts that send no balance, such as an e-wallet, savings or another bank, can be added by hand.
- Needs migration `0012_real_balances`, then the website. The bot doesn't change.

## Refunds and cash (31 December 2026)

- A refund comes off the spending it belongs to, in full or in part, and is not money in. When the bank says it is a refund and the amount matches one spending of the last 60 days, it is linked by itself, with Undo. Otherwise Telegram and To check ask which spending it was for.
- A ride that Grab charges, refunds and charges again counts once, at the last price. A refund told by both an app and the bank counts once.
- Cashback, such as from ShopBack, is listed but is not money in. One tap changes that.
- Cash follows what is taken out, put into the bank, paid back and spent, from the last count on. It can be counted in Money in as well as with `cash 200k`. Spending that names an e-wallet, a card or a transfer is not taken off the cash, and "Paid in cash" changes it.
- "You have" is the same in Money in and Report, and includes the cash.
- Needs migration `0011_refunds_and_cash`, then the bot, then the website. The migration also corrects the refunds, cashback and withdrawals that are there already.

## Faster to open, and less to read (28 December 2026)

- The app's own files are kept on the phone, so it opens without asking the server for them, also without a connection. A new version is fetched in the background and used the next time the app is opened or shown again. Spending is never kept this way.
- Opening the app asks for each day of spending once, not up to 5 times.
- Money out starts with what is left to spend this month, over all objectives with a monthly amount.
- In To check, a label that was guessed right is confirmed in one tap.
- Spending without a bank record no longer says so in the list. The filters stay on one line.
- Only the website changes. No migration is needed.

## Monthly report (28 December 2026)

- The report opens on the month. First three numbers: the bank balance, the speed of spending against the plan, and what will be left over. A tap shows how that is worked out.
- Then what changed in each category against a usual month, grouped by objective. One objective on its own also shows why: how often, or how much each time.
- Earlier months can be opened the same way. The weekly report is one tap away and works as before.
- Only the website changes. No migration is needed.

## Suggested labels (28 December 2026)

- Personal and Family have an Entertainment label in Joy. In Personal it replaces Fun, and keeps its spending and limit.
- Family has a Transport label in Home, and no longer suggests School fees.
- Needs migration `0010_entertainment_transport`. It removes School fees from Family only where nothing uses it.

## Paybacks, To check and cash (27 December 2026)

- A bill that friends pay back counts only as the own share. The rest is listed under "Owed to you" in Money in. Set it with "They’ll pay me back" on a spending or in Telegram.
- Money that comes in can be matched to a bill, in part or from several friends. It is then neither spending nor money in. What is paid in cash, or never paid back, is closed in one tap.
- To check is one number, on the Money out tab: spending without a label, labels guessed for a new shop, open questions, possible double counts, and bank money that moved without a record. It looks at the last 30 days. `/check` goes through them in Telegram.
- At 22:00 Telegram says how many are left, and nothing when there are none. It can be turned off in Alerts.
- On Sundays at 22:00 Telegram asks how much cash there is and lists what is owed. `cash 200k` can be sent at any time. A cash withdrawal is neither spending nor money in, and what went out unlogged since the last count can be saved in one tap.
- Shopee, TikTok Shop, Grab, Be, Green SM, ChatGPT, Claude, Apple, Google, phone, internet, electricity and water payments are named from the bank's text. Water goes to Family when there is one.
- An Apple or Google charge is named once and known the next month by its amount. Other payments that return after a month are asked about once. The bot says when a monthly price changes or a payment doesn't come.
- Needs migration `0009_paybacks`, then the bot soon after, because the 22:00 schedule changes, then the website.

## Clean structure (27 December 2026)

- The code is sorted into folders: one file for each screen, the rules shared by the app and the bot in `public/js/shared`, and the bot and the styles in several files. Nothing works differently because of it.
- The new look, the payments and the rebuilt image reading of 2.1.0 are together in one version. The weekly report of all objectives has the new look too.

## New look, types and month budgets (27 December 2026)

- New look: white with pastel pink and round shapes. In every list, the colour of the round picture is the objective and the picture is the type. The app is light, unless Dark or Same as phone is chosen in Account.
- Personal has a Food wallet with Groceries, Eating out, and Cafés & bars. Health is now Wellbeing, with Self-care, Medical and Fitness. Bills is split into Home bills, Phone and Subscriptions, in Family too. Existing labels are renamed or moved, and keep their spending.
- A spending can be marked as paid for someone else. It keeps its type and counts in Giving. Words such as "mời bạn" or "dinner for friends" set it, and Telegram has a button for it.
- "cho" (for) is no longer read as "chợ" (market), so "quà cho mẹ" is a gift.
- Each month keeps its own budget. At 22:00 on the last day of a month, Telegram asks for the next one, and up to 3 more evenings while it isn't set. The budget can be kept in one tap or changed in the app.
- Needs migration `0008_types_and_budgets`, then the bot, then the website.

## Money in and out (27 December 2026)

- The Spending and Money pages are now Money out and Money in. Money out lists the spending of all objectives together. Each row shows its objective and whether it matches a bank or Grab record. Filters show one objective, what needs checking, or what isn't counted.
- Money in shows how much there is, from the newest balance of each bank account, and everything that came in.
- Money moved between the person's own bank accounts counts as neither spending nor money in. Two notifications for the same amount, one out and one in, within 30 minutes are taken as a transfer, and so is one that names the other account. Any other can be marked in Telegram or the app, and changed back.
- Quick add in the app finds the objective and label from the words, as Telegram does.
- The bank's balance is compared between notifications. When money moved without a notification, the bot warns in Telegram and can save it as spending. The first notification only sets the starting balance.
- `/money` in Telegram lists the last 7 days.
- A payment typed after its notification was saved can be joined with it in one tap. A second app that is up to 3 hours late is asked about instead of counted again.
- A refund whose description says the order was cancelled is read as money in.
- The amount, description, balance and last 4 digits of the account are kept. The full text of a notification still isn't.
- Needs migration `0007_money`. The website also gets the labelling of 26 December in its quick add.

## Payments from iPhone notifications (bot only, 26 December 2026)

- `/auto` in Telegram gives the steps and a private key for an iPhone shortcut (iOS 27 or later) that sends payment notifications to the bot. `/auto_off` stops it.
- Fixed rules read Techcombank and Grab. MSB, Be and other apps are read when their text follows a common format, and the bot says so when it can't.
- A payment announced by both a bank and Grab is saved once. When it isn't clear, the bot asks first. Money coming in is never saved, and a possible refund is pointed out.
- Every notification that arrives is shown in Telegram, also when nothing is saved. Login codes are hidden and account numbers shortened.
- Needs migration `0006_payments`. The website does not change.

## Telegram labelling (26 December 2026)

- A message can name its objective anywhere: `2tr lunch for business` goes to Business.
- Business has a Meals label in Operations. Needs migration `0005_business_meals`.
- Change label in Telegram can also move a spending to another objective, and the choice is remembered for the same words.
- A spending that names no objective, and fits no label in the main one, goes to another objective with a fitting label, such as Ads in Business.

## 2.1.0 (26 December 2026)

- Reading images is rebuilt. In a photo, the paper is cut out, turned upright and flattened before it is read. Payment screens with a heading and value on one line, fees, tax and wrapped item names are understood. Handwriting still can't be read.
- The spending and scan forms have an objective, which also decides the labels to choose from.
- Splitting a receipt shares fees, tax and discounts between the labels, so it adds up to what was paid.
- The weekly report can show one objective or all of them together.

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
