// Reading images, then checking what was read before it is saved.
import { scope, scopeWith, suggest } from '../data/state.js';
import { bestReading } from '../images/receipt.js';
import { today } from '../shared/dates.js';
import { formatMoney, parseAmount } from '../shared/money.js';
import { byLabel, sum } from '../shared/report.js';
import {
  amountInput,
  fillLabels,
  labelSelect,
  needAmount,
  objectivePicker,
  whoPicker,
} from '../ui/inputs.js';
import { closeSheet, field, form, h, sheet } from '../ui/ui.js';
import { saveSpending, spendingSheet } from './spending.js';

const DOUBTS = {
  total: 'I couldn’t find the total. Please check the amount.',
  date: 'I couldn’t find the date, so it is set to today.',
  days: 'These are from more than one day, but are all saved on the date below. Scan one day at a time to keep them apart.',
  blurry: 'Some of the text was hard to read. Please compare it with the image.',
};

export async function reviewImages(files, index = 0) {
  if (index >= files.length) return closeSheet();
  const title = files.length > 1 ? `Image ${index + 1} of ${files.length}` : 'Scan image';
  const next = () => reviewImages(files, index + 1);
  sheet(
    title,
    h(
      'p',
      { class: 'empty', role: 'status' },
      'Reading on your phone… The first time takes a little longer.',
    ),
  );
  const dialog = document.querySelector('#sheet');
  const marker = dialog.lastChild;
  let result;
  try {
    const { readImage } = await import('../images/ocr.js');
    result = bestReading(await readImage(files[index]), today());
  } catch (error) {
    console.error(error);
  }
  // The person closed the sheet or opened another one while it was reading.
  if (!dialog.open || !marker.isConnected) return undefined;
  if (!result) {
    return sheet(
      title,
      h(
        'p',
        { class: 'empty' },
        'This image couldn’t be read. Try a clearer photo, or enter the details by hand.',
      ),
      h(
        'div',
        { class: 'actions' },
        h('button', { type: 'button', onclick: next }, 'Skip'),
        h('button', { type: 'button', class: 'main', onclick: () => spendingSheet() }, 'Enter by hand'),
      ),
    );
  }
  return reviewSheet(title, files[index], result, next);
}

function reviewSheet(title, file, result, next) {
  let objective = scope().objective.id;
  let given = false;
  const whole = () =>
    suggest(result.shop, scope(objective)) ?? suggest(result.note, scope(objective)) ?? null;
  const labelFor = (name) => suggest(name, scope(objective)) ?? whole();
  const lines = result.items.map((i) => ({ ...i, label: labelFor(i.name) }));
  const isList = result.kind === 'list';
  // Split when the items are trustworthy and belong to different labels.
  let split =
    isList ||
    (lines.length > 1 &&
      !result.doubts.includes('sum') &&
      lines.every((l) => l.label) &&
      new Set(lines.map((l) => l.label)).size > 1);

  const url = URL.createObjectURL(file);
  const image = h('img', {
    class: 'preview',
    alt: 'The image being read',
    src: url,
    onload: () => URL.revokeObjectURL(url),
  });
  const notes = result.doubts.map((d) =>
    d === 'sum'
      ? `The items add up to ${formatMoney(result.itemsTotal)}, but the total reads ${formatMoney(result.total)}. Please check which is right.`
      : DOUBTS[d],
  );

  const { input: total, hint: totalHint } = amountInput(result.total);
  const mostly = () =>
    whole() ??
    (result.items.length
      ? byLabel(result.items.map((i) => ({ label_id: labelFor(i.name), amount: i.amount })))[0].id
      : null);
  const label = labelSelect(mostly(), objective);
  const oneBox = h(
    'div',
    {},
    field(result.kind === 'receipt' ? 'Total' : 'Amount', total, totalHint),
    field('Label', label),
  );
  const added = h('p', { class: 'hint', 'aria-live': 'polite' });
  const editors = lines.map((line) => {
    const name = h('input', { value: line.name, 'aria-label': 'Item', placeholder: 'Item' });
    const { input } = amountInput(line.amount, {
      'aria-label': 'Item amount',
      placeholder: 'Leave empty to skip',
    });
    const select = labelSelect(line.label, objective);
    return { name, input, select, box: h('div', { class: 'line' }, name, input, select) };
  });
  // Fees, tax and discounts belong to no item, so each label takes its share.
  const listed = sum(lines);
  const between =
    !isList && listed > 0 && result.total !== null && !result.doubts.includes('sum')
      ? result.total - listed
      : 0;
  const addUp = () => {
    added.textContent =
      `These add up to ${formatMoney(editors.reduce((s, e) => s + (parseAmount(e.input.value) ?? 0), 0))}. Clear an amount to leave that item out.` +
      (between
        ? ` ${between > 0 ? 'Fees and tax' : 'A discount'} of ${formatMoney(Math.abs(between))} will be shared between the labels.`
        : '');
  };
  const linesBox = h(
    'div',
    {},
    added,
    editors.map((e) => {
      e.input.addEventListener('input', addUp);
      return e.box;
    }),
  );
  addUp();
  const toggle = h('input', {
    type: 'checkbox',
    checked: split,
    onchange: () => {
      split = toggle.checked;
      show();
    },
  });
  const show = () => {
    oneBox.hidden = split;
    linesBox.hidden = !split;
  };
  show();
  // Only an objective with a Giving wallet asks who it was for.
  const who = whoPicker('me', (value) => {
    given = value === 'other';
  });
  who.hidden = !scope(objective).giving;
  const picker = objectivePicker(objective, (id) => {
    objective = id;
    who.hidden = !scope(id).giving;
    fillLabels(label, label.value, id);
    label.value ||= mostly() ?? '';
    for (const e of editors) {
      fillLabels(e.select, e.select.value, id);
      e.select.value ||= labelFor(e.name.value) ?? '';
    }
  });

  sheet(
    title,
    image,
    form(
      {},
      async (f) => {
        const common = { objective_id: objective, spent_on: f.day.value, source: 'image' };
        // A screenshot of a payment was not paid in cash.
        if (result.kind !== 'receipt') common.cash = false;
        const shop = f.shop?.value.trim() ?? '';
        const note = f.note?.value.trim() ?? '';
        let rows;
        if (split) {
          const items = editors
            .filter((e) => e.input.value.trim())
            .map((e) => ({
              name: e.name.value.trim(),
              amount: needAmount(e.input.value),
              label_id: e.select.value || null,
            }));
          if (!items.length) throw new Error('Keep at least one item, or skip this image.');
          rows = isList
            ? items.map((i) => ({
                ...common,
                shop: i.name.slice(0, 120),
                note: '',
                amount: i.amount,
                label_id: i.label_id,
              }))
            : // One spending for each label, with its items as the note.
              byLabel(items).map(({ id, amount }) => ({
                ...common,
                shop,
                amount: Math.max(1, Math.round(amount * (1 + between / (listed || 1)))),
                label_id: id,
                note: items
                  .filter((i) => i.label_id === id)
                  .map((i) => i.name)
                  .filter(Boolean)
                  .join(', ')
                  .slice(0, 500),
              }));
        } else {
          rows = [
            {
              ...common,
              shop,
              note,
              amount: needAmount(total.value, 'the total'),
              label_id: label.value || null,
            },
          ];
        }
        // Set only where it counts, so not for a gift or money set aside.
        const treat = (row) => given && scopeWith(row).isGiven({ ...row, given: true });
        await saveSpending(
          rows.map((row) => ({ ...row, given: treat(row) })),
          { undo: true },
        );
        next();
      },
      notes.length > 0 &&
        h(
          'div',
          { class: 'notice field' },
          h(
            'ul',
            {},
            notes.map((n) => h('li', {}, n)),
          ),
        ),
      !isList && field('Shop or person', h('input', { name: 'shop', maxLength: 120, value: result.shop })),
      field(
        'Date',
        h('input', {
          type: 'date',
          name: 'day',
          required: true,
          max: today(),
          value: result.date ?? today(),
        }),
      ),
      !isList && lines.length > 1 && h('label', { class: 'check' }, toggle, 'Split the items by label'),
      who,
      picker,
      oneBox,
      linesBox,
      h(
        'p',
        { class: 'hint field' },
        'A digit can be misread, so compare the amounts with the image before you confirm.',
      ),
      !isList &&
        !lines.length &&
        field('Note', h('input', { name: 'note', maxLength: 500, value: result.note })),
      h(
        'div',
        { class: 'actions' },
        h('button', { type: 'button', onclick: next }, 'Skip'),
        h('button', { type: 'submit', class: 'main' }, 'Confirm'),
      ),
    ),
  );
}
