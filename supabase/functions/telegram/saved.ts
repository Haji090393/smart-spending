// The message about a saved spending, and the buttons under it.
// deno-lint-ignore-file no-explicit-any
import { boughtSupplies, crossedLimits, leftLine } from '../../../public/js/shared/alerts.js';
import { formatMoney } from '../../../public/js/shared/money.js';
import { paidOf } from '../../../public/js/shared/payments.js';
import { limitsOf, scopeOf, scopes } from '../../../public/js/shared/plan.js';
import { ask, db, type Label, mine } from './database.ts';
import { sayAgain, telegram } from './telegram.ts';

// One objective's labels, then a way to the other objectives.
export const labelButtons = (id: string, data: any, scope: any) => {
  const pairs = (buttons: unknown[]) =>
    Array.from({ length: Math.ceil(buttons.length / 2) }, (_, i) => buttons.slice(i * 2, i * 2 + 2));
  return [
    ...pairs(
      scope.labels
        .slice(0, 40)
        .map((l: Label) => ({ text: l.name, callback_data: `set:${id}:${l.id.slice(0, 8)}` })),
    ),
    ...pairs(
      scopes(data)
        .filter((s) => s.objective.id !== scope.objective.id)
        .map((s) => ({ text: `${s.name} →`, callback_data: `move:${id}:${s.objective.id.slice(0, 8)}` })),
    ),
  ];
};

export const scopeWith = (data: any, row: any) =>
  scopes(data).find((s) => s.all([row]).length) ?? scopeOf(data);

// "Food · Eating out", with the objective when there are several.
function place(data: any, row: any) {
  const scope = scopeWith(data, row);
  const label = data.labels.find((l: Label) => l.id === row.label_id);
  return [data.objectives.length > 1 && scope.name, scope.wallet(row)?.name, label?.name ?? 'No label yet']
    .filter(Boolean)
    .join(' · ');
}

// Offered only where it changes something: with a Giving wallet, and for a
// spending that isn't in it already.
function giveButton(data: any, row: any) {
  if (!scopeWith(data, row).isGiven({ ...row, given: true })) return [];
  return [
    [
      {
        text: row.given ? 'It was for me' : 'For someone else',
        callback_data: `give:${row.id}:${row.given ? 0 : 1}`,
      },
    ],
  ];
}

// "600.000đ · dinner", with the own share when friends pay a part.
const amountLine = (row: any) =>
  `${formatMoney(paidOf(row))}${row.note ? ` · ${row.note}` : ''}${row.owed ? `\nYour share: ${formatMoney(row.amount)}. Friends pay back ${formatMoney(row.owed)}.` : ''}${row.refunded ? `\nRefunded: ${formatMoney(row.refunded)}. Left: ${formatMoney(row.amount + row.owed)}.` : ''}`;

const savedButtons = (data: any, row: any, bank = false) => [
  [
    { text: 'Change label', callback_data: `pick:${row.id}` },
    { text: 'Undo', callback_data: `undo:${row.id}` },
  ],
  ...giveButton(data, row),
  [
    {
      text: row.owed ? 'Change my share' : 'They’ll pay me back',
      callback_data: `owe:${row.id}`,
    },
  ],
  ...(bank ? [[{ text: 'My own transfer', callback_data: `own:${row.id}` }]] : []),
];

// Tells the person what was saved, with the limits it crossed and the supplies
// it bought. Returns the id of the message.
export async function confirm(
  chat: number,
  user: string,
  row: any,
  { month, data, settings, supplies }: any,
  original = '',
  bank = false,
): Promise<number | undefined> {
  const scope = scopeOf(data, row.objective_id);
  const label = scope.labels.find((l: Label) => l.id === row.label_id);
  const lines = [`✅ ${amountLine(row)}`, place(data, row)];
  if (settings.alert_limits !== false) {
    const left = leftLine(scope, row, [...month, row]);
    if (left) lines.push(left);
    lines.push(...crossedLimits(limitsOf(scope), month, [...month, row]).map((l: string) => `⚠️ ${l}`));
  }
  for (const { supply, day } of boughtSupplies(supplies, [row])) {
    await ask(db.from('supplies').update({ last_bought: day }).eq('id', supply.id).eq('user_id', user));
    lines.push(`🧺 ${supply.name} marked as bought.`);
  }
  if (original) lines.push('', original);
  const sent = await sayAgain(
    chat,
    lines.join('\n'),
    label
      ? savedButtons(data, row, bank)
      : [
          ...labelButtons(row.id, data, scope),
          ...savedButtons(data, row, bank).map((b, i) => (i ? b : b.slice(1))),
        ],
  );
  return sent.result?.message_id;
}

export async function redraw(chat: number, user: string, message_id: number, id: string, data: any) {
  const [row] = await ask(mine('spendings', user).eq('id', id));
  if (!row) return;
  const [movement] = await ask(mine('payments', user, 'bank').eq('id', id));
  await telegram('editMessageText', {
    chat_id: chat,
    message_id,
    text: `✅ ${amountLine(row)}\n${place(data, row)}`,
    reply_markup: { inline_keyboard: savedButtons(data, row, movement?.bank) },
  });
}
