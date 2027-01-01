// Adding, changing and saving a spending.
import * as db from '../data/db.js';
import {
  app,
  labelName,
  labelOf,
  refresh,
  scope,
  scopeWith,
  state,
  suggest,
  walletOf,
} from '../data/state.js';
import { matchLine, rowOf } from '../screens/money-list.js';
import { boughtSupplies, crossedLimits, leftLine } from '../shared/alerts.js';
import { paidInCash } from '../shared/cash.js';
import { today } from '../shared/dates.js';
import { formatMoney } from '../shared/money.js';
import { paidOf } from '../shared/payments.js';
import { limitsOf, scopes } from '../shared/plan.js';
import { sum } from '../shared/report.js';
import { pictureOf } from '../ui/icons.js';
import {
  amountInput,
  confirmDelete,
  labelSelect,
  needAmount,
  objectivePicker,
  optionalAmount,
  whoPicker,
} from '../ui/inputs.js';
import { busy, closeSheet, field, form, h, picture, sheet, toast } from '../ui/ui.js';
import { movementSheet } from './movement.js';

export async function saveSpending(rows, { undo = false } = {}) {
  const before = state.thisMonth;
  // The objective only matters while a spending has no label in a wallet.
  const saved = await db.insert(
    'spendings',
    rows.map((r) => ({
      ...r,
      // Money set aside goes to a bank more often than into a drawer.
      cash:
        r.cash ?? (paidInCash(`${r.shop ?? ''} ${r.note ?? ''}`) && walletOf(r.label_id)?.kind !== 'save'),
      objective_id: walletOf(r.label_id)?.objective_id ?? r.objective_id ?? scope().objective.id,
    })),
  );
  state.choices = [...saved.filter((r) => r.label_id), ...state.choices];
  const bought = boughtSupplies(state.supplies, saved);
  for (const { supply, day } of bought)
    Object.assign(supply, await db.update('supplies', supply.id, { last_bought: day }));
  await refresh();
  const aside = saved.every((r) => walletOf(r.label_id)?.kind === 'save');
  // Says where it went, unless that is the filtered objective or the main one.
  const elsewhere = scopes(state).find(
    (s) => s.objective.id !== scope(state.filter).objective.id && s.all(saved).length === saved.length,
  );
  const now = saved.length === 1 && state.thisMonth.find((r) => r.id === saved[0].id);
  const messages = [
    `${aside ? 'Set aside' : 'Saved'} ${formatMoney(sum(saved))}${elsewhere ? ` in ${elsewhere.name}` : ''}.`,
    ...scopes(state).flatMap((s) => crossedLimits(limitsOf(s), before, state.thisMonth)),
    now ? leftLine(scopeWith(now), now, state.thisMonth) : '',
  ].filter(Boolean);
  const owed = saved.reduce((all, r) => all + r.owed, 0);
  if (owed) messages.push(`${formatMoney(owed)} is owed to you.`);
  if (saved.some((r) => scopeWith(r).isGiven(r))) messages.push('It counts in Giving.');
  if (bought.length) messages.push(`Marked as bought: ${bought.map((b) => b.supply.name).join(', ')}.`);
  toast(
    messages.join(' '),
    undo &&
      !bought.length && {
        name: 'Undo',
        run: () =>
          busy(null, async () => {
            await db.remove(
              'spendings',
              saved.map((r) => r.id),
            );
            await refresh();
            toast('Removed.');
          }),
      },
  );
}

// The label that the bot guessed is right: no need to open the spending.
export async function confirmLabel(row) {
  const saved = await db.update('spendings', row.id, { guessed: false, checked: true });
  state.choices = [saved, ...state.choices];
  await refresh();
  toast(`Kept as ${labelName(row.label_id)}.`);
}

export const quickRow = (amount, note, label_id, objective_id) => ({
  amount,
  note: note.slice(0, 500),
  label_id,
  objective_id,
  spent_on: today(),
  source: 'quick',
});

// What it was, who it was for, and its objective. The types are the ones this
// person uses most, and the rest are one tap away.
const COMMON = [
  'Groceries',
  'Eating out',
  'Cafés & bars',
  'Self-care',
  'Transport',
  'Shopping',
  'Entertainment',
];

function kindPicker(row, note) {
  const box = h('div', {});
  let own = row ? scopeWith(row) : scope();
  let label_id = row?.label_id ?? null;
  let given = row?.given ?? false;
  // Friends pay a part back, so only the own share counts.
  let shared = Boolean(row?.owed);
  const mine = amountInput(row?.owed ? row.amount : null, {
    name: 'share',
    'aria-label': 'Your own share',
    placeholder: 'Such as 200k, or 0',
  });
  if (row?.owed && !row.amount) mine.input.value = '0';
  let all = false;
  const draw = () => {
    const uses = new Map();
    for (const c of state.choices) uses.set(c.label_id, (uses.get(c.label_id) ?? 0) + 1);
    const rank = (l) =>
      l.id === label_id ? 1e6 : (uses.get(l.id) ?? 0) + (COMMON.includes(l.name) ? 0.5 : 0);
    const labels = own.labels.filter((l) => walletOf(l.id)?.kind !== 'save' || l.id === label_id);
    const top = new Set([...labels].sort((a, b) => rank(b) - rank(a)).slice(0, 7));
    const choose = (id) => {
      label_id = id;
      own = id && walletOf(id) ? scope(walletOf(id).objective_id) : own;
      draw();
    };
    const select = all && labelSelect(label_id);
    if (select) select.addEventListener('change', () => choose(select.value || null));
    const value = { label_id, objective_id: own.objective.id, given: true };
    const counts = own.isGiven(value);
    box.replaceChildren(
      ...[
        h(
          'fieldset',
          {},
          h('legend', {}, 'What was it?'),
          h(
            'div',
            { class: 'types' },
            labels
              .filter((l) => top.has(l))
              .map((l) =>
                h(
                  'button',
                  {
                    type: 'button',
                    'aria-pressed': String(l.id === label_id),
                    onclick: () => choose(l.id === label_id ? null : l.id),
                  },
                  picture(pictureOf(l.name, walletOf(l.id)?.name), 24),
                  h('span', {}, l.name),
                ),
              ),
            h(
              'button',
              {
                type: 'button',
                'aria-expanded': String(all),
                onclick: () => {
                  all = !all;
                  draw();
                },
              },
              h('b', {}, all ? 'Fewer' : 'All types'),
            ),
          ),
          select,
        ),
        // Giving is offered only where it changes something. A gift is in
        // Giving already.
        whoPicker(
          shared ? 'shared' : counts && given ? 'other' : 'me',
          (who) => {
            given = who === 'other';
            shared = who === 'shared';
            draw();
          },
          { other: counts, shared: true },
        ),
        shared && field('Your own share', mine.input, mine.hint),
        shared &&
          h(
            'p',
            { class: 'tip' },
            picture('people'),
            h('span', {}, 'Only your share counts as spending. The rest shows as owed to you in Money in.'),
          ),
        counts &&
          given &&
          !shared &&
          h(
            'p',
            { class: 'tip' },
            picture('gift'),
            h(
              'span',
              {},
              'Counts in ',
              h('b', {}, own.giving.name),
              `${walletOf(label_id) ? `, not in ${walletOf(label_id).name}` : ''}.${label_id ? ` It still shows as ${labelName(label_id).toLowerCase()}.` : ''}`,
            ),
          ),
        objectivePicker(own.objective.id, (id) => {
          const to = scope(id);
          label_id =
            to.labels.find((l) => l.name === labelOf(label_id)?.name)?.id ?? suggest(note(), to) ?? null;
          own = to;
          draw();
        }),
      ].filter(Boolean),
    );
  };
  draw();
  return {
    box,
    guess: (id) => {
      if (id === label_id) return;
      label_id = id;
      own = id && walletOf(id) ? scope(walletOf(id).objective_id) : own;
      draw();
    },
    value: () => ({
      label_id,
      objective_id: own.objective.id,
      given: given && !shared && own.isGiven({ label_id, objective_id: own.objective.id, given: true }),
    }),
    // What friends pay back of this total.
    owed: (total) => {
      if (!shared) return 0;
      const share = optionalAmount(mine.input.value);
      if (share === null) throw new Error('Enter your own share, such as 200k, or 0.');
      if (share >= total) throw new Error('Your share is the whole amount. Choose Me instead.');
      return total - share;
    },
  };
}

// preset is a label to start with, for money set aside.
export function spendingSheet(row, preset) {
  const { input, hint } = amountInput(row && paidOf(row), { required: true });
  const aside = preset && labelSelect(preset);
  const text = () => {
    const f = input.form;
    return f ? `${f.shop.value} ${f.note.value}`.trim() : '';
  };
  const kind = !preset && kindPicker(row, text);
  let chosen = Boolean(row ?? preset);
  if (kind)
    kind.box.addEventListener('click', () => {
      chosen = true;
    });
  // Only a spending without a bank record can have been paid in cash.
  const recorded = row && rowOf(row)?.apps.length > 0;
  let cashChosen = Boolean(row) || Boolean(preset);
  const cash = h('input', {
    type: 'checkbox',
    name: 'cash',
    checked: row ? row.cash : !preset,
    onchange: () => {
      cashChosen = true;
    },
  });
  const guess = () => {
    if (!cashChosen) cash.checked = paidInCash(text());
    if (!kind) return;
    if (!chosen) kind.guess(suggest(input.form.shop.value) ?? suggest(input.form.note.value) ?? null);
  };
  sheet(
    row ? 'Spending details' : preset ? 'Add money set aside' : 'Add spending',
    form(
      {},
      async (f) => {
        // What was refunded stays off the total.
        const refunded = row?.refunded ?? 0;
        const total = needAmount(f.amount.value) - refunded;
        if (total < 0 || (total === 0 && !refunded))
          throw new Error(`${formatMoney(refunded)} of this was refunded, so it can’t be less.`);
        const owed = kind ? kind.owed(total) : 0;
        const paid = state.debts.find((d) => d.id === row?.id)?.paid ?? 0;
        if (owed < paid) throw new Error(`Friends already paid back ${formatMoney(paid)}.`);
        const values = {
          amount: total - owed,
          owed,
          ...(kind ? kind.value() : { label_id: aside.value || null }),
          spent_on: f.day.value,
          shop: f.shop.value.trim(),
          note: f.note.value.trim(),
          cash: cash.checked,
        };
        if (row) {
          // The person looked at it, so it needs no check any more.
          await db.update('spendings', row.id, { ...values, guessed: false, checked: true });
          if (values.label_id) state.choices = [values, ...state.choices];
          await refresh();
          toast('Changes saved.');
        } else {
          const name = values.note || values.shop;
          if (f.favourite.checked && !name) throw new Error('Add a shop or a note to name the favourite.');
          await saveSpending([values]);
          if (f.favourite.checked) {
            state.favourites.push(
              ...(await db.insert('favourites', [
                { name: name.slice(0, 40), amount: total, label_id: values.label_id },
              ])),
            );
            app.render();
          }
        }
        closeSheet();
      },
      row &&
        h(
          'div',
          { class: 'between field' },
          h('b', { class: 'grow' }, row.shop || row.note || labelName(row.label_id)),
          matchLine(rowOf(row)),
        ),
      field('Amount', input, hint),
      row?.refunded > 0 &&
        h(
          'p',
          { class: 'hint' },
          `${formatMoney(row.refunded)} was refunded, so ${formatMoney(row.amount + row.owed)} is left.`,
        ),
      kind ? kind.box : field('Label', aside),
      field(
        'Date',
        h('input', {
          type: 'date',
          name: 'day',
          required: true,
          max: today(),
          value: row?.spent_on ?? today(),
        }),
      ),
      field(
        'Shop or person',
        h('input', { name: 'shop', maxLength: 120, value: row?.shop ?? '', oninput: guess }),
      ),
      field('Note', h('input', { name: 'note', maxLength: 500, value: row?.note ?? '', oninput: guess })),
      h('label', { class: 'check', hidden: recorded }, cash, 'Paid in cash'),
      h(
        'label',
        { class: 'check', hidden: Boolean(row) },
        h('input', { type: 'checkbox', name: 'favourite' }),
        'Also save as a favourite',
      ),
      row &&
        h(
          'p',
          { class: 'hint' },
          `Added ${new Date(row.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}, ${state.movements.some((m) => m.id === row.id) ? 'from a phone notification' : { manual: 'by hand', quick: 'with quick add', image: 'from an image' }[row.source]}.`,
        ),
      row &&
        state.movements.some((m) => m.id === row.id && m.bank) &&
        h(
          'button',
          { type: 'button', class: 'link', onclick: () => movementSheet(rowOf(row)) },
          'This was my own transfer',
        ),
      h(
        'div',
        { class: 'actions' },
        row &&
          h(
            'button',
            {
              type: 'button',
              class: 'danger',
              onclick: (e) =>
                confirmDelete(e.currentTarget, async () => {
                  await db.remove('spendings', row.id);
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
