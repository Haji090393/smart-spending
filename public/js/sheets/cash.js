// Counting the cash there is. What is missing can be saved as spending.
import * as db from '../data/db.js';
import { refresh, scope, state } from '../data/state.js';
import { unloggedCash } from '../shared/cash.js';
import { today } from '../shared/dates.js';
import { formatMoney } from '../shared/money.js';
import { amountInput, optionalAmount } from '../ui/inputs.js';
import { busy, closeSheet, field, form, h, sheet, toast } from '../ui/ui.js';

export function cashSheet() {
  const { input, hint } = amountInput(null, { required: true, placeholder: 'Such as 200k, or 0' });
  sheet(
    'Your cash',
    form(
      {},
      async (f) => {
        const now = optionalAmount(f.amount.value);
        if (now === null) throw new Error('Enter how much cash you have, such as 200k, or 0.');
        const unlogged = unloggedCash(await db.cashNow(), now);
        await db.insert('cash_counts', [{ amount: now, unlogged }]);
        closeSheet();
        await refresh();
        toast(
          `You have ${formatMoney(now)} in cash.${unlogged ? ` ${formatMoney(unlogged)} went out without being logged.` : ''}`,
          unlogged > 0 && {
            name: 'Save it as spending',
            run: () => busy(null, () => saveUnlogged(unlogged)),
          },
        );
      },
      state.cash?.counted && h('p', { class: 'block' }, `There should be ${formatMoney(state.cash.amount)}.`),
      field('How much cash do you have now?', input, hint),
      h(
        'p',
        { class: 'hint' },
        'From now on it follows what you take out of the bank and what you log as paid in cash.',
      ),
      h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'main' }, 'Save')),
    ),
  );
}

// This cash was gone before the count, so it is not taken off again.
async function saveUnlogged(amount) {
  await db.insert('spendings', [
    {
      amount,
      note: 'Cash spending',
      objective_id: scope().objective.id,
      spent_on: today(),
      source: 'quick',
      cash: false,
    },
  ]);
  await refresh();
  toast(`Saved ${formatMoney(amount)}.`);
}
