import { boughtSupplies, crossedLimits } from './alerts.js';
import { TELEGRAM_BOT } from './config.js';
import * as db from './db.js';
import { addDays, addMonths, formatDay, monthStart, today, weekStart } from './dates.js';
import { DEFAULT_LABELS, suggestLabel } from './labels.js';
import { formatMoney, parseAmount, parseQuick } from './money.js';
import { bestReading } from './receipt.js';
import { byLabel, limitState, sum, supplyStatus, weeklyReport } from './report.js';
import { busy, closeSheet, explain, field, form, h, meter, sheet, toast } from './ui.js';

const view = document.querySelector('#view');
const tabs = document.querySelector('#tabs');
const { auth } = db.client;

const fresh = () => ({
  user: null, tab: 'spending', labels: [], settings: {}, favourites: [], supplies: [], choices: [],
  month: monthStart(today()), rows: [], thisMonth: [], filter: null,
  week: weekStart(today()), weekRows: [], pickedDay: null,
});
let state = fresh();
let recovering = false; // a password reset link was opened

const labelOf = (id) => state.labels.find((l) => l.id === id);
const labelName = (id) => labelOf(id)?.name ?? 'No label';
const labelIcon = (id) => labelOf(id)?.icon ?? '❔';
const suggest = (text) => suggestLabel(text, state.labels, state.choices);

// ---------- Loading ----------

async function loadLists() {
  [state.labels, state.favourites, state.supplies, state.choices] = await Promise.all([
    db.list('labels', 'position'), db.list('favourites', 'created_at'), db.list('supplies', 'name'), db.recentChoices(),
  ]);
}

async function loadSpending() {
  const now = monthStart(today());
  const month = (from) => db.spendingsBetween(from, addDays(addMonths(from, 1), -1));
  const [rows, thisMonth, weekRows] = await Promise.all([
    month(state.month),
    state.month === now ? null : month(now),
    db.spendingsBetween(addDays(state.week, -7), addDays(state.week, 6)),
  ]);
  Object.assign(state, { rows, thisMonth: thisMonth ?? rows, weekRows });
}

async function refresh() {
  await loadSpending();
  render();
}

async function start(user) {
  state = { ...fresh(), user };
  view.replaceChildren(h('p', { class: 'empty' }, 'Loading…'));
  try {
    state.settings = await db.loadSettings() ?? await db.startAccount(DEFAULT_LABELS);
    await Promise.all([loadLists(), loadSpending()]);
    render();
  } catch (error) {
    console.error(error);
    view.replaceChildren(h('div', { class: 'empty' }, h('p', {}, explain(error)), h('button', { type: 'button', onclick: () => start(user) }, 'Try again')));
  }
}

// ---------- Saving spending ----------

async function saveSpending(rows, { undo = false } = {}) {
  const before = state.thisMonth;
  const saved = await db.insert('spendings', rows);
  state.choices = [...saved.filter((r) => r.label_id), ...state.choices];
  const bought = boughtSupplies(state.supplies, saved);
  for (const { supply, day } of bought) Object.assign(supply, await db.update('supplies', supply.id, { last_bought: day }));
  await refresh();
  const messages = [`Saved ${formatMoney(sum(saved))}.`, ...crossedLimits(state.labels, before, state.thisMonth)];
  if (bought.length) messages.push(`Marked as bought: ${bought.map((b) => b.supply.name).join(', ')}.`);
  toast(messages.join(' '), undo && !bought.length && {
    name: 'Undo',
    run: () => busy(null, async () => { await db.remove('spendings', saved.map((r) => r.id)); await refresh(); toast('Removed.'); }),
  });
}

// ---------- Shared inputs ----------

const labelSelect = (value, name = 'label') => {
  const select = h('select', { name, 'aria-label': 'Label' },
    h('option', { value: '' }, 'No label'),
    state.labels.map((l) => h('option', { value: l.id }, `${l.icon} ${l.name}`)));
  select.value = value ?? '';
  return select;
};

// Shows how the typed amount is understood, so 45 is not mistaken for 45k.
function amountInput(value, props = {}) {
  const hint = h('span', { class: 'hint', 'aria-live': 'polite' });
  const input = h('input', { name: 'amount', autocomplete: 'off', placeholder: '45k or 45.000', value: value ? value.toLocaleString('vi-VN') : '', ...props });
  const show = () => { const n = parseAmount(input.value); hint.textContent = n ? formatMoney(n) : input.value ? 'Type an amount, such as 45k or 45.000' : ''; };
  input.addEventListener('input', show);
  show();
  return { input, hint };
}

function needAmount(text, what = 'an amount') {
  const amount = parseAmount(text);
  if (!amount) throw new Error(`Please enter ${what}, such as 45k or 45.000.`);
  return amount;
}
const optionalAmount = (text) => (text.trim() === '' ? null : text.trim() === '0' ? 0 : needAmount(text));

function confirmDelete(button, task) {
  if (button.dataset.sure) return busy(button, task);
  button.dataset.sure = '1';
  button.textContent = 'Tap again to delete';
}

// ---------- Spending screen ----------

function spendingView() {
  const { month, rows, filter, settings } = state;
  const isNow = month === monthStart(today());
  const total = sum(rows);
  const budget = settings.monthly_budget;
  const shown = filter ? rows.filter((r) => (r.label_id ?? 'none') === filter) : rows;
  const days = [...new Set(shown.map((r) => r.spent_on))];
  const due = state.supplies.filter((s) => supplyStatus(s, today()).days <= 0);
  const files = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: (e) => { const picked = [...e.target.files]; e.target.value = ''; if (picked.length) reviewImages(picked); } });

  return [
    h('div', { class: 'between' }, h('h1', { class: 'grow' }, 'Spending'),
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Alerts', onclick: (e) => busy(e.currentTarget, alertsSheet) }, '🔔'),
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Account', onclick: accountSheet }, '👤')),
    h('section', { class: 'card' },
      form({ class: 'row' }, async (f) => {
        const quick = parseQuick(f.quick.value);
        if (!quick) throw new Error('Add an amount, such as “45k lunch”.');
        if (quick.amount < 1000) throw new Error(`Did you mean ${quick.amount}k? Please type the amount in full.`);
        await saveSpending([{ amount: quick.amount, note: quick.note.slice(0, 500), label_id: suggest(quick.note), spent_on: today(), source: 'quick' }], { undo: true });
      },
      h('input', { class: 'grow', name: 'quick', 'aria-label': 'Quick add', placeholder: '45k lunch', autocomplete: 'off', enterKeyHint: 'done' }),
      h('button', { type: 'submit', class: 'main' }, 'Add')),
      h('div', { class: 'chips' },
        state.favourites.map((f) => h('button', { type: 'button', onclick: (e) => busy(e.currentTarget, () => saveSpending([{ amount: f.amount, note: f.name, label_id: f.label_id, spent_on: today(), source: 'quick' }], { undo: true })) }, `${labelIcon(f.label_id)} ${f.name} ${formatMoney(f.amount)}`)),
        h('button', { type: 'button', onclick: favouritesSheet }, state.favourites.length ? 'Edit favourites' : '⭐ Add a favourite')),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'grow', onclick: () => files.click() }, '📷 Scan image'),
        h('button', { type: 'button', class: 'grow', onclick: () => spendingSheet() }, '✏️ Enter details'), files)),
    due.length > 0 && h('div', { class: 'notice card between' },
      h('span', {}, `🧺 Time to restock: ${due.map((s) => s.name).join(', ')}`),
      h('button', { type: 'button', onclick: () => go('supplies') }, 'See')),
    h('section', { class: 'card' },
      h('div', { class: 'between' },
        h('button', { type: 'button', class: 'icon', 'aria-label': 'Previous month', onclick: () => moveMonth(-1) }, '‹'),
        h('h2', {}, formatDay(month, { month: 'long', year: 'numeric' })),
        h('button', { type: 'button', class: 'icon', 'aria-label': 'Next month', disabled: isNow, onclick: () => moveMonth(1) }, '›')),
      h('p', { class: 'big number' }, formatMoney(total)),
      budget
        ? [meter(total, budget, limitState(total, budget), `${Math.round((total / budget) * 100)}% of the monthly budget`),
          h('p', { class: `state-${limitState(total, budget)}` }, total > budget ? `${formatMoney(total - budget)} over your ${formatMoney(budget)} budget` : `${formatMoney(budget - total)} left of ${formatMoney(budget)}`)]
        : h('button', { type: 'button', class: 'link', onclick: () => go('budget') }, 'Set a monthly budget')),
    rows.length > 0 && h('div', { class: 'chips filters', role: 'group', 'aria-label': 'Filter by label' },
      h('button', { type: 'button', 'aria-pressed': String(!filter), onclick: () => { state.filter = null; render(); } }, 'All'),
      byLabel(rows).map(({ id, amount }) => h('button', { type: 'button', 'aria-pressed': String(filter === (id ?? 'none')), onclick: () => { state.filter = id ?? 'none'; render(); } }, `${labelIcon(id)} ${labelName(id)} ${formatMoney(amount)}`))),
    shown.length === 0 && h('p', { class: 'empty' }, filter ? 'Nothing with this label this month.' : isNow ? 'No spending yet this month. Try typing “45k lunch” above.' : 'No spending in this month.'),
    days.map((day) => {
      const list = shown.filter((r) => r.spent_on === day);
      return [
        h('h3', { class: 'day' }, h('span', {}, day === today() ? 'Today' : day === addDays(today(), -1) ? 'Yesterday' : formatDay(day)), h('span', { class: 'number' }, formatMoney(sum(list)))),
        h('ul', { class: 'list boxed' }, list.map((r) => h('li', {}, h('button', { type: 'button', class: 'item', onclick: () => spendingSheet(r) },
          h('span', { 'aria-hidden': 'true' }, labelIcon(r.label_id)),
          h('span', { class: 'grow' }, h('b', {}, r.shop || r.note || labelName(r.label_id)), h('small', {}, [labelName(r.label_id), r.shop && r.note].filter(Boolean).join(' · '))),
          h('b', { class: 'number' }, formatMoney(r.amount)))))),
      ];
    }),
  ];
}

async function moveMonth(n) {
  await busy(null, async () => {
    state.month = addMonths(state.month, n);
    state.filter = null;
    await refresh();
  });
}

function spendingSheet(row) {
  const { input, hint } = amountInput(row?.amount, { required: true });
  const label = labelSelect(row?.label_id);
  let chosen = Boolean(row);
  label.addEventListener('change', () => { chosen = true; });
  const guess = (e) => { if (!chosen) label.value = suggest(e.target.form.shop.value) ?? suggest(e.target.form.note.value) ?? ''; };
  sheet(row ? 'Spending details' : 'Add spending', form({}, async (f) => {
    const values = { amount: needAmount(f.amount.value), label_id: label.value || null, spent_on: f.day.value, shop: f.shop.value.trim(), note: f.note.value.trim() };
    if (row) {
      await db.update('spendings', row.id, values);
      if (values.label_id) state.choices = [values, ...state.choices];
      await refresh();
      toast('Changes saved.');
    } else {
      const name = values.note || values.shop;
      if (f.favourite.checked && !name) throw new Error('Add a shop or a note to name the favourite.');
      await saveSpending([values]);
      if (f.favourite.checked) {
        state.favourites.push(...await db.insert('favourites', [{ name: name.slice(0, 40), amount: values.amount, label_id: values.label_id }]));
        render();
      }
    }
    closeSheet();
  },
  field('Amount', input, hint),
  field('Label', label),
  field('Date', h('input', { type: 'date', name: 'day', required: true, max: today(), value: row?.spent_on ?? today() })),
  field('Shop or person', h('input', { name: 'shop', maxLength: 120, value: row?.shop ?? '', oninput: guess })),
  field('Note', h('input', { name: 'note', maxLength: 500, value: row?.note ?? '', oninput: guess })),
  !row && h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'favourite' }), 'Also save as a favourite'),
  row && h('p', { class: 'hint' }, `Added ${new Date(row.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}, ${{ manual: 'by hand', quick: 'with quick add', image: 'from an image' }[row.source]}.`),
  h('div', { class: 'actions' },
    row && h('button', { type: 'button', class: 'danger', onclick: (e) => confirmDelete(e.currentTarget, async () => { await db.remove('spendings', row.id); closeSheet(); await refresh(); toast('Deleted.'); }) }, 'Delete'),
    h('button', { type: 'submit', class: 'main' }, 'Save'))));
}

function favouritesSheet() {
  const { input, hint } = amountInput();
  sheet('Favourites',
    h('p', { class: 'hint' }, 'One tap logs a favourite for today.'),
    state.favourites.length > 0 && h('ul', { class: 'list boxed card' }, state.favourites.map((f) => h('li', { class: 'item' },
      h('span', {}, labelIcon(f.label_id)), h('span', { class: 'grow' }, h('b', {}, f.name), h('small', {}, formatMoney(f.amount))),
      h('button', { type: 'button', class: 'danger', onclick: (e) => confirmDelete(e.currentTarget, async () => { await db.remove('favourites', f.id); state.favourites = state.favourites.filter((x) => x !== f); render(); favouritesSheet(); }) }, 'Delete')))),
    form({ class: 'card' }, async (f) => {
      state.favourites.push(...await db.insert('favourites', [{ name: f.title.value.trim(), amount: needAmount(f.amount.value), label_id: f.label.value || suggest(f.title.value) }]));
      render();
      favouritesSheet();
    },
    field('Name', h('input', { name: 'title', required: true, maxLength: 40, placeholder: 'Coffee', pattern: '.*\\S.*' })),
    field('Amount', input, hint),
    field('Label', labelSelect(null)),
    h('button', { type: 'submit', class: 'main wide' }, 'Add favourite')));
}

// ---------- Reading images ----------

const DOUBTS = {
  total: 'I couldn’t find the total. Please check the amount.',
  date: 'I couldn’t find the date, so it is set to today.',
  blurry: 'Some of the text was hard to read. Please compare it with the image.',
};

async function reviewImages(files, index = 0) {
  if (index >= files.length) return closeSheet();
  const title = files.length > 1 ? `Image ${index + 1} of ${files.length}` : 'Scan image';
  const next = () => reviewImages(files, index + 1);
  sheet(title, h('p', { class: 'empty', role: 'status' }, 'Reading on your phone… The first time takes a little longer.'));
  const dialog = document.querySelector('#sheet');
  const marker = dialog.lastChild;
  let result;
  try {
    const { readImage } = await import('./ocr.js');
    result = bestReading(await readImage(files[index]), today());
  } catch (error) {
    console.error(error);
  }
  // The person closed the sheet or opened another one while it was reading.
  if (!dialog.open || !marker.isConnected) return undefined;
  if (!result) {
    return sheet(title, h('p', { class: 'empty' }, 'This image couldn’t be read. Try a clearer photo, or enter the details by hand.'),
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: next }, 'Skip'), h('button', { type: 'button', class: 'main', onclick: () => spendingSheet() }, 'Enter by hand')));
  }
  return reviewSheet(title, files[index], result, next);
}

function reviewSheet(title, file, result, next) {
  const whole = suggest(result.shop) ?? suggest(result.note) ?? null;
  const lines = result.items.map((i) => ({ ...i, label: suggest(i.name) ?? whole }));
  const isList = result.kind === 'list';
  // Split when the items are trustworthy and belong to different labels.
  let split = isList || (lines.length > 1 && !result.doubts.includes('sum') && new Set(lines.map((l) => l.label)).size > 1);

  const url = URL.createObjectURL(file);
  const image = h('img', { class: 'preview', alt: 'The image being read', src: url, onload: () => URL.revokeObjectURL(url) });
  const notes = result.doubts.map((d) => (d === 'sum'
    ? `The items add up to ${formatMoney(result.itemsTotal)}, but the total reads ${formatMoney(result.total)}. Please check which is right.`
    : DOUBTS[d]));

  const { input: total, hint: totalHint } = amountInput(result.total);
  const label = labelSelect(whole ?? (lines.length ? byLabel(lines.map((l) => ({ label_id: l.label, amount: l.amount })))[0].id : null));
  const oneBox = h('div', {}, field(result.kind === 'receipt' ? 'Total' : 'Amount', total, totalHint), field('Label', label));
  const added = h('p', { class: 'hint', 'aria-live': 'polite' });
  const editors = lines.map((line) => {
    const name = h('input', { value: line.name, 'aria-label': 'Item', placeholder: 'Item' });
    const { input } = amountInput(line.amount, { 'aria-label': 'Item amount', placeholder: 'Leave empty to skip' });
    const select = labelSelect(line.label);
    return { name, input, select, box: h('div', { class: 'line' }, name, input, select) };
  });
  const addUp = () => { added.textContent = `These add up to ${formatMoney(editors.reduce((s, e) => s + (parseAmount(e.input.value) ?? 0), 0))}. Clear an amount to leave that item out.`; };
  const linesBox = h('div', {}, added, editors.map((e) => { e.input.addEventListener('input', addUp); return e.box; }));
  addUp();
  const toggle = h('input', { type: 'checkbox', checked: split, onchange: () => { split = toggle.checked; show(); } });
  const show = () => { oneBox.hidden = split; linesBox.hidden = !split; };
  show();

  sheet(title, image, form({}, async (f) => {
    const common = { spent_on: f.day.value, source: 'image' };
    const shop = f.shop?.value.trim() ?? '';
    const note = f.note?.value.trim() ?? '';
    let rows;
    if (split) {
      const items = editors.filter((e) => e.input.value.trim()).map((e) => ({ name: e.name.value.trim(), amount: needAmount(e.input.value), label_id: e.select.value || null }));
      if (!items.length) throw new Error('Keep at least one item, or skip this image.');
      rows = isList
        ? items.map((i) => ({ ...common, shop: i.name.slice(0, 120), note: '', amount: i.amount, label_id: i.label_id }))
        // One spending for each label, with its items as the note.
        : byLabel(items).map(({ id, amount }) => ({ ...common, shop, amount, label_id: id, note: items.filter((i) => i.label_id === id).map((i) => i.name).filter(Boolean).join(', ').slice(0, 500) }));
    } else {
      rows = [{ ...common, shop, note, amount: needAmount(total.value, 'the total'), label_id: label.value || null }];
    }
    await saveSpending(rows, { undo: true });
    next();
  },
  notes.length > 0 && h('div', { class: 'notice field' }, h('ul', {}, notes.map((n) => h('li', {}, n)))),
  !isList && field('Shop or person', h('input', { name: 'shop', maxLength: 120, value: result.shop })),
  field('Date', h('input', { type: 'date', name: 'day', required: true, max: today(), value: result.date ?? today() })),
  !isList && lines.length > 1 && h('label', { class: 'check' }, toggle, 'Split the items by label'),
  oneBox, linesBox,
  h('p', { class: 'hint field' }, 'A digit can be misread, so compare the amounts with the image before you confirm.'),
  !isList && !lines.length && field('Note', h('input', { name: 'note', maxLength: 500, value: result.note })),
  h('div', { class: 'actions' }, h('button', { type: 'button', onclick: next }, 'Skip'), h('button', { type: 'submit', class: 'main' }, 'Confirm'))));
}

// ---------- Budget screen ----------

function budgetView() {
  const { settings, labels, thisMonth } = state;
  const limits = labels.reduce((s, l) => s + (l.monthly_limit ?? 0), 0);
  const left = (settings.monthly_budget ?? 0) - limits;
  return [
    h('h1', {}, 'Budget'),
    h('section', { class: 'card' },
      h('div', { class: 'between' }, h('div', {}, h('p', { class: 'soft' }, 'Monthly budget'), h('p', { class: 'big number' }, settings.monthly_budget === null ? 'Not set' : formatMoney(settings.monthly_budget))),
        h('button', { type: 'button', onclick: settingsSheet }, settings.monthly_budget === null ? 'Set up' : 'Change')),
      h('p', {}, 'Weekly goal: ', h('b', { class: 'number' }, settings.weekly_goal === null ? 'not set' : formatMoney(settings.weekly_goal))),
      settings.monthly_budget !== null && h('p', { class: left < 0 ? 'state-over' : 'soft' }, left < 0 ? `Label limits are ${formatMoney(-left)} more than the budget.` : left ? `${formatMoney(left)} not yet given to a label.` : 'The whole budget is shared between labels.')),
    h('div', { class: 'between day' }, h('h2', {}, 'Labels and limits'), h('button', { type: 'button', onclick: () => labelSheet() }, 'Add label')),
    h('ul', { class: 'list boxed' }, labels.map((l) => {
      const spent = sum(thisMonth.filter((r) => r.label_id === l.id));
      const status = limitState(spent, l.monthly_limit);
      const text = status === 'none' ? 'No limit' : status === 'over' ? `Over by ${formatMoney(spent - l.monthly_limit)}` : `${formatMoney(l.monthly_limit - spent)} left of ${formatMoney(l.monthly_limit)}`;
      return h('li', {}, h('button', { type: 'button', class: 'item', onclick: () => labelSheet(l) },
        h('span', { 'aria-hidden': 'true' }, l.icon),
        h('span', { class: 'grow' }, h('b', {}, l.name), h('small', { class: `state-${status}` }, text), status !== 'none' && meter(spent, l.monthly_limit, status, `${formatMoney(spent)} of ${formatMoney(l.monthly_limit)} spent`)),
        h('b', { class: 'number' }, formatMoney(spent))));
    })),
  ];
}

function settingsSheet() {
  const budget = amountInput(state.settings.monthly_budget, { name: 'budget', placeholder: '10tr' });
  const goal = amountInput(state.settings.weekly_goal, { name: 'goal', placeholder: '2tr' });
  sheet('Budget and goal', form({}, async (f) => {
    state.settings = await db.saveSettings({ monthly_budget: optionalAmount(f.budget.value), weekly_goal: optionalAmount(f.goal.value) });
    closeSheet();
    render();
    toast('Saved.');
  },
  field('Monthly budget', budget.input, budget.hint),
  field('Weekly spending goal', goal.input, goal.hint),
  h('p', { class: 'hint' }, 'The weekly report compares your spending with this goal. Leave a box empty for no target.'),
  h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'main' }, 'Save'))));
}

function labelSheet(label) {
  const limit = amountInput(label?.monthly_limit, { name: 'limit', placeholder: 'No limit' });
  sheet(label ? 'Edit label' : 'Add label', form({}, async (f) => {
    const values = { name: f.title.value.trim(), icon: f.icon.value.trim() || '🏷️', monthly_limit: optionalAmount(f.limit.value) };
    if (label) Object.assign(label, await db.update('labels', label.id, values));
    else state.labels.push(...await db.insert('labels', [{ ...values, position: 1 + Math.max(0, ...state.labels.map((l) => l.position)) }]));
    closeSheet();
    render();
    toast('Saved.');
  },
  field('Name', h('input', { name: 'title', required: true, maxLength: 40, pattern: '.*\\S.*', value: label?.name ?? '' })),
  field('Icon (an emoji)', h('input', { name: 'icon', maxLength: 8, value: label?.icon ?? '' })),
  field('Monthly limit', limit.input, limit.hint),
  label && h('p', { class: 'hint' }, 'Deleting a label keeps its spending, without a label.'),
  h('div', { class: 'actions' },
    label && h('button', { type: 'button', class: 'danger', onclick: (e) => confirmDelete(e.currentTarget, async () => { await db.remove('labels', label.id); await loadLists(); closeSheet(); await refresh(); toast('Label deleted.'); }) }, 'Delete'),
    h('button', { type: 'submit', class: 'main' }, 'Save'))));
}

// ---------- Weekly report ----------

function reportView() {
  const r = weeklyReport({ rows: state.weekRows, monthRows: state.thisMonth, labels: state.labels, settings: state.settings, week: state.week, today: today() });
  const highest = Math.max(...r.days.map((d) => d.amount), 1);
  const picked = r.days.find((d) => d.day === state.pickedDay);
  const change = r.total - r.before;
  const move = (n) => busy(null, async () => { state.week = addDays(state.week, n); state.pickedDay = null; await refresh(); });
  return [
    h('h1', {}, 'Weekly report'),
    h('section', { class: 'card' },
      h('div', { class: 'between' },
        h('button', { type: 'button', class: 'icon', 'aria-label': 'Previous week', onclick: () => move(-7) }, '‹'),
        h('h2', {}, `${formatDay(r.start, { day: 'numeric', month: 'short' })} – ${formatDay(r.end, { day: 'numeric', month: 'short' })}`),
        h('button', { type: 'button', class: 'icon', 'aria-label': 'Next week', disabled: r.end >= today(), onclick: () => move(7) }, '›')),
      h('p', { class: 'big number' }, formatMoney(r.total)),
      r.goal
        ? [meter(r.total, r.goal, limitState(r.total, r.goal), `${Math.round((r.total / r.goal) * 100)}% of the weekly goal`),
          h('p', { class: `state-${limitState(r.total, r.goal)}` }, r.total > r.goal ? `${formatMoney(r.total - r.goal)} over your ${formatMoney(r.goal)} goal` : `${formatMoney(r.goal - r.total)} left of your ${formatMoney(r.goal)} goal`)]
        : h('button', { type: 'button', class: 'link', onclick: settingsSheet }, 'Set a weekly goal'),
      r.hasBefore && h('p', { class: 'soft' }, change === 0 ? 'The same as' : `${formatMoney(Math.abs(change))} ${change > 0 ? 'more' : 'less'} than`, r.running ? ' the same days last week.' : ' the week before.')),
    r.count === 0 && h('p', { class: 'empty' }, 'No spending logged in this week.'),
    r.tips.length > 0 && h('section', { class: 'card' }, h('h2', {}, 'Tips for you'), h('ul', { class: 'tips' }, r.tips.map((t) => h('li', {}, t)))),
    r.count > 0 && h('section', { class: 'card' }, h('h2', {}, 'By day'),
      h('ul', { class: 'bars' }, r.days.map(({ day, amount }) => {
        const bar = h('i');
        bar.style.height = `${amount ? Math.max(3, (amount / highest) * 100) : 0}%`;
        return h('li', {}, h('button', { type: 'button', 'aria-pressed': String(state.pickedDay === day), 'aria-label': `${formatDay(day)}: ${formatMoney(amount)}`, title: formatMoney(amount), onclick: () => { state.pickedDay = state.pickedDay === day ? null : day; render(); } }, bar), formatDay(day, { weekday: 'short' }));
      })),
      h('p', { class: 'soft', 'aria-live': 'polite' }, picked ? `${formatDay(picked.day)}: ${formatMoney(picked.amount)}` : 'Tap a day to see its amount.')),
    r.count > 0 && h('section', { class: 'card' }, h('h2', {}, 'By label'),
      r.top.map(({ id, amount }) => h('div', {}, h('div', { class: 'between' }, h('span', {}, `${labelIcon(id)} ${labelName(id)}`), h('span', { class: 'number' }, `${formatMoney(amount)} · ${Math.round((amount / r.total) * 100)}%`)), meter(amount, r.top[0].amount, 'ok', `${labelName(id)}: ${formatMoney(amount)}`)))),
  ];
}

// ---------- Supplies ----------

function suppliesView() {
  const rows = state.supplies.map((s) => ({ s, status: supplyStatus(s, today()) })).sort((a, b) => a.status.days - b.status.days);
  return [
    h('div', { class: 'between' }, h('h1', {}, 'Supplies'), h('button', { type: 'button', class: 'main', onclick: () => supplySheet() }, 'Add item')),
    h('p', { class: 'soft' }, 'Add what you buy regularly, and see when it is time to restock.'),
    rows.length === 0 && h('p', { class: 'empty' }, 'Nothing here yet. Rice, detergent and toilet paper are good first items.'),
    rows.length > 0 && h('ul', { class: 'list boxed card' }, rows.map(({ s, status }) => h('li', { class: 'row' },
      h('button', { type: 'button', class: 'item grow', onclick: () => supplySheet(s) },
        h('span', { 'aria-hidden': 'true' }, { over: '🔴', near: '🟡', ok: '🟢' }[status.state]),
        h('span', { class: 'grow' }, h('b', {}, s.name), h('small', { class: `state-${status.state}` }, status.text), h('small', {}, `Every ${s.every_days === 1 ? 'day' : `${s.every_days} days`}`), h('small', {}, `Last bought ${formatDay(s.last_bought, { day: 'numeric', month: 'short' })}`))),
      s.last_bought < today() && h('button', { type: 'button', onclick: (e) => busy(e.currentTarget, async () => { Object.assign(s, await db.update('supplies', s.id, { last_bought: today() })); render(); toast(`${s.name}: ${supplyStatus(s, today()).text.toLowerCase()}.`); }) }, 'Bought')))),
  ];
}

function supplySheet(supply) {
  sheet(supply ? 'Edit item' : 'Add item', form({}, async (f) => {
    const values = { name: f.title.value.trim(), every_days: Number(f.every.value), last_bought: f.last.value };
    if (supply) Object.assign(supply, await db.update('supplies', supply.id, values));
    else state.supplies.push(...await db.insert('supplies', [values]));
    closeSheet();
    render();
  },
  field('Item', h('input', { name: 'title', required: true, maxLength: 60, pattern: '.*\\S.*', placeholder: 'Rice', value: supply?.name ?? '' })),
  field('I buy it every … days', h('input', { name: 'every', type: 'number', min: 1, max: 365, required: true, inputMode: 'numeric', value: supply?.every_days ?? 30 })),
  field('Last bought', h('input', { name: 'last', type: 'date', required: true, max: today(), value: supply?.last_bought ?? today() })),
  h('div', { class: 'actions' },
    supply && h('button', { type: 'button', class: 'danger', onclick: (e) => confirmDelete(e.currentTarget, async () => { await db.remove('supplies', supply.id); state.supplies = state.supplies.filter((s) => s !== supply); closeSheet(); render(); }) }, 'Delete'),
    h('button', { type: 'submit', class: 'main' }, 'Save'))));
}

// ---------- Alerts ----------

const ALERTS = [
  ['alert_evening', 'Evening reminder when nothing is logged'],
  ['alert_limits', 'A label reaches 80% or passes its limit'],
  ['alert_supplies', 'Supplies are due'],
  ['alert_weekly', 'Weekly report on Sunday'],
];

async function alertsSheet() {
  const linked = await db.telegramAccount();
  // The code is ready before the tap, because phones block links that open late.
  const code = linked ? null : await db.telegramCode();
  sheet('Alerts',
    linked
      ? h('div', { class: 'card' }, h('p', {}, '✅ Telegram is connected. You can also log spending there, such as “45k lunch”.'),
        h('div', { class: 'row' }, h('a', { class: 'button grow', href: `https://t.me/${TELEGRAM_BOT}`, target: '_blank', rel: 'noopener' }, 'Open Telegram'),
          h('button', { type: 'button', class: 'danger', onclick: (e) => busy(e.currentTarget, async () => { await db.disconnectTelegram(); await alertsSheet(); }) }, 'Disconnect')))
      : h('div', { class: 'card' }, h('p', {}, 'Connect Telegram to get alerts, and to log spending by sending a message such as “45k lunch”.'),
        h('a', { class: 'button main', href: `https://t.me/${TELEGRAM_BOT}?start=${code}`, target: '_blank', rel: 'noopener' }, 'Connect Telegram'),
        h('p', { class: 'hint' }, 'Tap Start in Telegram, then come back here.')),
    h('fieldset', { class: 'card' }, h('legend', {}, 'Send me'), ALERTS.map(([key, name]) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: state.settings[key], onchange: (e) => {
        const box = e.target;
        busy(box, async () => {
          try { state.settings = await db.saveSettings({ [key]: box.checked }); } catch (error) { box.checked = !box.checked; throw error; }
        });
      } }), name)), h('p', { class: 'hint' }, 'The reminder, supplies and weekly report arrive at 20:00, Vietnam time.')));
  document.querySelector('#sheet').dataset.waiting = linked ? '' : 'telegram';
}

// ---------- Account ----------

function accountSheet() {
  sheet('Account',
    h('p', {}, 'Signed in as ', h('b', {}, state.user.email)),
    h('p', { class: 'hint' }, 'Images are read on this device and are not uploaded or kept. Only the details you confirm are saved.'),
    h('div', { class: 'actions' }, h('button', { type: 'button', onclick: (e) => busy(e.currentTarget, async () => { const { error } = await auth.signOut({ scope: 'local' }); if (error) throw error; closeSheet(); }) }, 'Log out')));
}

function authView(mode = 'login', message = '') {
  tabs.hidden = true;
  const text = {
    login: ['Log in', 'See what you spend, and keep more of it.'],
    signup: ['Create account', 'Your spending is visible only to you.'],
    forgot: ['Send reset link', 'Enter your email to choose a new password.'],
    recover: ['Save password', 'Choose a new password.'],
  }[mode];
  const check = ({ data, error }) => { if (error) throw error; return data; };
  const redirect = window.location.origin;
  const swap = (to, name) => h('button', { type: 'button', class: 'link', onclick: () => authView(to) }, name);
  view.replaceChildren(h('div', { class: 'auth' },
    h('img', { src: '/icon.svg', alt: '' }), h('h1', {}, 'Smart Spending'), h('p', { class: 'soft' }, text[1]),
    message && h('p', { class: 'notice card', role: 'status' }, message),
    form({}, async (f) => {
      const email = f.email?.value.trim();
      const password = f.password?.value;
      if (mode === 'login') check(await auth.signInWithPassword({ email, password }));
      if (mode === 'signup') {
        const { session } = check(await auth.signUp({ email, password, options: { emailRedirectTo: redirect } }));
        if (!session) authView('login', `Check ${email} for a link to confirm your account, then log in.`);
      }
      if (mode === 'forgot') { check(await auth.resetPasswordForEmail(email, { redirectTo: redirect })); authView('login', `If ${email} has an account, a reset link is on its way.`); }
      if (mode === 'recover') { const { user } = check(await auth.updateUser({ password })); recovering = false; await start(user); }
    },
    mode !== 'recover' && field('Email', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'email' })),
    mode !== 'forgot' && field('Password', h('input', { name: 'password', type: 'password', required: true, minLength: mode === 'login' ? undefined : 8, autocomplete: mode === 'login' ? 'current-password' : 'new-password' }), mode !== 'login' && h('span', { class: 'hint' }, 'At least 8 characters')),
    h('button', { type: 'submit', class: 'main wide' }, text[0])),
    h('div', { class: 'between' }, mode === 'login' ? [swap('signup', 'Create an account'), swap('forgot', 'Forgot password?')] : swap('login', 'Back to log in'))));
}

// ---------- Navigation ----------

const VIEWS = { spending: ['🧾', 'Spending', spendingView], budget: ['🎯', 'Budget', budgetView], report: ['📊', 'Report', reportView], supplies: ['🧺', 'Supplies', suppliesView] };

function go(tab) {
  state.tab = tab;
  render();
  window.scrollTo(0, 0);
}

function render() {
  if (recovering) return;
  tabs.hidden = false;
  tabs.replaceChildren(...Object.entries(VIEWS).map(([id, [icon, name]]) => h('button', { type: 'button', 'aria-current': id === state.tab ? 'page' : null, onclick: () => go(id) }, h('span', { 'aria-hidden': 'true' }, icon), name)));
  view.replaceChildren(...VIEWS[state.tab][2]().flat(3).filter(Boolean));
}

// Supabase asks that its calls are not awaited inside this callback.
auth.onAuthStateChange((event, session) => {
  setTimeout(() => {
    if (event === 'PASSWORD_RECOVERY') { recovering = true; authView('recover'); }
    if (recovering) return;
    if (!session) { state = fresh(); authView(); return; }
    if (state.user?.id !== session.user.id) start(session.user);
  });
});

// Catches up when the app is shown again, which can be days later.
let shownOn = today();
document.addEventListener('visibilitychange', () => {
  const dialog = document.querySelector('#sheet');
  if (document.hidden || !state.user) return;
  if (dialog.open) {
    if (dialog.dataset.waiting === 'telegram') busy(null, async () => { if (await db.telegramAccount()) await alertsSheet(); });
    return;
  }
  // Spending may have been added in Telegram meanwhile.
  if (shownOn !== today()) Object.assign(state, { month: monthStart(today()), week: weekStart(today()) });
  shownOn = today();
  busy(null, async () => { await loadLists(); await refresh(); });
});
