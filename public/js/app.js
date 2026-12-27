import { boughtSupplies, crossedLimits, scopes } from './alerts.js';
import { budgetCard, budgetView, openPlan, walletReport } from './budget.js';
import { TELEGRAM_BOT } from './config.js';
import * as db from './db.js';
import { addDays, addMonths, formatDay, monthStart, today, weekStart } from './dates.js';
import { formatMoney, parseAmount, parseQuick } from './money.js';
import { pictureOf } from './icons.js';
import { KINDS, budgetDue, combine, givenFor, limitsOf, placeFor, takeObjective } from './plan.js';
import { matchLine, moneyInView, movementSheet, outList, rowOf } from './movements.js';
import { bestReading } from './receipt.js';
import { byLabel, limitState, sum, supplyStatus, weeklyReport } from './report.js';
import { beginSetup, setupView } from './setup.js';
import { amountInput, app, choose, confirmDelete, fillLabels, labelName, labelOf, labelSelect, labelTile, loadLists, loadSpending, needAmount, objectivePicker, objectiveTabs, refresh, reset, scope, scopeWith, state, suggest, walletOf } from './state.js';
import { big, busy, closeSheet, explain, field, form, h, icon, meter, picture, ruled, section, segments, sheet, toast } from './ui.js';

const view = document.querySelector('#view');
const tabs = document.querySelector('#tabs');
const { auth } = db.client;
let recovering = false; // a password reset link was opened

async function start(user) {
  reset(user);
  view.replaceChildren(h('p', { class: 'empty' }, 'Loading…'));
  try {
    const settings = await db.loadSettings();
    state.settings = settings ?? {};
    await Promise.all([loadLists(), loadSpending()]);
    // A new account starts with the setup, and an unfinished one goes on.
    if (settings?.setup?.step) state.setup = settings.setup;
    else if (!settings) {
      beginSetup();
      state.settings = await db.saveSettings({ setup: state.setup });
    }
    // The reminder in Telegram opens the new month's budget.
    const due = window.location.hash === '#budget' && !state.setup && budgetDue(state, state.budgets, today());
    if (window.location.hash === '#budget') { state.tab = 'budget'; window.history.replaceState(null, '', '/'); }
    if (due) await openPlan(due.month);
    else render();
  } catch (error) {
    console.error(error);
    view.replaceChildren(h('div', { class: 'empty' }, h('p', {}, explain(error)), h('button', { type: 'button', onclick: () => start(user) }, 'Try again')));
  }
}

// ---------- Saving spending ----------

async function saveSpending(rows, { undo = false } = {}) {
  const before = state.thisMonth;
  // The objective only matters while a spending has no label in a wallet.
  const saved = await db.insert('spendings', rows.map((r) => ({ ...r, objective_id: walletOf(r.label_id)?.objective_id ?? r.objective_id ?? scope().objective.id })));
  state.choices = [...saved.filter((r) => r.label_id), ...state.choices];
  const bought = boughtSupplies(state.supplies, saved);
  for (const { supply, day } of bought) Object.assign(supply, await db.update('supplies', supply.id, { last_bought: day }));
  await refresh();
  const aside = saved.every((r) => walletOf(r.label_id)?.kind === 'save');
  // Says where it went, unless that is the filtered objective or the main one.
  const elsewhere = scopes(state).find((s) => s.objective.id !== scope(state.filter).objective.id && s.all(saved).length === saved.length);
  const messages = [`${aside ? 'Set aside' : 'Saved'} ${formatMoney(sum(saved))}${elsewhere ? ` in ${elsewhere.name}` : ''}.`, ...scopes(state).flatMap((s) => crossedLimits(limitsOf(s), before, state.thisMonth))];
  if (saved.some((r) => scopeWith(r).isGiven(r))) messages.push('It counts in Giving.');
  if (bought.length) messages.push(`Marked as bought: ${bought.map((b) => b.supply.name).join(', ')}.`);
  toast(messages.join(' '), undo && !bought.length && {
    name: 'Undo',
    run: () => busy(null, async () => { await db.remove('spendings', saved.map((r) => r.id)); await refresh(); toast('Removed.'); }),
  });
}

// ---------- Money out ----------

const quickRow = (amount, note, label_id, objective_id) => ({ amount, note: note.slice(0, 500), label_id, objective_id, spent_on: today(), source: 'quick' });

async function quickAdd(text) {
  const quick = parseQuick(text);
  if (!quick) throw new Error('Add an amount, such as “45k lunch”.');
  if (quick.amount < 1000) throw new Error(`Did you mean ${quick.amount}k? Please type the amount in full.`);
  if (quick.amount > 1e11) throw new Error('That amount is too large. Please check it.');
  // "200k ads for business" goes to Business, whichever filter is on. With no
  // name and no filter, the words decide, as in Telegram.
  const open = takeObjective(text, state.objectives) ? null : state.objectives.find((o) => o.id === state.filter);
  const place = open ? { scope: scope(open.id), label_id: suggest(quick.note, scope(open.id)) } : placeFor(quick.note, state, state.choices);
  await saveSpending([{ ...quickRow(quick.amount, quick.note, place.label_id, place.scope.objective.id), given: givenFor(quick.note, place.scope, place.label_id) }], { undo: true });
}

function moneyOutView() {
  const due = state.supplies.filter((x) => supplyStatus(x, today()).days <= 0);
  const files = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: (e) => { const picked = [...e.target.files]; e.target.value = ''; if (picked.length) reviewImages(picked); } });
  // Shown once the box is tapped, to keep the page quiet.
  const more = h('div', { class: 'chips wrap', hidden: true },
    state.favourites.map((f) => h('button', { type: 'button', onclick: (e) => busy(e.currentTarget, () => saveSpending([quickRow(f.amount, f.name, f.label_id)], { undo: true })) }, `${f.name} ${formatMoney(f.amount)}`)),
    h('button', { type: 'button', onclick: () => spendingSheet() }, 'Enter details'),
    h('button', { type: 'button', onclick: favouritesSheet }, state.favourites.length ? 'Edit favourites' : 'Add a favourite'));
  return [
    h('div', { class: 'between top' }, h('h1', { class: 'grow' }, 'Money out'),
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Alerts', onclick: (e) => busy(e.currentTarget, alertsSheet) }, icon('bell')),
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Account', onclick: accountSheet }, icon('person'))),
    budgetCard(),
    form({ class: 'quick' }, (f) => quickAdd(f.quick.value),
      h('input', { name: 'quick', 'aria-label': 'Add spending', placeholder: '45k lunch', autocomplete: 'off', enterKeyHint: 'done', onfocus: () => { more.hidden = false; } }),
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Scan image', onclick: () => files.click() }, picture('camera', 24)),
      h('button', { type: 'submit', class: 'main', 'aria-label': 'Add' }, icon('arrow')), files),
    more,
    due.length > 0 && h('div', { class: 'notice between' },
      h('span', {}, `Time to restock: ${due.map((x) => x.name).join(', ')}`),
      h('button', { type: 'button', class: 'link', onclick: () => go('supplies') }, 'See')),
    outList(spendingSheet, moveMonth),
  ];
}

async function moveMonth(n) {
  await busy(null, async () => {
    state.month = addMonths(state.month, n);
    state.filter = null;
    await refresh();
  });
}

// What it was, who it was for, and its objective. The types are the ones this
// person uses most, and the rest are one tap away.
const COMMON = ['Groceries', 'Eating out', 'Cafés & bars', 'Self-care', 'Transport', 'Shopping', 'Fun'];
function kindPicker(row, note) {
  const box = h('div', {});
  let own = row ? scopeWith(row) : scope();
  let label_id = row?.label_id ?? null;
  let given = row?.given ?? false;
  let all = false;
  const draw = () => {
    const uses = new Map();
    for (const c of state.choices) uses.set(c.label_id, (uses.get(c.label_id) ?? 0) + 1);
    const rank = (l) => (l.id === label_id ? 1e6 : (uses.get(l.id) ?? 0) + (COMMON.includes(l.name) ? 0.5 : 0));
    const labels = own.labels.filter((l) => walletOf(l.id)?.kind !== 'save' || l.id === label_id);
    const top = new Set([...labels].sort((a, b) => rank(b) - rank(a)).slice(0, 7));
    const choose = (id) => { label_id = id; own = id && walletOf(id) ? scope(walletOf(id).objective_id) : own; draw(); };
    const select = all && labelSelect(label_id);
    if (select) select.addEventListener('change', () => choose(select.value || null));
    const value = { label_id, objective_id: own.objective.id, given: true };
    const counts = own.isGiven(value);
    box.replaceChildren(...[
      h('fieldset', {}, h('legend', {}, 'What was it?'), h('div', { class: 'types' },
        labels.filter((l) => top.has(l)).map((l) => h('button', { type: 'button', 'aria-pressed': String(l.id === label_id), onclick: () => choose(l.id === label_id ? null : l.id) }, picture(pictureOf(l.name, walletOf(l.id)?.name), 24), h('span', {}, l.name))),
        h('button', { type: 'button', 'aria-expanded': String(all), onclick: () => { all = !all; draw(); } }, h('b', {}, all ? 'Fewer' : 'All types'))), select),
      // Only where it changes something. A gift is in Giving already.
      counts && segments('Who was it for?', [['me', 'Me'], ['other', 'Someone else']], given ? 'other' : 'me', (v) => { given = v === 'other'; draw(); }),
      counts && given && h('p', { class: 'tip' }, picture('gift'), h('span', {}, 'Counts in ', h('b', {}, own.giving.name), `${walletOf(label_id) ? `, not in ${walletOf(label_id).name}` : ''}.${label_id ? ` It still shows as ${labelName(label_id).toLowerCase()}.` : ''}`)),
      state.objectives.length > 1 && segments('Objective', state.objectives.map((o) => [o.id, KINDS[o.kind].name, o.kind]), own.objective.id, (id) => {
        const to = scope(id);
        label_id = to.labels.find((l) => l.name === labelOf(label_id)?.name)?.id ?? suggest(note(), to) ?? null;
        own = to;
        draw();
      }),
    ].filter(Boolean));
  };
  draw();
  return {
    box,
    guess: (id) => { if (id === label_id) return; label_id = id; own = id && walletOf(id) ? scope(walletOf(id).objective_id) : own; draw(); },
    value: () => ({ label_id, objective_id: own.objective.id, given: given && own.isGiven({ label_id, objective_id: own.objective.id, given: true }) }),
  };
}

// preset is a label to start with, for money set aside.
function spendingSheet(row, preset) {
  const { input, hint } = amountInput(row?.amount, { required: true });
  const aside = preset && labelSelect(preset);
  const text = () => { const f = input.form; return f ? `${f.shop.value} ${f.note.value}`.trim() : ''; };
  const kind = !preset && kindPicker(row, text);
  let chosen = Boolean(row ?? preset);
  if (kind) kind.box.addEventListener('click', () => { chosen = true; });
  const guess = () => { if (!chosen) kind.guess(suggest(input.form.shop.value) ?? suggest(input.form.note.value) ?? null); };
  sheet(row ? 'Spending details' : preset ? 'Add money set aside' : 'Add spending', form({}, async (f) => {
    const values = { amount: needAmount(f.amount.value), ...(kind ? kind.value() : { label_id: aside.value || null }), spent_on: f.day.value, shop: f.shop.value.trim(), note: f.note.value.trim() };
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
  row && h('div', { class: 'between field' }, h('b', { class: 'grow' }, row.shop || row.note || labelName(row.label_id)), matchLine(rowOf(row))),
  field('Amount', input, hint),
  kind ? kind.box : field('Label', aside),
  field('Date', h('input', { type: 'date', name: 'day', required: true, max: today(), value: row?.spent_on ?? today() })),
  field('Shop or person', h('input', { name: 'shop', maxLength: 120, value: row?.shop ?? '', oninput: guess })),
  field('Note', h('input', { name: 'note', maxLength: 500, value: row?.note ?? '', oninput: guess })),
  h('label', { class: 'check', hidden: Boolean(row) }, h('input', { type: 'checkbox', name: 'favourite' }), 'Also save as a favourite'),
  row && h('p', { class: 'hint' }, `Added ${new Date(row.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}, ${state.movements.some((m) => m.id === row.id) ? 'from a phone notification' : { manual: 'by hand', quick: 'with quick add', image: 'from an image' }[row.source]}.`),
  row && state.movements.some((m) => m.id === row.id && m.bank) && h('button', { type: 'button', class: 'link', onclick: () => movementSheet(rowOf(row)) }, 'This was my own transfer'),
  h('div', { class: 'actions' },
    row && h('button', { type: 'button', class: 'danger', onclick: (e) => confirmDelete(e.currentTarget, async () => { await db.remove('spendings', row.id); closeSheet(); await refresh(); toast('Deleted.'); }) }, 'Delete'),
    h('button', { type: 'submit', class: 'main' }, 'Save'))));
}

function favouritesSheet() {
  const { input, hint } = amountInput();
  sheet('Favourites',
    h('p', { class: 'hint' }, 'One tap logs a favourite for today.'),
    state.favourites.length > 0 && h('ul', { class: 'list field' }, state.favourites.map((f) => h('li', { class: 'row' }, labelTile(f.label_id),
      h('span', { class: 'grow' }, h('b', {}, f.name), h('small', {}, `${formatMoney(f.amount)}, ${labelName(f.label_id)}`)),
      h('button', { type: 'button', class: 'danger', onclick: (e) => confirmDelete(e.currentTarget, async () => { await db.remove('favourites', f.id); state.favourites = state.favourites.filter((x) => x !== f); render(); favouritesSheet(); }) }, 'Delete')))),
    form({}, async (f) => {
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
  days: 'These are from more than one day, but are all saved on the date below. Scan one day at a time to keep them apart.',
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
  let objective = scope().objective.id;
  const whole = () => suggest(result.shop, scope(objective)) ?? suggest(result.note, scope(objective)) ?? null;
  const labelFor = (name) => suggest(name, scope(objective)) ?? whole();
  const lines = result.items.map((i) => ({ ...i, label: labelFor(i.name) }));
  const isList = result.kind === 'list';
  // Split when the items are trustworthy and belong to different labels.
  let split = isList || (lines.length > 1 && !result.doubts.includes('sum') && lines.every((l) => l.label) && new Set(lines.map((l) => l.label)).size > 1);

  const url = URL.createObjectURL(file);
  const image = h('img', { class: 'preview', alt: 'The image being read', src: url, onload: () => URL.revokeObjectURL(url) });
  const notes = result.doubts.map((d) => (d === 'sum'
    ? `The items add up to ${formatMoney(result.itemsTotal)}, but the total reads ${formatMoney(result.total)}. Please check which is right.`
    : DOUBTS[d]));

  const { input: total, hint: totalHint } = amountInput(result.total);
  const mostly = () => whole() ?? (result.items.length ? byLabel(result.items.map((i) => ({ label_id: labelFor(i.name), amount: i.amount })))[0].id : null);
  const label = labelSelect(mostly(), objective);
  const oneBox = h('div', {}, field(result.kind === 'receipt' ? 'Total' : 'Amount', total, totalHint), field('Label', label));
  const added = h('p', { class: 'hint', 'aria-live': 'polite' });
  const editors = lines.map((line) => {
    const name = h('input', { value: line.name, 'aria-label': 'Item', placeholder: 'Item' });
    const { input } = amountInput(line.amount, { 'aria-label': 'Item amount', placeholder: 'Leave empty to skip' });
    const select = labelSelect(line.label, objective);
    return { name, input, select, box: h('div', { class: 'line' }, name, input, select) };
  });
  // Fees, tax and discounts belong to no item, so each label takes its share.
  const listed = sum(lines);
  const between = !isList && listed > 0 && result.total !== null && !result.doubts.includes('sum') ? result.total - listed : 0;
  const addUp = () => {
    added.textContent = `These add up to ${formatMoney(editors.reduce((s, e) => s + (parseAmount(e.input.value) ?? 0), 0))}. Clear an amount to leave that item out.`
      + (between ? ` ${between > 0 ? 'Fees and tax' : 'A discount'} of ${formatMoney(Math.abs(between))} will be shared between the labels.` : '');
  };
  const linesBox = h('div', {}, added, editors.map((e) => { e.input.addEventListener('input', addUp); return e.box; }));
  addUp();
  const toggle = h('input', { type: 'checkbox', checked: split, onchange: () => { split = toggle.checked; show(); } });
  const show = () => { oneBox.hidden = split; linesBox.hidden = !split; };
  show();
  const picker = objectivePicker(objective, (id) => {
    objective = id;
    fillLabels(label, label.value, id);
    label.value ||= mostly() ?? '';
    for (const e of editors) { fillLabels(e.select, e.select.value, id); e.select.value ||= labelFor(e.name.value) ?? ''; }
  });

  sheet(title, image, form({}, async (f) => {
    const common = { objective_id: objective, spent_on: f.day.value, source: 'image' };
    const shop = f.shop?.value.trim() ?? '';
    const note = f.note?.value.trim() ?? '';
    let rows;
    if (split) {
      const items = editors.filter((e) => e.input.value.trim()).map((e) => ({ name: e.name.value.trim(), amount: needAmount(e.input.value), label_id: e.select.value || null }));
      if (!items.length) throw new Error('Keep at least one item, or skip this image.');
      rows = isList
        ? items.map((i) => ({ ...common, shop: i.name.slice(0, 120), note: '', amount: i.amount, label_id: i.label_id }))
        // One spending for each label, with its items as the note.
        : byLabel(items).map(({ id, amount }) => ({ ...common, shop, amount: Math.max(1, Math.round(amount * (1 + between / (listed || 1)))), label_id: id, note: items.filter((i) => i.label_id === id).map((i) => i.name).filter(Boolean).join(', ').slice(0, 500) }));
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
  picker, oneBox, linesBox,
  h('p', { class: 'hint field' }, 'A digit can be misread, so compare the amounts with the image before you confirm.'),
  !isList && !lines.length && field('Note', h('input', { name: 'note', maxLength: 500, value: result.note })),
  h('div', { class: 'actions' }, h('button', { type: 'button', onclick: next }, 'Skip'), h('button', { type: 'submit', class: 'main' }, 'Confirm'))));
}

// ---------- Weekly report ----------

function reportView() {
  const every = scopes(state);
  const all = state.reportAll && every.length > 1;
  const one = scope();
  const s = all ? combine(every) : { ...one, limits: limitsOf(one), goal: one.objective.weekly_goal };
  const look = all ? '' : one.objective.kind;
  const kindOf = (id) => look || scopeWith({ label_id: id }).objective.kind;
  const nameOf = (id) => s.labels.find((l) => l.id === id)?.name ?? labelName(id);
  const r = weeklyReport({ rows: s.spent(state.weekRows), monthRows: s.spent(state.thisMonth), labels: s.labels, limits: s.limits, fixed: s.fixed, goal: s.goal, week: state.week, today: today() });
  const highest = Math.max(...r.days.map((d) => d.amount), 1);
  const picked = r.days.find((d) => d.day === state.pickedDay);
  const change = r.total - r.before;
  const aside = sum(s.setAside(state.weekRows).filter((x) => x.spent_on >= r.start && x.spent_on <= r.end));
  const given = sum(s.spent(state.weekRows).filter((x) => x.spent_on >= r.start && x.spent_on <= r.end && s.isGiven(x)));
  const move = (n) => busy(null, async () => { state.week = addDays(state.week, n); state.pickedDay = null; await refresh(); });
  const over = limitState(r.total, r.goal) === 'over' ? 'over' : '';
  return [
    h('h1', {}, 'Weekly report'),
    every.length > 1 && objectiveTabs({ all: { on: all, pick: () => { state.reportAll = true; render(); } } }),
    h('div', { class: 'month' },
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Previous week', onclick: () => move(-7) }, icon('back')),
      h('h2', {}, `${formatDay(r.start, { day: 'numeric', month: 'short' })} – ${formatDay(r.end, { day: 'numeric', month: 'short' })}`),
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Next week', disabled: r.end >= today(), onclick: () => move(7) }, icon('arrow'))),
    h('section', { class: 'hero' }, h('p', { class: 'lead' }, 'Everyday spending'), big(formatMoney(r.total)),
    r.goal
      ? [meter(r.total, r.goal, `${look} ${over}`, `${Math.round((r.total / r.goal) * 100)}% of the weekly goal`),
        h('p', {}, over ? h('b', { class: 'figure over' }, `${formatMoney(r.total - r.goal)} over`) : `${formatMoney(r.goal - r.total)} left`, ` of your ${formatMoney(r.goal)} ${all ? 'goals together' : 'goal'}`)]
      : !all && h('button', { type: 'button', class: 'link', onclick: () => go('budget') }, 'Set a weekly goal'),
    r.hasBefore && h('p', { class: 'soft' }, change === 0 ? 'The same as' : `${formatMoney(Math.abs(change))} ${change > 0 ? 'more' : 'less'} than`, r.running ? ' the same days last week.' : ' the week before.')),
    r.fixedTotal > 0 && h('p', { class: 'soft' }, `Fixed costs of ${formatMoney(r.fixedTotal)} are not counted here.`),
    given > 0 && h('p', { class: 'soft' }, `${formatMoney(given)} was for other people, and counts in Giving.`),
    aside > 0 && h('p', { class: 'soft' }, `You also set aside ${formatMoney(aside)}.`),
    r.count === 0 && h('p', { class: 'empty' }, 'No everyday spending logged in this week.'),
    all && [section('By objective'), h('ul', { class: 'list' }, every.map((o) => objectiveRow(o, r)))],
    r.tips.length > 0 && [section('Tips for you'), h('ul', { class: 'tips' }, r.tips.map((t) => h('li', {}, t)))],
    r.count > 0 && [section('By day'),
      h('ul', { class: 'bars' }, r.days.map(({ day, amount }) => {
        const bar = h('i');
        bar.style.height = `${amount ? Math.max(3, (amount / highest) * 100) : 0}%`;
        return h('li', {}, h('button', { type: 'button', 'aria-pressed': String(state.pickedDay === day), 'aria-label': `${formatDay(day)}: ${formatMoney(amount)}`, title: formatMoney(amount), onclick: () => { state.pickedDay = state.pickedDay === day ? null : day; render(); } }, bar), formatDay(day, { weekday: 'short' }));
      })),
      h('p', { class: 'soft', 'aria-live': 'polite' }, picked ? `${formatDay(picked.day)}: ${formatMoney(picked.amount)}` : 'Tap a day to see its amount.')],
    r.count > 0 && [section('By label'), h('ul', { class: 'list' },
      r.top.map(({ id, amount }) => ruled({ lead: labelTile(id, kindOf(id)), state: kindOf(id), name: nameOf(id), right: formatMoney(amount), sub: `${Math.round((amount / r.total) * 100)}% of the week`, bar: [amount, r.top[0].amount] })))],
    all ? every.map((o) => walletReport(o, `${o.name} wallets`)) : walletReport(one),
  ];
}

// One objective's week in the report over all of them. A tap opens its own.
function objectiveRow(o, { start, end, total }) {
  const spent = sum(o.spent(state.weekRows).filter((x) => x.spent_on >= start && x.spent_on <= end && !o.fixed.has(x.label_id)));
  const goal = o.objective.weekly_goal;
  const over = limitState(spent, goal) === 'over';
  return ruled({
    lead: h('i', { class: `dot ${o.objective.kind}` }), name: o.name, right: formatMoney(spent), state: over ? 'over' : o.objective.kind, bar: goal === null ? [spent, total] : [spent, goal],
    sub: goal === null ? `${total ? Math.round((spent / total) * 100) : 0}% of the week, no goal set` : over ? `${formatMoney(spent - goal)} over the ${formatMoney(goal)} goal` : `${formatMoney(goal - spent)} left of the ${formatMoney(goal)} goal`,
    onclick: () => { choose(o.objective.id); window.scrollTo(0, 0); },
  });
}

// ---------- Supplies ----------

function suppliesView() {
  const rows = state.supplies.map((s) => ({ s, status: supplyStatus(s, today()) })).sort((a, b) => a.status.days - b.status.days);
  return [
    h('div', { class: 'between top' }, h('h1', {}, 'Supplies'), h('button', { type: 'button', class: 'main', onclick: () => supplySheet() }, 'Add item')),
    h('p', { class: 'soft' }, 'Add what you buy regularly, and see when it is time to restock.'),
    rows.length === 0 && h('p', { class: 'empty' }, 'Nothing here yet. Rice, detergent and toilet paper are good first items.'),
    rows.length > 0 && h('ul', { class: 'list' }, rows.map(({ s, status }) => h('li', { class: 'row' },
      h('button', { type: 'button', class: 'ruled grow', onclick: () => supplySheet(s) },
        h('b', {}, s.name), h('span', { class: `figure ${status.state === 'over' ? 'over' : ''}` }, status.text), h('small', {}, `Every ${s.every_days === 1 ? 'day' : `${s.every_days} days`}, last bought ${formatDay(s.last_bought, { day: 'numeric', month: 'short' })}`)),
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
  ['alert_limits', 'A wallet or label reaches 80% or passes its limit'],
  ['alert_supplies', 'Supplies are due'],
  ['alert_weekly', 'Weekly report on Sunday'],
  ['alert_budget', 'Set the next month’s budget'],
];

// Three ways to connect, because the link alone fails where Telegram isn't
// installed or t.me is blocked. All of them send the same one-time code.
function connectBox(code) {
  const command = `/start ${code}`;
  const address = `tg://resolve?domain=${TELEGRAM_BOT}&start=${code}`;
  const link = (href, text, main) => h('a', { class: `button${main ? ' main' : ''}`, href, target: href.startsWith('tg:') ? null : '_blank', rel: 'noopener' }, text);
  const text = h('input', { readOnly: true, value: command, 'aria-label': 'Message to send', onclick: (e) => e.target.select() });
  const copy = async (e) => {
    const button = e.currentTarget;
    try { await navigator.clipboard.writeText(command); button.textContent = 'Copied'; } catch { text.select(); toast('Select the message and copy it.'); }
  };
  return h('div', { class: 'block' },
    h('p', {}, 'Connect Telegram to get alerts, and to log spending by sending a message such as “45k lunch”.'),
    link(address, 'Open the Telegram app', true),
    link(`https://web.telegram.org/a/#?tgaddr=${encodeURIComponent(address)}`, 'Open Telegram in the browser'),
    h('p', { class: 'hint' }, 'Then tap Start in the chat.'),
    h('p', {}, h('b', {}, 'Nothing opened, or no Start button?')),
    h('p', {}, 'In Telegram, search for ', h('b', {}, `@${TELEGRAM_BOT}`), ' and send it this message:'),
    h('div', { class: 'row' }, text, h('button', { type: 'button', onclick: copy }, 'Copy')),
    h('p', { class: 'hint', role: 'status' }, 'Waiting for Telegram. This page updates by itself. The message works once, for 15 minutes.'));
}

// Notices the connection while Telegram is open beside this page.
let watching;
function watchTelegram() {
  clearInterval(watching);
  const dialog = document.querySelector('#sheet');
  const box = dialog.lastChild;
  const until = Date.now() + 15 * 60000;
  watching = setInterval(async () => {
    if (!dialog.open || !box.isConnected || Date.now() > until) { clearInterval(watching); return; }
    const linked = await db.telegramAccount().catch(() => null);
    if (!linked || !box.isConnected) return;
    clearInterval(watching);
    await busy(null, alertsSheet);
    toast('Telegram is connected.');
  }, 3000);
}

async function alertsSheet() {
  const linked = await db.telegramAccount();
  // The code is ready before the tap, because phones block links that open late.
  const code = linked ? null : await db.telegramCode();
  sheet('Alerts',
    linked
      ? h('div', { class: 'block' }, h('p', {}, `Telegram is connected. Send spending to @${TELEGRAM_BOT}, such as “45k lunch”.`),
        h('div', { class: 'row' }, h('a', { class: 'button grow', href: `https://t.me/${TELEGRAM_BOT}`, target: '_blank', rel: 'noopener' }, 'Open Telegram'),
          h('button', { type: 'button', class: 'danger', onclick: (e) => busy(e.currentTarget, async () => { await db.disconnectTelegram(); await alertsSheet(); }) }, 'Disconnect')))
      : connectBox(code),
    h('fieldset', {}, h('legend', {}, 'Send me'), ALERTS.map(([key, name]) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: state.settings[key] ?? true, onchange: (e) => {
        const box = e.target;
        busy(box, async () => {
          try { state.settings = await db.saveSettings({ [key]: box.checked }); } catch (error) { box.checked = !box.checked; throw error; }
        });
      } }), name)), h('p', { class: 'hint' }, 'The reminder, supplies and weekly report arrive at 20:00, Vietnam time. The budget is asked at 22:00 on the last day of the month, and for up to 3 more evenings until you set it.')));
  document.querySelector('#sheet').dataset.waiting = linked ? '' : 'telegram';
  if (!linked) watchTelegram();
}

// ---------- Account ----------

function accountSheet() {
  sheet('Account',
    h('p', { class: 'field' }, 'Signed in as ', h('b', {}, state.user.email)),
    h('div', { class: 'block' }, segments('Colours', [['light', 'Light'], ['dark', 'Dark'], ['phone', 'Same as phone']], window.theme.get(), window.theme.set)),
    h('p', { class: 'hint' }, 'Images are read on this device and are not uploaded or kept. Only the details you confirm are saved.'),
    h('div', { class: 'actions' }, !state.setup && h('button', { type: 'button', onclick: () => { closeSheet(); beginSetup('full', scope().objective.kind); } }, 'Run setup again'),
      h('button', { type: 'button', onclick: (e) => busy(e.currentTarget, async () => { const { error } = await auth.signOut({ scope: 'local' }); if (error) throw error; closeSheet(); }) }, 'Log out')));
}

function authView(mode = 'login', message = '') {
  tabs.hidden = true;
  document.body.classList.remove('welcoming', 'setting');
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

const VIEWS = { out: ['Money out', moneyOutView], in: ['Money in', () => moneyInView(moveMonth)], budget: ['Budget', () => budgetView((label) => spendingSheet(undefined, label))], report: ['Report', reportView], supplies: ['Supplies', suppliesView] };

function go(tab) {
  Object.assign(state, { tab, wallet: null, plan: null });
  render();
  window.scrollTo(0, 0);
}

function render() {
  if (recovering || !state.user) return;
  const setup = Boolean(state.setup);
  tabs.hidden = setup;
  document.body.classList.toggle('welcoming', state.setup?.step === 'welcome');
  document.body.classList.toggle('setting', setup);
  tabs.replaceChildren(...Object.entries(VIEWS).map(([id, [name]]) => h('button', { type: 'button', 'aria-current': id === state.tab ? 'page' : null, onclick: () => go(id) }, name)));
  view.replaceChildren(...(setup ? setupView() : VIEWS[state.tab][1]()).flat(4).filter(Boolean));
}
Object.assign(app, { render, go, alerts: alertsSheet });

// Supabase asks that its calls are not awaited inside this callback.
auth.onAuthStateChange((event, session) => {
  setTimeout(() => {
    if (event === 'PASSWORD_RECOVERY') { recovering = true; authView('recover'); }
    if (recovering) return;
    if (!session) { reset(); authView(); return; }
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
  if (state.setup) return; // would clear what is being typed
  // Spending may have been added in Telegram meanwhile.
  if (shownOn !== today()) Object.assign(state, { month: monthStart(today()), week: weekStart(today()) });
  shownOn = today();
  busy(null, async () => { await loadLists(); await refresh(); });
});
