// The first-time setup, one question on each screen. The answers are kept in
// a draft, saved after every step, and become wallets and labels in one go.
// The same steps add another objective, or change one that exists.
import * as db from './db.js';
import { addMonths, formatDay, monthStart, today } from './dates.js';
import { formatMoney, parseAmount, parseQuick } from './money.js';
import { KINDS, TEMPLATES, givenFor, scopeOf, targetPlan, weeklyGoal } from './plan.js';
import { amountInput, app, loadLists, needAmount, optionalAmount, refresh, scope, state, suggest } from './state.js';
import { pictureOf } from './icons.js';
import { big, busy, closeSheet, field, form, h, icon, sheet, tile, toast } from './ui.js';
import { blocks } from './budget.js';

const STEPS = {
  full: ['welcome', 'objective', 'amount', 'wallets', 'split', 'target', 'first'],
  objective: ['amount', 'wallets', 'split', 'target'],
};
const PAGES = { welcome, objective, amount, wallets, split, target, first };
const id = () => crypto.randomUUID();
const money = (n) => (n ?? 0).toLocaleString('vi-VN');

// ---------- The draft ----------

// Starts from what the person already has, then adds the suggestions.
function draftOf(kind) {
  const own = state.objectives.find((o) => o.kind === kind);
  const s = own ? scopeOf(state, own.id) : null;
  const total = own?.monthly_amount ?? null;
  const taken = new Set((s?.loose ?? []).map((l) => l.name));
  const suggested = TEMPLATES[kind].map((t) => ({ id: id(), name: t.name, kind: t.kind, giving: t.giving, share: t.share, amount: null, on: !own, old: false,
    labels: t.labels.map((l) => ({ id: id(), name: l.name, on: l.on, old: false, fixed: l.fixed, goal: l.goal, limit: null, target: null, start: 0 })) }));
  const mine = (s?.wallets ?? []).map((w) => {
    const t = suggested.find((x) => x.name === w.name);
    const labels = s.labelsIn(w).map((l) => ({ id: l.id, name: l.name, on: true, old: true, fixed: l.fixed, limit: l.monthly_limit, target: l.target_amount, start: l.target_start, goal: t?.labels.find((x) => x.name === l.name)?.goal }));
    const extra = (t?.labels ?? []).filter((l) => !taken.has(l.name) && !labels.some((x) => x.name === l.name)).map((l) => ({ ...l, on: !labels.length && l.on }));
    return { id: w.id, name: w.name, kind: w.kind, giving: w.giving, amount: w.monthly_amount, on: true, old: true, labels: [...labels, ...extra],
      share: w.monthly_amount !== null && total ? (w.monthly_amount / total) * 100 : t?.share ?? null };
  });
  const list = [...mine, ...suggested.filter((t) => !mine.some((w) => w.name === t.name))];
  return { kind, id: own?.id ?? id(), position: own?.position ?? Math.max(-1, ...state.objectives.map((o) => o.position)) + 1, old: Boolean(own),
    total, goal: own?.weekly_goal ?? undefined, wallets: list, target: null, auto: true };
}

export function beginSetup(steps = 'full', kind = 'personal') {
  state.setup = { steps, step: STEPS[steps][0], ...draftOf(kind) };
  app.render();
  window.scrollTo(0, 0);
}

const on = (d, kind) => d.wallets.filter((w) => w.on && (!kind || w.kind === kind));
const add = (list) => list.reduce((s, w) => s + (w.amount ?? 0), 0);
const fixedLabels = (d) => on(d, 'spend').flatMap((w) => w.labels.filter((l) => l.on && l.fixed));
const suggestedGoal = (d) => (d.total ? weeklyGoal(d.total, add(on(d, 'save')), fixedLabels(d).reduce((s, l) => s + (l.limit ?? 0), 0)) : null);

// Amounts follow the shares. What rounding leaves over goes to the first wallet.
function share(d) {
  for (const w of d.wallets) w.amount = Math.floor((d.total * (w.share ?? 0)) / 100 / 10000) * 10000;
  const rest = d.total - add(on(d));
  const whole = Math.round(on(d).reduce((s, w) => s + (w.share ?? 0), 0)) === 100;
  if (whole && rest > 0) on(d)[0].amount += rest;
}

function firstTarget(d) {
  const labels = on(d, 'save').flatMap((w) => w.labels.filter((l) => l.on));
  const existing = labels.find((l) => l.target);
  if (existing) return { label: existing.id, amount: existing.target, start: existing.start };
  const label = labels.find((l) => l.goal);
  const base = on(d, 'spend')[0]?.amount;
  return label && base ? { label: label.id, amount: base * 3, start: 0 } : null;
}

const keep = async () => { state.settings = await db.saveSettings({ setup: state.setup }); };

async function move(by) {
  const d = state.setup;
  const steps = STEPS[d.steps];
  let at = steps.indexOf(d.step) + by;
  // Without a monthly amount there is nothing to split.
  if (steps[at] === 'split' && !d.total) at += by;
  if (at < 0) return cancel();
  if (by > 0 && d.step === 'target') { await save(d); if (at >= steps.length) return finish(); }
  d.step = steps[at];
  if (d.step === 'split' && on(d).every((w) => w.amount === null)) share(d);
  if (d.step === 'target' && (d.auto || !on(d, 'save').some((w) => w.labels.some((l) => l.on && l.id === d.target?.label)))) d.target = d.target === null && !d.auto ? null : firstTarget(d);
  await keep();
  app.render();
  window.scrollTo(0, 0);
}

async function cancel() {
  state.settings = await db.saveSettings({ setup: null });
  state.setup = null;
  app.render();
}

async function finish(message = 'Your wallets are ready.') {
  await cancel();
  app.go('budget');
  toast(message);
}

// Ids are made on the device, so trying again after a lost connection
// updates the same rows and creates nothing twice.
async function save(d) {
  const target = d.target;
  const list = on(d);
  const amounts = { monthly_amount: d.total, weekly_goal: d.goal === undefined ? suggestedGoal(d) : d.goal };
  await db.upsert('objectives', [{ id: d.id, kind: d.kind, position: d.position, ...amounts }]);
  if (list.length) await db.upsert('wallets', list.map((w, position) => ({ id: w.id, objective_id: d.id, name: w.name, kind: w.kind, giving: Boolean(w.giving), monthly_amount: w.amount || null, position })));
  await db.upsert('month_budgets', [{ objective_id: d.id, month: monthStart(today()), ...amounts, wallets: Object.fromEntries(list.map((w) => [w.id, w.amount || null])) }]);
  // Labels and wallets that were unticked keep their spending.
  for (const l of list.flatMap((w) => w.labels.filter((x) => x.old && !x.on))) await db.update('labels', l.id, { wallet_id: null });
  const gone = d.wallets.filter((w) => w.old && !w.on).map((w) => w.id);
  if (gone.length) await db.remove('wallets', gone);
  const labels = list.flatMap((w) => w.labels.filter((l) => l.on).map((l) => ({ ...l, wallet: w })));
  if (labels.length) {
    await db.upsert('labels', labels.map((l, position) => {
      const chosen = target?.label === l.id;
      return { id: l.id, wallet_id: l.wallet.id, name: l.name, position, fixed: l.wallet.kind === 'spend' && l.fixed, monthly_limit: l.limit,
        target_amount: chosen ? target.amount : l.target, target_start: chosen ? target.start : l.start };
    }));
  }
  for (const w of list) { w.old = true; for (const l of w.labels) l.old = l.on; }
  await loadLists();
  state.objective = d.id;
  await refresh();
}

// ---------- The frame ----------

export function setupView() {
  const d = state.setup;
  if (d.step === 'welcome') return welcome(d);
  // Splitting and targets are two screens of one step.
  const groups = STEPS[d.steps].filter((s) => s !== 'target');
  const n = groups.indexOf(d.step === 'target' ? 'split' : d.step) + 1;
  return [
    h('div', { class: 'between steps' },
      h('button', { type: 'button', class: 'back', 'aria-label': 'Back', onclick: (e) => busy(e.currentTarget, () => move(-1)) }, icon('back')),
      h('span', { class: 'grow' }, `Step ${n} of ${groups.length}`),
      h('button', { type: 'button', class: 'link', onclick: (e) => busy(e.currentTarget, () => (d.step === 'first' ? finish() : move(1))) }, 'Skip')),
    h('div', { class: 'progress', 'aria-hidden': 'true' }, groups.map((_, i) => h('i', { class: i < n ? 'on' : null }))),
    ...PAGES[d.step](d),
  ];
}

const head = (title, text) => [h('h1', {}, title), h('p', { class: 'soft' }, text)];
const next = (text, type = 'submit') => h('button', { type, class: 'main wide next' }, h('span', {}, text), icon('arrow'));

// ---------- The steps ----------

function welcome(d) {
  const has = state.objectives.length > 0;
  return [h('div', { class: 'welcome' },
    h('b', {}, 'Smart Spending'),
    h('h1', {}, 'Plan your money before you spend it.'),
    h('ul', { class: 'shares' }, TEMPLATES.personal.map((w) => { const bar = h('i'); bar.style.width = `${w.share * 2}%`; return h('li', {}, tile(pictureOf(w.name)), h('span', {}, w.name), h('span', {}, bar, `${w.share}%`)); })),
    h('p', {}, `Split each month into ${TEMPLATES.personal.length} wallets. A wallet is a plan, not a bank account, so no money moves.`),
    h('button', { type: 'button', class: 'main wide next', onclick: (e) => busy(e.currentTarget, () => move(1)) }, h('span', {}, 'Start setup'), icon('arrow')),
    h('button', { type: 'button', class: 'link', onclick: (e) => busy(e.currentTarget, async () => { if (has) await cancel(); else { d.target = null; await save(d); await finish(); } }) }, has ? 'Cancel' : `Skip and use these ${TEMPLATES.personal.length} wallets`))];
}

function objective(d) {
  return [...head('What are you planning for?', 'Each objective has its own budget and wallets.'),
    form({}, async (f) => {
      const kind = f.kind.value;
      if (kind !== d.kind) state.setup = { steps: d.steps, step: d.step, ...draftOf(kind) };
      await move(1);
    },
    h('div', { class: 'options' }, Object.entries(KINDS).map(([kind, k]) => h('label', {},
      h('span', { class: 'grow' }, h('b', {}, k.name), h('span', { class: 'soft' }, k.hint)), h('input', { type: 'radio', name: 'kind', value: kind, checked: kind === d.kind })))),
    h('p', { class: 'soft' }, 'Start with one. You can add the others later.'), next('Continue'))];
}

function amount(d) {
  const { input, hint } = amountInput(d.total, { class: 'large', placeholder: '20tr', required: true, 'aria-label': 'Monthly amount' });
  const quick = ['10tr', '15tr', '20tr', '30tr'].map((t) => h('button', { type: 'button', onclick: () => { input.value = money(parseAmount(t)); input.dispatchEvent(new Event('input')); } }, t));
  const mark = () => { for (const b of quick) b.setAttribute('aria-pressed', String(parseAmount(b.textContent) === parseAmount(input.value))); };
  input.addEventListener('input', mark);
  mark();
  return [...head(d.kind === 'business' ? 'How much can the business spend each month?' : 'How much do you have each month?', d.kind === 'business' ? 'Use a typical month.' : 'Your take-home pay is a good start.'),
    form({ class: 'spaced' }, async () => {
      const total = needAmount(input.value);
      if (total !== d.total) { d.total = total; share(d); }
      await move(1);
    },
    h('label', {}, h('b', {}, 'Monthly amount'), input), hint, h('div', { class: 'quarters' }, quick),
    h('p', { class: 'soft' }, 'You can type 20tr or 20.000.000, and change it any month.'), next('Continue'))];
}

function wallets(d) {
  const button = next('');
  const count = () => { const n = on(d).length; button.firstChild.textContent = n === 1 ? 'Use 1 wallet' : `Use ${n} wallets`; };
  const row = (w) => {
    const detail = h('small', {});
    const list = () => { detail.textContent = w.labels.filter((l) => l.on).map((l) => l.name).join(', ') || 'No labels yet'; };
    const chip = (l) => h('label', { class: 'chip' }, h('input', { type: 'checkbox', checked: l.on, onchange: (e) => { l.on = e.target.checked; list(); } }), l.name);
    const own = h('input', { 'aria-label': `New label in ${w.name}`, placeholder: 'New label', maxLength: 40 });
    const chips = h('div', { class: 'chips wrap' }, w.labels.map(chip));
    const addOwn = () => {
      const name = own.value.trim();
      if (!name) return;
      if (w.labels.some((l) => l.name.toLowerCase() === name.toLowerCase())) { toast('That label is already here.'); return; }
      const l = { id: id(), name, on: true, old: false, fixed: false, limit: null, target: null, start: 0 };
      w.labels.push(l);
      chips.append(chip(l));
      own.value = '';
      list();
    };
    own.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addOwn(); } });
    const inside = h('div', { class: 'inside', hidden: true }, chips, h('div', { class: 'row' }, own, h('button', { type: 'button', onclick: addOwn }, 'Add')));
    list();
    return h('li', {}, h('div', { class: 'row' },
      h('input', { type: 'checkbox', checked: w.on, 'aria-label': w.name, onchange: (e) => { w.on = e.target.checked; count(); } }), tile(pictureOf(w.name)),
      h('button', { type: 'button', class: 'open grow', 'aria-expanded': 'false', onclick: (e) => { inside.hidden = !inside.hidden; e.currentTarget.setAttribute('aria-expanded', String(!inside.hidden)); } }, h('span', { class: 'grow' }, h('b', {}, w.name), detail))), inside);
  };
  const list = h('ul', { class: 'list pick' }, d.wallets.map(row));
  const name = h('input', { 'aria-label': 'New wallet', placeholder: 'Your own wallet', maxLength: 40 });
  const addWallet = () => {
    if (!name.value.trim()) return;
    const w = { id: id(), name: name.value.trim(), kind: 'spend', share: null, amount: d.total ? 0 : null, on: true, old: false, labels: [] };
    d.wallets.push(w);
    list.append(row(w));
    name.value = '';
    count();
  };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addWallet(); } });
  count();
  return [...head(`Your ${d.wallets.length} wallets`, 'Keep the ones you need. Open one to choose its labels.'),
    form({}, async () => { if (!on(d).length) throw new Error('Keep at least one wallet.'); await move(1); },
      list, h('div', { class: 'row' }, name, h('button', { type: 'button', onclick: addWallet }, 'Add')),
      d.wallets.some((w) => w.old) && h('p', { class: 'soft' }, 'Wallets and labels you untick keep their spending.'), button)];
}

function split(d) {
  const list = on(d);
  const step = [10000, 50000, 100000, 500000, 1000000, 5000000].findLast((n) => n <= Math.max(10000, d.total / 40));
  const left = h('b', { class: 'number' });
  const word = h('span', {});
  const sums = () => {
    const rest = d.total - add(list);
    word.textContent = rest < 0 ? 'Too much by' : 'Left to assign';
    left.textContent = formatMoney(Math.abs(rest));
    left.className = `number figure ${rest < 0 ? 'over' : ''}`;
  };
  const rows = list.map((w) => {
    const bar = h('i');
    const part = h('span', {});
    const input = h('input', { 'aria-label': `${w.name}, each month`, inputMode: 'numeric', autocomplete: 'off' });
    const show = (typed) => {
      const percent = Math.round((w.amount / d.total) * 100);
      bar.style.width = `${Math.min(75, percent * 0.75)}%`;
      part.textContent = `${percent}%`;
      if (!typed) input.value = money(w.amount);
      w.share = (w.amount / d.total) * 100;
      sums();
    };
    input.addEventListener('input', () => { w.amount = parseAmount(input.value) ?? 0; show(true); });
    input.addEventListener('blur', () => show());
    const by = (n) => () => { w.amount = Math.max(0, (w.amount ?? 0) + n); show(); };
    show();
    return h('li', {}, h('div', { class: 'row' }, h('b', { class: 'grow' }, w.name),
      h('button', { type: 'button', class: 'step', 'aria-label': `Less for ${w.name}`, onclick: by(-step) }, '−'), input,
      h('button', { type: 'button', class: 'step', 'aria-label': `More for ${w.name}`, onclick: by(step) }, '+')), h('div', { class: 'part' }, bar, part));
  });
  const known = list.some((w) => w.share);
  return [...head(`Split your ${formatMoney(d.total)}`, known ? 'A suggested start. Change any amount.' : 'Give each wallet a part of the month.'),
    form({}, async () => {
      const rest = d.total - add(list);
      if (rest < 0) throw new Error(`Take ${formatMoney(-rest)} off your wallets first.`);
      await move(1);
    },
    h('ul', { class: 'list split' }, rows), h('p', { class: 'between total', 'aria-live': 'polite' }, word, left), next('Continue'))];
}

function target(d) {
  const labels = on(d, 'save').flatMap((w) => w.labels.filter((l) => l.on).map((l) => ({ ...l, wallet: w })));
  const chosen = labels.find((l) => l.id === d.target?.label);
  const again = () => { closeSheet(); app.render(); };
  const plan = chosen && targetPlan({ target: d.target.amount, saved: d.target.start, rate: chosen.limit ?? chosen.wallet.amount ?? 0, today: today() });
  const rate = chosen && (chosen.limit ?? chosen.wallet.amount ?? 0);

  const changeTarget = () => {
    const amountBox = amountInput(d.target?.amount, { name: 'target', placeholder: '30tr' });
    const startBox = amountInput(d.target?.start, { name: 'start', placeholder: '0' });
    const select = h('select', { name: 'label' }, labels.map((l) => h('option', { value: l.id }, l.name)));
    if (chosen) select.value = chosen.id;
    sheet('Savings target', form({}, async (f) => {
      d.auto = false;
      const old = d.wallets.flatMap((w) => w.labels).find((l) => l.id === d.target?.label);
      if (old) old.target = null;
      d.target = f.target.value.trim() ? { label: select.value, amount: needAmount(f.target.value, 'a target'), start: optionalAmount(f.start.value) ?? 0 } : null;
      again();
    },
    field('Save for', select), field('Target', amountBox.input, amountBox.hint), field('Already saved', startBox.input, startBox.hint),
    h('p', { class: 'hint' }, 'Leave the target empty for none.'),
    h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'main' }, 'Save'))));
  };
  const changeGoal = () => {
    const box = amountInput(d.goal === undefined ? suggestedGoal(d) : d.goal, { name: 'goal', placeholder: '2tr' });
    sheet('Weekly spending goal', form({}, async (f) => { d.goal = optionalAmount(f.goal.value); again(); },
      field('Goal for each week', box.input, box.hint),
      h('p', { class: 'hint' }, 'Leave it empty for no goal.'),
      h('div', { class: 'actions' },
        suggestedGoal(d) && h('button', { type: 'button', onclick: () => { d.goal = undefined; again(); } }, 'Use the suggestion'),
        h('button', { type: 'submit', class: 'main' }, 'Save'))));
  };

  const goal = big('');
  const rest = h('b', { class: 'number' });
  const fixed = fixedLabels(d);
  const aside = on(d, 'save').filter((w) => w.amount);
  const sums = () => {
    const value = d.goal === undefined ? suggestedGoal(d) : d.goal;
    goal.textContent = value === null ? 'Not set' : formatMoney(value);
    if (d.total) rest.textContent = formatMoney(d.total - add(aside) - fixed.reduce((s, l) => s + (l.limit ?? 0), 0));
  };
  sums();
  const line = (name, value) => h('div', { class: 'between sum' }, h('span', {}, name), value);
  return [...head('Set your targets', 'One to save for, and one for each week.'),
    labels.length > 0 && h('section', { class: 'goal' },
      h('div', { class: 'between' }, h('h2', {}, chosen ? `Save: ${chosen.name}` : 'Save for something'), h('button', { type: 'button', class: 'link', onclick: changeTarget }, chosen ? 'Change' : 'Set')),
      chosen ? [big(formatMoney(d.target.amount)),
        plan.blocks && plan.blocks <= 24 && blocks(plan.blocks, Math.floor((d.target.start / d.target.amount) * plan.blocks)),
        plan.by && h('p', { class: 'soft' }, `At ${formatMoney(rate)} a month from ${formatDay(addMonths(today(), 1), { month: 'long' })}, you get there in ${formatDay(plan.by, { month: 'long', year: 'numeric' })}.`)]
        : h('p', { class: 'soft' }, 'Such as an emergency fund of 3 months of costs.')),
    h('section', { class: 'goal' },
      h('div', { class: 'between' }, h('h2', {}, 'Weekly spending goal'), h('button', { type: 'button', class: 'link', onclick: changeGoal }, 'Change')), goal,
      d.total && [
        line('Monthly amount', h('span', { class: 'number' }, formatMoney(d.total))),
        aside.length > 0 && line(aside.map((w) => w.name).join(' and '), h('span', { class: 'number' }, `−${formatMoney(add(aside))}`)),
        fixed.map((l) => {
          const input = h('input', { 'aria-label': `${l.name} each month`, placeholder: 'Each month', autocomplete: 'off', value: l.limit ? money(l.limit) : '' });
          input.addEventListener('input', () => { l.limit = parseAmount(input.value); sums(); });
          input.addEventListener('blur', () => { if (l.limit) input.value = money(l.limit); });
          return h('label', { class: 'between sum' }, h('span', {}, l.name), input);
        }),
        h('div', { class: 'between sum last' }, h('b', {}, 'Left for the month'), rest)],
      fixed.length > 0 && d.total && h('p', { class: 'soft' }, 'Fixed costs stay out of the weekly goal, so rent week doesn’t look like a failure.')),
    form({}, () => move(1), next(d.steps === 'full' ? 'Continue' : 'Save wallets'))];
}

function first(d) {
  const s = scope(d.id);
  const input = h('input', { class: 'large', placeholder: d.kind === 'business' ? '200k ads' : '45k lunch', autocomplete: 'off', enterKeyHint: 'done', 'aria-label': 'Your first spending' });
  const path = h('ul', { class: 'list path', 'aria-live': 'polite' });
  const show = () => {
    const quick = parseQuick(input.value);
    const label = quick && s.labels.find((l) => l.id === suggest(quick.note, s));
    const wallet = label && s.wallets.find((w) => w.id === label.wallet_id);
    path.replaceChildren(...[['Amount', quick ? formatMoney(quick.amount) : '–'], ['Label', label?.name ?? (quick?.note ? 'Choose it later' : '–')], ['Wallet', wallet?.name ?? '–'], ['Objective', s.name]]
      .map(([a, b]) => h('li', {}, h('span', { class: 'soft' }, a), h('b', {}, b))));
  };
  input.addEventListener('input', show);
  show();
  return [...head('Log your first spending', 'Type an amount and what it was for.'),
    form({ class: 'spaced' }, async () => {
      const quick = parseQuick(input.value);
      if (!quick) throw new Error('Add an amount, such as “45k lunch”, or tap Skip.');
      if (quick.amount < 1000) throw new Error(`Did you mean ${quick.amount}k? Please type the amount in full.`);
      await db.insert('spendings', [{ amount: quick.amount, note: quick.note.slice(0, 500), label_id: suggest(quick.note, s), given: givenFor(quick.note, s, suggest(quick.note, s)), objective_id: d.id, spent_on: today(), source: 'quick' }]);
      await loadLists();
      await refresh();
      await finish(`Saved ${formatMoney(quick.amount)}. Your wallets are ready.`);
    },
    h('label', {}, h('b', {}, 'What did you buy today?'), input), path,
    h('p', { class: 'soft' }, 'You can also log by sending a Telegram message.'),
    h('button', { type: 'button', class: 'link', onclick: (e) => busy(e.currentTarget, app.alerts) }, 'Connect Telegram'),
    next('Save and finish'))];
}
