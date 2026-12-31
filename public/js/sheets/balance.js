// The real balance of an account, as the bank's own app shows it.
import * as db from '../data/db.js';
import { refresh, state } from '../data/state.js';
import { formatMoney } from '../shared/money.js';
import { balancesOf } from '../shared/payments.js';
import { amountInput, confirmDelete, optionalAmount } from '../ui/inputs.js';
import { closeSheet, field, form, h, sheet, toast } from '../ui/ui.js';

// a is one account from balancesOf(). Without it, an account is added.
export function balanceSheet(a) {
  const { input, hint } = amountInput(null, { required: true, placeholder: 'Such as 1tr2, or 0' });
  const notified = a && !a.manual;
  sheet(
    a?.name ?? 'Add an account',
    form(
      {},
      async (f) => {
        const amount = optionalAmount(f.amount.value);
        if (amount === null) throw new Error('Enter the balance, such as 1tr2, or 0.');
        const name = a ? a.name : f.name.value.trim();
        if (!name) throw new Error('Enter a name, such as MoMo.');
        if (
          !a &&
          balancesOf(state.balances).accounts.some((x) => x.name.toLowerCase() === name.toLowerCase())
        )
          throw new Error(`${name} is in the list already. Tap it there.`);
        await db.insert('balance_entries', [
          notified ? { app: a.app, account: a.account, amount } : { name, amount },
        ]);
        closeSheet();
        await refresh();
        toast(`${name} has ${formatMoney(amount)}.`);
      },
      a && h('p', { class: 'block' }, `It shows ${formatMoney(a.balance)} now.`),
      !a &&
        field(
          'Name',
          h('input', {
            name: 'name',
            maxLength: 40,
            required: true,
            placeholder: 'MoMo, savings, another bank',
          }),
        ),
      field(a ? 'What is the real balance?' : 'How much is in it?', input, hint),
      h(
        'p',
        { class: 'hint' },
        notified
          ? 'Copy it from your bank’s app. It is used until the next notification, which has the bank’s own balance.'
          : 'This account sends no balance, so it stays as you enter it.',
      ),
      h(
        'div',
        { class: 'actions' },
        a?.manual &&
          h(
            'button',
            {
              type: 'button',
              class: 'danger',
              onclick: (e) =>
                confirmDelete(e.currentTarget, async () => {
                  await db.removeAccount(a.name);
                  closeSheet();
                  await refresh();
                  toast('Deleted.');
                }),
            },
            'Delete',
          ),
        h('button', { type: 'submit', class: 'main' }, 'Save'),
      ),
    ),
  );
}
