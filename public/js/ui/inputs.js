// Inputs and buttons that several screens share.
import { choose, labelOf, scope, state, walletOf } from '../data/state.js';
import { formatMoney, parseAmount } from '../shared/money.js';
import { KINDS } from '../shared/templates.js';
import { pictureOf } from './icons.js';
import { busy, h, segments, tile } from './ui.js';

export const labelTile = (label_id, look) =>
  tile(pictureOf(labelOf(label_id)?.name, walletOf(label_id)?.name), look);

// Labels grouped by wallet, with the open objective first. With an objective,
// only its own labels, and those in no wallet.
export function labelSelect(value, objective) {
  const select = h('select', { name: 'label', 'aria-label': 'Label' });
  fillLabels(select, value, objective);
  return select;
}

export function fillLabels(select, value, objective) {
  const several = !objective && state.objectives.length > 1;
  const first = scope(objective);
  const all = [
    first,
    ...(several ? state.objectives.filter((o) => o.id !== first.objective.id).map((o) => scope(o.id)) : []),
  ];
  const option = (l) => h('option', { value: l.id }, l.name);
  const loose = state.labels.filter((l) => !l.wallet_id);
  select.replaceChildren(
    h('option', { value: '' }, 'No label'),
    ...all.flatMap((s) =>
      s.wallets
        .filter((w) => s.labelsIn(w).length)
        .map((w) =>
          h('optgroup', { label: several ? `${s.name}: ${w.name}` : w.name }, s.labelsIn(w).map(option)),
        ),
    ),
    ...(loose.length ? [h('optgroup', { label: 'Not in a wallet' }, loose.map(option))] : []),
  );
  select.value = value ?? '';
  if (select.selectedIndex < 0) select.value = '';
}

// Which objective a spending is for. Left out while there is only one.
export function objectivePicker(id, onchange) {
  return (
    state.objectives.length > 1 &&
    segments(
      'Objective',
      state.objectives.map((o) => [o.id, KINDS[o.kind].name, o.kind]),
      id,
      onchange,
    )
  );
}

// Who a spending was for: 'me', 'other' or 'shared'. What was for someone else
// counts in Giving, and is left out where that changes nothing.
export const whoPicker = (who, onchange, { other = true, shared = false } = {}) =>
  segments(
    'Who was it for?',
    [['me', 'Me'], other && ['other', 'Someone else'], shared && ['shared', 'They’ll pay me back']].filter(
      Boolean,
    ),
    who,
    onchange,
  );

// Shows how the typed amount is understood, so 45 is not mistaken for 45k.
export function amountInput(value, props = {}) {
  const hint = h('span', { class: 'hint', 'aria-live': 'polite' });
  const input = h('input', {
    name: 'amount',
    autocomplete: 'off',
    placeholder: '45k or 45.000',
    value: value ? value.toLocaleString('vi-VN') : '',
    ...props,
  });
  const show = () => {
    const n = parseAmount(input.value);
    hint.textContent = n
      ? formatMoney(n)
      : input.value && input.value.trim() !== '0'
        ? 'Type an amount, such as 45k or 45.000'
        : '';
  };
  input.addEventListener('input', show);
  show();
  return { input, hint };
}

export function needAmount(text, what = 'an amount') {
  const amount = parseAmount(text);
  if (!amount) throw new Error(`Please enter ${what}, such as 45k or 45.000.`);
  if (amount > 1e11) throw new Error('That amount is too large. Please check it.');
  return amount;
}

export const optionalAmount = (text) =>
  text.trim() === '' ? null : text.trim() === '0' ? 0 : needAmount(text);

export function confirmDelete(button, task) {
  if (button.dataset.sure) return busy(button, task);
  button.dataset.sure = '1';
  button.textContent = 'Tap again to delete';
}

// Tabs for the objectives a person has. With add, the missing ones can be
// added. With all, they can also be seen together: { on, pick }.
export function objectiveTabs({ add, all } = {}) {
  const own = Object.keys(KINDS).map((kind) => [kind, state.objectives.find((o) => o.kind === kind)]);
  const tab = (on, name, kind, onclick) =>
    h(
      'button',
      { type: 'button', 'aria-pressed': String(on), onclick },
      kind && h('i', { class: `dot ${kind}` }),
      name,
    );
  return h(
    'div',
    { class: 'chips wrap', role: 'group', 'aria-label': 'Objective' },
    all && tab(all.on, 'All', null, all.pick),
    own.map(([kind, o]) =>
      o
        ? tab(!all?.on && o.id === scope().objective.id, KINDS[kind].name, kind, () => choose(o.id))
        : add &&
          h(
            'button',
            { type: 'button', 'aria-label': `Add ${KINDS[kind].name}`, onclick: () => add(kind) },
            `+ ${KINDS[kind].name}`,
          ),
    ),
  );
}
