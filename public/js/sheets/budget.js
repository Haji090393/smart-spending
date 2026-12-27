// Changing the amounts of an objective, a wallet or a label.
import * as db from '../data/db.js';
import { app, loadLists, refresh, saveBudget, scope, state } from '../data/state.js';
import { KINDS } from '../shared/templates.js';
import { amountInput, confirmDelete, needAmount, optionalAmount } from '../ui/inputs.js';
import { busy, closeSheet, field, form, h, sheet, toast } from '../ui/ui.js';

export function objectiveSheet(o) {
  const amount = amountInput(o.monthly_amount, { name: 'budget', placeholder: '20tr' });
  const goal = amountInput(o.weekly_goal, { name: 'goal', placeholder: '2tr' });
  sheet(
    `${KINDS[o.kind].name} amounts`,
    form(
      {},
      async (f) => {
        await saveBudget(o.id, {
          monthly_amount: optionalAmount(f.budget.value),
          weekly_goal: optionalAmount(f.goal.value),
        });
        closeSheet();
        app.render();
        toast('Saved.');
      },
      field('Monthly amount', amount.input, amount.hint),
      field('Weekly spending goal', goal.input, goal.hint),
      h(
        'p',
        { class: 'hint' },
        'The goal leaves out fixed costs and money you set aside. Leave a box empty for no target.',
      ),
      h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'main' }, 'Save')),
    ),
    o.id !== scope(null).objective.id &&
      h(
        'div',
        { class: 'field' },
        h(
          'p',
          { class: 'hint' },
          'Telegram messages and spending without a label go to your main objective.',
        ),
        h(
          'button',
          {
            type: 'button',
            onclick: (e) =>
              busy(e.currentTarget, async () => {
                await db.update('objectives', o.id, {
                  position: Math.min(...state.objectives.map((x) => x.position)) - 1,
                });
                await loadLists();
                closeSheet();
                app.render();
              }),
          },
          `Make ${KINDS[o.kind].name} the main one`,
        ),
      ),
  );
}

export function walletSheet(w) {
  const s = scope(w?.objective_id);
  const amount = amountInput(w?.monthly_amount, { name: 'limit', placeholder: 'No amount' });
  const kind = h(
    'select',
    { name: 'kind' },
    h('option', { value: 'spend' }, 'Money to spend'),
    h('option', { value: 'save' }, 'Money to set aside'),
  );
  kind.value = w?.kind ?? 'spend';
  sheet(
    w ? 'Edit wallet' : 'Add a wallet',
    form(
      {},
      async (f) => {
        const values = { name: f.title.value.trim(), kind: kind.value };
        const monthly_amount = optionalAmount(f.limit.value);
        if (w) {
          await db.update('wallets', w.id, values);
          if (monthly_amount === w.monthly_amount) await loadLists();
          else await saveBudget(w.objective_id, { wallets: { [w.id]: monthly_amount } });
        } else
          state.wallets.push(
            ...(await db.insert('wallets', [
              {
                ...values,
                monthly_amount,
                objective_id: s.objective.id,
                position: 1 + Math.max(0, ...s.wallets.map((x) => x.position)),
              },
            ])),
          );
        closeSheet();
        app.render();
        toast('Saved.');
      },
      field(
        'Name',
        h('input', {
          name: 'title',
          required: true,
          maxLength: 40,
          pattern: '.*\\S.*',
          value: w?.name ?? '',
        }),
      ),
      field(
        'Use',
        kind,
        h('span', { class: 'hint' }, 'Money you set aside, such as savings, never counts as spending.'),
      ),
      field('Monthly amount', amount.input, amount.hint),
      w && h('p', { class: 'hint' }, 'Deleting a wallet keeps its labels and spending.'),
      h(
        'div',
        { class: 'actions' },
        w &&
          h(
            'button',
            {
              type: 'button',
              class: 'danger',
              onclick: (e) =>
                confirmDelete(e.currentTarget, async () => {
                  await db.remove('wallets', w.id);
                  state.wallet = null;
                  await loadLists();
                  closeSheet();
                  await refresh();
                  toast('Wallet deleted.');
                }),
            },
            'Delete',
          ),
        h('button', { type: 'submit', class: 'main' }, 'Save'),
      ),
    ),
  );
}

export function labelSheet(label, walletId) {
  const several = state.objectives.length > 1;
  const limit = amountInput(label?.monthly_limit, { name: 'limit', placeholder: 'No limit' });
  const target = amountInput(label?.target_amount, { name: 'target', placeholder: 'No target' });
  const start = amountInput(label?.target_start, { name: 'start', placeholder: '0' });
  const wallet = h(
    'select',
    { name: 'wallet' },
    h('option', { value: '' }, 'No wallet'),
    state.objectives
      .map((o) => scope(o.id))
      .map((s) =>
        s.wallets.map((w) => h('option', { value: w.id }, several ? `${s.name}: ${w.name}` : w.name)),
      ),
  );
  wallet.value = label ? (label.wallet_id ?? '') : (walletId ?? scope().wallets[0]?.id ?? '');
  const saving = () => state.wallets.find((w) => w.id === wallet.value)?.kind === 'save';
  const fixed = h(
    'label',
    { class: 'check' },
    h('input', { type: 'checkbox', name: 'fixed', checked: label?.fixed ?? false }),
    'Fixed cost, such as rent. It stays out of the weekly goal.',
  );
  const targets = h(
    'div',
    {},
    field('Savings target', target.input, target.hint),
    field('Already saved before using the app', start.input, start.hint),
  );
  const show = () => {
    fixed.hidden = saving();
    targets.hidden = !saving();
  };
  wallet.addEventListener('change', show);
  show();
  sheet(
    label ? 'Edit label' : 'Add a label',
    form(
      {},
      async (f) => {
        const values = {
          name: f.title.value.trim(),
          wallet_id: wallet.value || null,
          monthly_limit: optionalAmount(f.limit.value),
          fixed: !saving() && f.fixed.checked,
          target_amount: saving() && f.target.value.trim() ? needAmount(f.target.value, 'a target') : null,
          target_start: saving() ? (optionalAmount(f.start.value) ?? 0) : 0,
        };
        if (label) Object.assign(label, await db.update('labels', label.id, values));
        else
          state.labels.push(
            ...(await db.insert('labels', [
              { ...values, position: 1 + Math.max(0, ...state.labels.map((l) => l.position)) },
            ])),
          );
        closeSheet();
        await refresh();
        toast('Saved.');
      },
      field(
        'Name',
        h('input', {
          name: 'title',
          required: true,
          maxLength: 40,
          pattern: '.*\\S.*',
          value: label?.name ?? '',
        }),
      ),
      field('Wallet', wallet),
      field('Monthly amount', limit.input, limit.hint),
      fixed,
      targets,
      label && h('p', { class: 'hint' }, 'Deleting a label keeps its spending, without a label.'),
      h(
        'div',
        { class: 'actions' },
        label &&
          h(
            'button',
            {
              type: 'button',
              class: 'danger',
              onclick: (e) =>
                confirmDelete(e.currentTarget, async () => {
                  await db.remove('labels', label.id);
                  await loadLists();
                  closeSheet();
                  await refresh();
                  toast('Label deleted.');
                }),
            },
            'Delete',
          ),
        h('button', { type: 'submit', class: 'main' }, 'Save'),
      ),
    ),
  );
}
