// Payments from the phone's notifications.
// deno-lint-ignore-file no-explicit-any
import { formatMoney } from '../../../public/js/shared/money.js';
import { monthlyFor } from '../../../public/js/shared/recurring.js';
import { appOf, readPayment, showNotification } from '../../../public/js/shared/payments.js';
import { placeFor } from '../../../public/js/shared/placing.js';
import { ask, choices, db, everything, mine, vietnamDay } from './database.ts';
import { askMonthly, paidAgain } from './monthly.ts';
import { friendButtons } from './paybacks.ts';
import { refundAnswers } from './refunds.ts';
import { confirm, redraw } from './saved.ts';
import { env, say, sayAgain, sha256, telegram } from './telegram.ts';

const newKey = () =>
  [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function connectPhone(chat: number, user: string) {
  const key = newKey();
  await ask(
    db.from('payment_keys').upsert({
      user_id: user,
      key_hash: await sha256(key),
      created_at: new Date().toISOString(),
      used_at: null,
    }),
  );
  const address = `${env('SUPABASE_URL')}/functions/v1/telegram/payment`;
  return say(
    chat,
    `Log payments from your iPhone's notifications. You need iOS 27 or later.

1. In Shortcuts, tap +, then Edit > Automation > Notification. Choose your banks and the apps you pay in, such as Grab, Be, Green SM, Shopee and TikTok. Add no filter.
2. Add the action Get Contents of URL and paste the address (first button below).
3. Open that action's options. Set Method to POST and Request Body to JSON.
4. Add a Text field named key, and paste your key as its value (second button).
5. Add three more Text fields, named app, title and text. For each value: tap it, tap Select Variable, and choose Notification (it may be called Shortcut Input). Then tap the blue word that appears and choose:
• app → App
• title → Title
• text → Body
6. Turn off Confirm Before Run. In the shortcut's Info > Privacy, turn on Allow Running When Locked. If your iPhone asks about the connection, choose Always Allow.

I'll write here when the first notification arrives.

Every notification from the apps you choose is sent to Smart Spending. I show each one here, without login codes and full account numbers. It keeps the amount, a short description, the last 4 digits of the account and the balance, to notice when one is missing. Money coming in and offers are not saved as spending.

Keep the key private. Send /auto again for a new key, or /auto_off to stop.`,
    [
      [{ text: 'Copy the address', copy_text: { text: address } }],
      [{ text: 'Copy your key', copy_text: { text: key } }],
    ],
  );
}

export async function payment(body: any) {
  const key = typeof body?.key === 'string' ? body.key.trim() : '';
  const [found] = /^[0-9a-f]{48}$/.test(key)
    ? await ask(
        db
          .from('payment_keys')
          .select('user_id,used_at')
          .eq('key_hash', await sha256(key)),
      )
    : [];
  if (!found) return Response.json({ ok: false, problem: 'Unknown key' }, { status: 401 });
  const user: string = found.user_id;
  const chat = (await ask(mine('telegram_accounts', user, 'chat_id').maybeSingle()))?.chat_id;
  const tell = (text: string, buttons?: unknown[][]) => (chat ? sayAgain(chat, text, buttons) : undefined);
  await ask(db.from('payment_keys').update({ used_at: new Date().toISOString() }).eq('user_id', user));
  if (!found.used_at)
    await tell('📱 Your iPhone is connected. Payments from its notifications will show up here.');
  let gap: string | undefined;
  try {
    gap = await savePayment(user, chat, body, tell);
  } catch (error) {
    console.error('payment', error);
    await tell(
      `${appOf(body.app).name} sent this, but I could not save it. If you paid something, send it like “45k lunch”.\n\n${showNotification(body)}`,
    );
    return Response.json({ ok: false, problem: 'Not saved' }, { status: 500 });
  }
  if (gap && chat) {
    // The phone gets its answer now. The warning waits for notifications that
    // may still be on their way.
    const warning = warnOfGap(user, chat, gap).catch((error) => console.error('gap', error));
    const runtime = (globalThis as any).EdgeRuntime;
    if (runtime?.waitUntil) runtime.waitUntil(warning);
  }
  return Response.json({ ok: true });
}

// The bank's balance moved more than its notifications explain.
async function warnOfGap(user: string, chat: number, id: string) {
  await new Promise((resolve) => setTimeout(resolve, Number(env('GAP_WAIT_MS') || 20000)));
  // Several notifications can lead here, so the first one claims the warning.
  const [row] = await ask(
    db
      .from('payments')
      .update({ gap_message_id: 0 })
      .eq('id', id)
      .eq('user_id', user)
      .neq('gap', 0)
      .is('gap_message_id', null)
      .select(),
  );
  if (!row) return;
  const amount = formatMoney(Math.abs(row.gap));
  const bank = appOf(row.app).name;
  const sent =
    row.gap < 0
      ? await sayAgain(
          chat,
          `⚠️ ${amount} left ${bank} without a notification reaching me, since the one before. It can be one payment or several. Please check your ${bank} app.`,
          [[{ text: 'Save it as spending', callback_data: `gap:${id}` }]],
        )
      : await sayAgain(
          chat,
          `⚠️ ${amount} came into ${bank} without a notification reaching me, since the one before. It is not counted as spending.`,
        );
  if (sent.result?.message_id)
    await ask(
      db.from('payments').update({ gap_message_id: sent.result.message_id }).eq('id', id).eq('user_id', user),
    );
}

// Saves one notification. Returns its id when money moved unseen before it.
async function savePayment(
  user: string,
  chat: number | undefined,
  body: any,
  tell: (text: string, buttons?: unknown[][]) => unknown,
): Promise<string | undefined> {
  const part = (name: string) => String(body[name] ?? '').slice(0, 2000);
  const notification = {
    app: part('app'),
    title: part('title'),
    subtitle: part('subtitle'),
    text: part('text'),
  };
  if (!`${notification.title}${notification.subtitle}${notification.text}`.trim()) {
    await tell(
      "A notification arrived without its text. In the shortcut, check that title and text use the notification's Title and Body, and that your bank app shows previews in Settings > Notifications.",
    );
    return undefined;
  }
  const read = readPayment(notification);
  // Every notification is shown, so the person can see that none is missing.
  const original = showNotification(notification);
  if (read.kind === 'ignore') {
    await tell(`${read.app.name} sent this. Nothing was saved.\n\n${original}`);
    return undefined;
  }
  if (read.kind === 'unsure') {
    await tell(
      `${read.app.name} sent a notification with an amount that I can't read. If you paid something, send it like “45k lunch”.\n\n${original}`,
    );
    return undefined;
  }
  const today = vietnamDay(new Date());
  const [all, history, monthly] = await Promise.all([
    everything(user, today),
    choices(user),
    ask(mine('monthly_payments', user)),
  ]);
  const { scope, label_id, guessed } = placeFor(read.note, all.data, history);
  const row = {
    amount: read.amount,
    note: read.note,
    shop: '',
    label_id,
    objective_id: scope.objective.id,
    spent_on: today,
    guessed,
  };
  // A payment that comes every month has the name and label it was given.
  const known =
    read.kind === 'out' && !read.cash && !read.topUp
      ? monthlyFor(monthly, { note: read.note, amount: read.amount, day: today })
      : null;
  if (known) {
    row.note = known.name;
    if (all.data.labels.some((l: { id: string }) => l.id === known.label_id))
      Object.assign(row, { label_id: known.label_id, objective_id: known.objective_id, guessed: false });
  }
  const saved = await ask(
    db.rpc('log_payment', {
      p_user: user,
      p_app: read.app.key,
      p_in: read.kind === 'in',
      p_amount: read.amount,
      p_names: read.names,
      p_fingerprint: await sha256(Object.values(notification).join('\n')),
      p_better: !read.app.bank,
      p_top_up: read.topUp,
      p_note: row.note,
      p_label: row.label_id,
      p_objective: row.objective_id,
      p_day: today,
      p_balance: read.balance ?? null,
      p_account: read.account ?? null,
      p_bank: Boolean(read.app.bank),
      p_mentions: read.mentions ?? [],
    }),
  );
  if (read.cash && ['saved', 'asked', 'in'].includes(saved.result)) {
    await ask(db.rpc('mark_cash', { p_id: saved.id, p_user: user }));
    saved.result = 'cash';
  }
  if (read.returned && saved.result === 'in') {
    const settled = await ask(
      db.rpc('settle_returned', {
        p_id: saved.id,
        p_user: user,
        p_as: read.returned,
        p_names: read.app.bank ? read.names : [read.app.key],
      }),
    );
    Object.assign(saved, settled);
  }
  if (saved.result === 'saved' && row.guessed)
    await ask(db.from('spendings').update({ guessed: true }).eq('id', saved.id).eq('user_id', user));
  const price = known && saved.result === 'saved' ? await paidAgain(user, known, read.amount, today) : '';
  const extra = price ? `⚠️ ${price}\n\n${original}` : original;
  await announce({ user, chat, tell, read, row, all, saved, original: extra });
  if (saved.result === 'saved' && chat && !known)
    await askMonthly(chat, user, { ...row, id: saved.id, match: read.note }, monthly);
  return saved.gap_id ?? undefined;
}

// Says what became of a notification: saved, counted once, a transfer, money
// in, or a question.
async function announce({ user, chat, tell, read, row, all, saved, original }: any) {
  const amount = formatMoney(read.amount);

  if (saved.found && chat) {
    const text = `✅ The missing ${amount} arrived after all.`;
    // The warning was already answered with a spending, so this one is extra.
    if (saved.found_spending) {
      const rest = saved.still_missing < 0 ? ` ${formatMoney(-saved.still_missing)} is still missing.` : '';
      await tell(`${text}${rest} You had saved it already, so it may be counted twice.`, [
        [
          {
            text: rest ? 'Keep only the rest' : 'Remove the extra one',
            callback_data: `less:${saved.found}`,
          },
        ],
      ]);
    } else if (saved.found_message_id)
      await telegram('editMessageText', { chat_id: chat, message_id: saved.found_message_id, text });
  }
  // The same amount went the other way in another account, but hours apart.
  const maybe = saved.maybe
    ? `\n${appOf(saved.maybe).name} showed the same amount the other way. If you moved it between your accounts, tap My own transfer.`
    : '';
  const own = read.app.bank ? [[{ text: 'My own transfer', callback_data: `own:${saved.id}` }]] : [];
  if (saved.result === 'transfer') {
    const other = saved.other ? appOf(saved.other).name : 'your other account';
    const [from, to] = read.kind === 'in' ? [other, read.app.name] : [read.app.name, other];
    await tell(
      `↔️ ${amount} moved from ${from} to ${to}. It is your own transfer, so it is not counted as spending or money in.\n\n${original}`,
      [[{ text: 'Not a transfer', callback_data: `real:${saved.id}` }]],
    );
    if (chat && saved.message_id)
      await telegram('editMessageText', {
        chat_id: chat,
        message_id: saved.message_id,
        text: `↔️ ${amount} · Your own transfer, not counted.`,
      });
  }
  if (saved.result === 'cash')
    await tell(
      `💵 ${amount} ${read.kind === 'in' ? 'of cash put into the bank. It is not money in.' : 'taken out as cash. It is not spending until you use it.'}\n\n${original}`,
      [[{ text: 'It wasn’t cash', callback_data: `real:${saved.id}` }]],
    );
  if (saved.result === 'refunded')
    await tell(`↩️ ${amount} refunded, and taken off “${saved.name}”. It is not money in.\n\n${original}`, [
      [{ text: 'Undo', callback_data: `unrefund:${saved.id}` }],
    ]);
  if (saved.result === 'cashback')
    await tell(
      `🎁 ${amount} of cashback came into ${read.app.name}. It is not counted as money in.\n\n${original}`,
      [[{ text: 'It is money in', callback_data: `income:${saved.id}` }]],
    );
  if (saved.result === 'refund')
    await tell(
      `↩️ ${amount} came back to ${read.app.name}. It is not counted as money in. Which spending was it for?\n\n${original}`,
      refundAnswers(saved.id),
    );
  const friends = saved.result === 'in' ? await friendButtons(user, saved.id, read.amount) : [];
  if (saved.result === 'in' && !saved.twin)
    await tell(
      `${amount} came into ${read.app.name}. It is not counted as spending.${friends.length > 1 ? ' Is a friend paying you back?' : ''}${maybe}\n\n${original}`,
      [...friends, ...own],
    );
  if (saved.result === 'in' && saved.twin) {
    await tell(
      `${amount} came into ${read.app.name}, the same amount as “${saved.note || 'a spending'}”. If it's a refund, tap Refund for it. If you moved it between your accounts, tap My own transfer.${maybe}\n\n${original}`,
      [
        [{ text: 'Refund for it', callback_data: `refund:${saved.id}:${saved.twin.slice(0, 8)}` }],
        ...friends,
        ...own,
      ],
    );
  }
  if (saved.result === 'same')
    await tell(`${amount} from ${read.app.name} was already shown, so it is counted once.\n\n${original}`);
  if (saved.result === 'same' && saved.changed && chat && saved.message_id)
    await redraw(chat, user, saved.message_id, saved.twin, all.data);
  if (saved.result === 'asked') {
    const other = saved.app ? appOf(saved.app).name : '';
    const why = (
      {
        app: `${other} already showed the same amount. Is this another payment?`,
        transfer: `The same amount just came into ${other}. Is this a spending?`,
        typed: 'You logged the same amount a short while ago. Is this another payment?',
        top_up: 'This looks like money moved to your e-wallet. Is it a spending?',
      } as any
    )[saved.reason];
    await tell(`${amount} · ${read.note}, from ${read.app.name}\n${why}\n\n${original}`, [
      [
        { text: 'Yes, save it', callback_data: `add:${saved.id}` },
        { text: 'No', callback_data: `skip:${saved.id}` },
      ],
      ...own,
    ]);
  }
  if (saved.result === 'saved' && chat) {
    const message_id = await confirm(
      chat,
      user,
      { ...row, id: saved.id },
      all,
      `${maybe.trim()}${maybe ? '\n\n' : ''}${original}`,
      Boolean(read.app.bank),
    );
    if (message_id)
      await ask(db.from('payments').update({ message_id }).eq('id', saved.id).eq('user_id', user));
    // Another app may have described it better while the message was on its way.
    const [now] = await ask(mine('spendings', user).eq('id', saved.id));
    if (message_id && now && now.note !== row.note) await redraw(chat, user, message_id, saved.id, all.data);
  }
}
