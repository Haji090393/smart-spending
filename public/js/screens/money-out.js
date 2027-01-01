// Money out: quick add, and everything that went out this month.
import { app, choose, labelName, scope, scopeWith, state, suggest } from '../data/state.js';
import { formatDay, monthStart, today } from '../shared/dates.js';
import { formatMoney, parseQuick } from '../shared/money.js';
import { givenFor, placeFor, takeObjective } from '../shared/placing.js';
import { budgetAt, budgetLines, monthOf, scopeOf, scopes } from '../shared/plan.js';
import { limitState, sum, supplyStatus } from '../shared/report.js';
import { savedFirst } from '../shared/suggest.js';
import { KINDS } from '../shared/templates.js';
import { accountSheet } from '../sheets/account.js';
import { alertsSheet } from '../sheets/alerts.js';
import { favouritesSheet } from '../sheets/favourites.js';
import { movementSheet } from '../sheets/movement.js';
import { reviewImages } from '../sheets/scan.js';
import { confirmLabel, quickRow, saveSpending, spendingSheet } from '../sheets/spending.js';
import { pictureOf } from '../ui/icons.js';
import { labelTile } from '../ui/inputs.js';
import { big, busy, form, h, icon, meter, picture, ruled, section, tile } from '../ui/ui.js';
import { byDay, checkList, matchLine, monthBar, monthList, time } from './money-list.js';
import { budgetCard } from './month-plan.js';

async function quickAdd(text) {
  const quick = parseQuick(text);
  if (!quick) throw new Error('Add an amount, such as “45k lunch”.');
  if (quick.amount < 1000) throw new Error(`Did you mean ${quick.amount}k? Please type the amount in full.`);
  if (quick.amount > 1e11) throw new Error('That amount is too large. Please check it.');
  // "200k ads for business" goes to Business, whichever filter is on. With no
  // name and no filter, the words decide, as in Telegram.
  const open = takeObjective(text, state.objectives)
    ? null
    : state.objectives.find((o) => o.id === state.filter);
  const place = open
    ? { scope: scope(open.id), label_id: suggest(quick.note, scope(open.id)) }
    : placeFor(quick.note, state, state.choices);
  await saveSpending(
    [
      {
        ...quickRow(quick.amount, quick.note, place.label_id, place.scope.objective.id),
        given: givenFor(quick.note, place.scope, place.label_id),
      },
    ],
    { undo: true },
  );
}

export function moneyOutView() {
  const due = state.supplies.filter((x) => supplyStatus(x, today()).days <= 0);
  const files = h('input', {
    type: 'file',
    accept: 'image/*',
    multiple: true,
    hidden: true,
    onchange: (e) => {
      const picked = [...e.target.files];
      e.target.value = '';
      if (picked.length) reviewImages(picked);
    },
  });
  // Shown once the box is tapped, to keep the page quiet.
  const more = h(
    'div',
    { class: 'chips wrap', hidden: true },
    state.favourites.map((f) =>
      h(
        'button',
        {
          type: 'button',
          onclick: (e) =>
            busy(e.currentTarget, () =>
              saveSpending([quickRow(f.amount, f.name, f.label_id)], { undo: true }),
            ),
        },
        `${f.name} ${formatMoney(f.amount)}`,
      ),
    ),
    h('button', { type: 'button', onclick: () => spendingSheet() }, 'Enter details'),
    h(
      'button',
      { type: 'button', onclick: favouritesSheet },
      state.favourites.length ? 'Edit favourites' : 'Add a favourite',
    ),
  );
  return [
    h(
      'div',
      { class: 'between top' },
      h('h1', { class: 'grow' }, 'Money out'),
      h(
        'button',
        {
          type: 'button',
          class: 'icon',
          'aria-label': 'Alerts',
          onclick: (e) => busy(e.currentTarget, alertsSheet),
        },
        icon('bell'),
      ),
      h(
        'button',
        { type: 'button', class: 'icon', 'aria-label': 'Account', onclick: accountSheet },
        icon('person'),
      ),
    ),
    budgetCard(),
    form(
      { class: 'quick' },
      (f) => quickAdd(f.quick.value),
      h('input', {
        name: 'quick',
        'aria-label': 'Add spending',
        placeholder: '45k lunch',
        autocomplete: 'off',
        enterKeyHint: 'done',
        onfocus: () => {
          more.hidden = false;
        },
      }),
      h(
        'button',
        { type: 'button', class: 'icon', 'aria-label': 'Scan image', onclick: () => files.click() },
        picture('camera', 24),
      ),
      h('button', { type: 'submit', class: 'main', 'aria-label': 'Add' }, icon('arrow')),
      files,
    ),
    more,
    due.length > 0 &&
      h(
        'div',
        { class: 'notice between' },
        h('span', {}, `Time to restock: ${due.map((x) => x.name).join(', ')}`),
        h('button', { type: 'button', class: 'link', onclick: () => app.go('supplies') }, 'See'),
      ),
    outList(),
  ];
}

// The colour of the picture is the objective, and the picture is the type.
function outRow(r) {
  const s = r.spending;
  const own = s && scopeWith(s);
  const type = s && [own.isGiven(s) && own.giving.name, labelName(s.label_id)].filter(Boolean).join(', ');
  const inside = [
    s ? labelTile(s.label_id, own.objective.kind) : tile('tag'),
    h(
      'span',
      { class: 'grow' },
      h('b', {}, r.name || (s && labelName(s.label_id)) || 'No note'),
      s
        ? h('small', {}, h('em', { class: own.objective.kind }, own.name), ` ${type}`)
        : h('small', {}, [r.apps[0], time(r.at)].filter(Boolean).join(', ')),
      (r.status || r.todo) && h('small', {}, r.status || r.todo),
    ),
    h(
      'span',
      { class: 'right' },
      h('b', { class: `number figure ${r.check ? 'over' : ''}` }, formatMoney(r.full ?? r.amount)),
      s && r.apps.length > 0 && matchLine(r),
    ),
  ];
  const open = s ? () => spendingSheet(s) : r.movement ? () => movementSheet(r) : null;
  return h(
    'li',
    {},
    open
      ? h('button', { type: 'button', class: 'ruled led', onclick: open }, inside)
      : h('div', { class: 'ruled led' }, inside),
    state.filter === 'check' &&
      s?.label_id &&
      s.guessed &&
      !r.check &&
      h(
        'button',
        { type: 'button', class: 'confirm', onclick: (e) => busy(e.currentTarget, () => confirmLabel(s)) },
        `Yes, ${labelName(s.label_id)}`,
      ),
  );
}

// What is left of the month in all objectives that have a monthly amount. The
// bar has a part for each objective, and the rest is what is left.
function leftHero(name) {
  const parts = scopes(state).map((s) => ({ s, m: monthOf(s, state.rows) }));
  const planned = parts.filter((p) => p.m.planned !== null);
  if (!planned.length) return null;
  const total = planned.reduce((all, p) => all + p.m.planned, 0);
  const spent = planned.reduce((all, p) => all + p.m.spent, 0);
  const left = total - spent;
  const text = `Spent ${formatMoney(spent)} of ${formatMoney(total)}`;
  const part = (look, amount) => {
    const bar = h('i', { class: look });
    bar.style.flexGrow = amount;
    return bar;
  };
  const others = parts.filter((p) => p.m.planned === null && p.m.spent > 0);
  return [
    h('p', { class: 'lead' }, left < 0 ? `Over budget in ${name}` : `Left to spend in ${name}`),
    big(formatMoney(Math.abs(left))),
    h(
      'div',
      { class: 'shared', role: 'img', 'aria-label': text },
      planned.filter((p) => p.m.spent > 0).map((p) => part(p.s.objective.kind, p.m.spent)),
      left > 0 && part('rest', left),
    ),
    h('p', { class: 'soft' }, text),
    others.map((p) =>
      h('p', { class: 'soft' }, `${p.s.name} has no monthly amount. Spent ${formatMoney(p.m.spent)}`),
    ),
  ];
}

// The month's spending against its budget, what is most used up first. A tap
// shows only the spending of one line.
const SHORT = 5;

function budgetList(s, lines) {
  if (!lines.some((l) => l.limit !== null)) return null;
  // What is saved first stays on top until it is done.
  const first = (l) => l.saving && l.label && l.used < l.limit && savedFirst(s.objective.kind, l.label);
  const rank = (l) =>
    first(l) ? 1e9 : l.saving ? -2 : l.limit === null ? -1 : l.limit ? l.used / l.limit : 0;
  const sorted = [...lines].sort((a, b) => rank(b) - rank(a) || b.used - a.used);
  const shown = state.allLines ? sorted : sorted.filter((l, i) => i < SHORT || l.key === state.line);
  return [
    section('Budget', 'Left'),
    h(
      'ul',
      { class: 'list' },
      shown.map((l) => {
        const over = !l.saving && limitState(l.used, l.limit) === 'over';
        const plain = (n) => formatMoney(n).slice(0, -1);
        return ruled({
          lead: tile(
            l.label || l.wallet ? pictureOf(l.label?.name, l.wallet?.name) : 'tag',
            s.objective.kind,
          ),
          name: l.name,
          state: `${s.objective.kind} ${over ? 'over' : ''}`,
          right:
            l.limit === null
              ? formatMoney(l.used)
              : over
                ? `Over by ${formatMoney(l.used - l.limit)}`
                : l.used >= l.limit && (l.saving || l.paid)
                  ? 'Done'
                  : `${formatMoney(l.limit - l.used)}${l.saving ? ' to go' : ''}`,
          sub:
            l.limit === null
              ? 'Spent, no budget'
              : `${plain(l.used)} of ${plain(l.limit)}${l.saving ? ' set aside' : ''}`,
          bar: l.limit !== null && [l.used, l.limit],
          onclick: () => {
            state.line = state.line === l.key ? null : l.key;
            app.render();
            document.querySelector('.picked')?.scrollIntoView({ block: 'center' });
          },
        });
      }),
    ),
    sorted.length > SHORT &&
      h(
        'button',
        {
          type: 'button',
          class: 'link',
          onclick: () => {
            state.allLines = !state.allLines;
            app.render();
          },
        },
        state.allLines ? 'Show fewer' : `Show all ${sorted.length}`,
      ),
  ];
}

// With several objectives, each one against its own budget. A tap opens it.
function objectiveList(data) {
  const parts = scopes(data).map((s) => ({ s, m: monthOf(s, state.rows) }));
  return (
    parts.some((p) => p.m.planned !== null) && [
      section('Budget', 'Left'),
      h(
        'ul',
        { class: 'list' },
        parts.map(({ s, m }) => {
          const { kind, id } = s.objective;
          const over = m.planned !== null && m.left < 0;
          return ruled({
            lead: tile(
              pictureOf({ personal: 'self-care', family: 'home', business: 'operations' }[kind]),
              kind,
            ),
            name: s.name,
            state: `${kind} ${over ? 'over' : ''}`,
            right:
              m.planned === null
                ? formatMoney(m.spent)
                : over
                  ? `Over by ${formatMoney(-m.left)}`
                  : formatMoney(m.left),
            sub:
              m.planned === null
                ? 'Spent, no budget'
                : `${formatMoney(m.spent).slice(0, -1)} of ${formatMoney(m.planned).slice(0, -1)}`,
            bar: m.planned !== null && [m.spent, m.planned],
            onclick: () => pickFilter(id),
          });
        }),
      ),
    ]
  );
}

function pickFilter(id) {
  if (state.objectives.some((o) => o.id === id)) choose(id);
  Object.assign(state, { filter: id, line: null, allLines: false });
  app.render();
}

// Filters on one line that moves sideways, with the chosen one in view.
function oneLine(...filters) {
  const line = h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter' }, ...filters);
  requestAnimationFrame(() => {
    const chosen = line.querySelector('[aria-pressed=true]');
    if (chosen) line.scrollLeft = chosen.offsetLeft - (line.clientWidth - chosen.offsetWidth) / 2;
  });
  return line;
}

// How much of the month's spending each objective had.
function shares(rows) {
  const parts = state.objectives
    .map((o) => ({
      kind: o.kind,
      amount: sum(rows.filter((r) => r.spending && scopeWith(r.spending).objective.id === o.id)),
    }))
    .filter((p) => p.amount > 0);
  return (
    parts.length > 1 &&
    h(
      'div',
      {
        class: 'shared',
        role: 'img',
        'aria-label': parts.map((p) => `${KINDS[p.kind].name} ${formatMoney(p.amount)}`).join(', '),
      },
      parts.map((p) => {
        const bar = h('i', { class: p.kind });
        bar.style.flexGrow = p.amount;
        return bar;
      }),
    )
  );
}

// Everything that went out, from all objectives in one list.
function outList() {
  const rows = monthList().filter((r) => r.type !== 'in');
  const { filter } = state;
  const isNow = state.month === monthStart(today());
  const name = formatDay(state.month, { month: 'long' });
  // Another month is shown with the budget it had.
  const then = budgetAt(state, state.budgets, state.month);
  const s = state.objectives.some((o) => o.id === filter) && scopeOf(then, filter);
  const objective = s && s.objective;
  const uncounted = (r) => !r.counted && !r.check && !r.aside;
  const open = checkList();
  // One objective, chosen or the only one, is shown label by label.
  const one = s || (!filter && state.objectives.length === 1 && scopeOf(then));
  const lines = one ? budgetLines(one, state.rows) : [];
  const line = lines.find((l) => l.key === state.line);
  const listed =
    filter === 'check'
      ? open
      : rows.filter((r) =>
          objective
            ? r.spending && s.all([r.spending]).length
            : filter === 'not'
              ? uncounted(r)
              : !uncounted(r),
        );
  const shown = line ? listed.filter((r) => r.spending && line.has(r.spending)) : listed;
  const counted = rows.filter((r) => r.counted);
  const pick = (id, text, kind) =>
    h(
      'button',
      {
        type: 'button',
        'aria-pressed': String((filter ?? null) === id),
        onclick: () => pickFilter(id),
      },
      kind && h('i', { class: `dot ${kind}` }),
      text,
    );

  let hero;
  if (objective) {
    const m = monthOf(s, state.rows);
    const goal = objective.weekly_goal;
    const week = sum(s.spent(state.thisWeek).filter((r) => !s.fixed.has(r.label_id)));
    const planned = isNow && m.left !== null;
    hero = [
      h(
        'p',
        { class: 'lead' },
        planned ? (m.left < 0 ? `Over budget in ${name}` : `Left in ${name}`) : `Spent in ${name}`,
      ),
      big(formatMoney(planned ? Math.abs(m.left) : m.spent)),
      m.planned !== null && [
        meter(
          m.spent,
          m.planned,
          `${objective.kind} ${m.left < 0 ? 'over' : ''}`,
          `Spent ${formatMoney(m.spent)} of ${formatMoney(m.planned)}`,
        ),
        h('p', { class: 'soft' }, `Spent ${formatMoney(m.spent)} of ${formatMoney(m.planned)}`),
      ],
      isNow &&
        goal !== null &&
        h(
          'p',
          {},
          week > goal ? 'Over this week: ' : 'Left this week: ',
          h('b', { class: 'number' }, formatMoney(Math.abs(goal - week))),
        ),
      !isNow && m.saved > 0 && h('p', { class: 'soft' }, `Set aside ${formatMoney(m.saved)}`),
      isNow &&
        m.planned === null &&
        h(
          'button',
          { type: 'button', class: 'link', onclick: () => app.go('budget') },
          'Set a monthly budget',
        ),
    ];
  } else {
    const matched = counted.filter((r) => r.apps.length).length;
    hero = (isNow && leftHero(name)) || [
      h('p', { class: 'lead' }, `Spent in ${name}`),
      big(formatMoney(sum(counted))),
      shares(counted),
      matched > 0 && h('p', { class: 'soft' }, `${matched} of ${counted.length} with a bank record`),
    ];
  }

  const EMPTY = { check: 'Nothing to check. Everything matches.', not: 'Nothing here this month.' };
  return [
    monthBar(),
    h('section', { class: 'hero' }, hero),
    oneLine(
      pick(null, 'All'),
      open.length > 0 && pick('check', `To check (${open.length})`),
      state.objectives.length > 1 && state.objectives.map((o) => pick(o.id, KINDS[o.kind].name, o.kind)),
      rows.some(uncounted) && pick('not', 'Not counted'),
    ),
    one ? budgetList(one, lines) : !filter && objectiveList(then),
    line &&
      h(
        'div',
        { class: 'between picked' },
        h('h2', {}, line.name),
        h(
          'button',
          {
            type: 'button',
            class: 'link',
            onclick: () => {
              state.line = null;
              app.render();
            },
          },
          'Show all spending',
        ),
      ),
    filter === 'check' &&
      open.length > 0 &&
      h(
        'p',
        { class: 'hint' },
        'From the last 30 days. Tap Yes if the label is right, or open one to correct it.',
      ),
    filter === 'not' &&
      h('p', { class: 'hint' }, 'Your own transfers, and payments you removed or said No to.'),
    shown.length === 0 &&
      h(
        'p',
        { class: 'empty' },
        (line ? 'Nothing spent here this month.' : EMPTY[filter]) ??
          (isNow
            ? 'No spending yet this month. Try typing “45k lunch” above.'
            : 'No spending in this month.'),
      ),
    byDay(
      shown,
      (list) => (filter === 'not' ? null : formatMoney(sum(list.filter((r) => r.counted)))),
      (r) => outRow(r),
    ),
  ];
}
