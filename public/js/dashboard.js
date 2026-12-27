// The monthly report: what is safe to spend, where the month is heading, the
// wallets, what changed, one habit to cut, and the days logged.
import * as db from './db.js';
import { walletReport } from './budget.js';
import { addDays, addMonths, daysInMonth, formatDay, monthStart, today } from './dates.js';
import { changes, cutProgress, forecast, ideas, logged, loggedWeek, safeToSpend, whyText } from './insight.js';
import { formatMoney } from './money.js';
import { monthOf } from './plan.js';
import { sum } from './report.js';
import { app, labelName, refresh, scope, state } from './state.js';
import { big, busy, h, icon, ruled, section, toast } from './ui.js';

const names = (list) => (list.length > 2 ? `${list.length} fixed costs` : list.join(' and '));
const line = (text) => h('p', { class: 'soft' }, text);
const link = (text, onclick) => h('button', { type: 'button', class: 'link', onclick }, text);

export function monthView() {
  const s = scope();
  const month = state.reviewMonth;
  const now = month === monthStart(today());
  const rows = state.review;
  const inMonth = rows.filter((r) => r.spent_on >= month && r.spent_on < addMonths(month, 1));
  const name = formatDay(month, { month: 'long' });
  const move = (n) => busy(null, async () => { state.reviewMonth = addMonths(month, n); await refresh(); });
  return [
    h('div', { class: 'section month' },
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Previous month', onclick: () => move(-1) }, icon('back')),
      h('h2', {}, formatDay(month, { month: 'long', year: 'numeric' })),
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Next month', disabled: now, onclick: () => move(1) }, icon('arrow'))),
    now ? [safeBlock(s, rows, name), forecastBlock(s, rows, name)] : pastBlock(s, inMonth, name),
    walletReport(s, inMonth, month),
    changesBlock(s, rows, month, now),
    now && cutBlock(s, rows),
    habitBlock(inMonth, month, now),
  ];
}

function safeBlock(s, rows, name) {
  const safe = safeToSpend(s, rows, today());
  if (!safe) {
    return [h('p', { class: 'lead' }, `Spent in ${name}`), big(formatMoney(monthOf(s, state.thisMonth).spent)),
      line('Set a monthly amount to see what is safe to spend each day.'), link('Set a monthly budget', () => app.go('budget'))];
  }
  const held = safe.held > 0 && line(`${formatMoney(safe.held)} is held back for ${names(safe.heldFor)}.`);
  const missing = safe.unknown.length > 0 && h('div', { class: 'notice' }, h('p', {}, `${names(safe.unknown)} ${safe.unknown.length === 1 ? 'has' : 'have'} no amount yet, so nothing is held back for ${safe.unknown.length === 1 ? 'it' : 'them'}.`), link('Add amounts in Budget', () => app.go('budget')));
  if (safe.left < 0) return [h('p', { class: 'lead' }, `Over the plan for ${name}`), big(formatMoney(-safe.left)), held, missing];
  const over = safe.today < 0;
  return [
    h('p', { class: 'lead' }, over ? 'Over what was safe today' : 'Safe to spend today'), big(formatMoney(Math.abs(safe.today))),
    line(`About ${formatMoney(safe.perDay)} a day for ${safe.days === 1 ? 'the last day' : `${safe.days} days`}${safe.spentToday ? `, with ${formatMoney(safe.spentToday)} spent today` : ''}.`),
    held, missing,
  ];
}

function forecastBlock(s, rows, name) {
  const f = forecast(s, rows, today());
  const title = section('Month end');
  if (!f) return [title, line('The forecast starts on day 7, when there is enough to go on.')];
  if (f.planned === null) return [title, h('p', {}, `At this pace you spend about ${formatMoney(f.total)} in ${name}.`)];
  const over = f.left < 0;
  return [title, h('ul', { class: 'list' }, ruled({
    name: 'Forecast', right: `About ${formatMoney(f.total)}`, state: over ? 'over' : '', bar: [f.total, f.planned],
    sub: `${formatMoney(Math.abs(f.left))} ${over ? 'over' : 'under'} the plan of ${formatMoney(f.planned)}`,
  }))];
}

function pastBlock(s, rows, name) {
  const m = monthOf(s, rows);
  return [
    h('p', { class: 'lead' }, `Spent in ${name}`), big(formatMoney(m.spent)),
    m.left !== null && h('p', {}, m.left < 0 ? h('b', { class: 'figure over' }, `${formatMoney(-m.left)} over`) : `${formatMoney(m.left)} under`, ' your monthly plan'),
    m.saved > 0 && line(`You also set aside ${formatMoney(m.saved)}.`),
  ];
}

function changesBlock(s, rows, month, now) {
  const c = changes(s, rows, month, today());
  if (!c) return [section('What changed'), line('This compares with your usual month, once there is a full month before this one.')];
  return [
    section('What changed', now ? 'Same days, usual month' : 'Usual month'),
    c.list.length === 0 && line('Nothing much. This looks like your usual month.'),
    c.list.length > 0 && h('ul', { class: 'list' }, c.list.map((x) => ruled({ name: labelName(x.id), right: `${x.change > 0 ? '+' : '−'}${formatMoney(Math.abs(x.change))}`, sub: whyText(x) }))),
  ];
}

function cutBlock(s, rows) {
  const cut = state.cuts.find((c) => c.objective_id === s.objective.id && !c.ended_on);
  const end = (text) => (e) => busy(e.currentTarget, async () => {
    await db.update('cuts', cut.id, { ended_on: today() });
    state.cuts = state.cuts.filter((c) => c !== cut);
    app.render();
    toast(text);
  });
  if (cut) {
    const p = cutProgress(cut, s, rows, today());
    const kept = p.times <= p.allowed;
    const result = p.saved > 0 ? `You spent about ${formatMoney(p.saved)} less on it than before.` : 'You haven’t spent less on it than before.';
    return [section('Your plan to cut'), h('section', { class: 'prompt' },
      h('h2', {}, cut.name),
      p.done
        ? [h('p', {}, `${kept ? 'You kept to it' : 'You went over it'}: ${p.times} times in 4 weeks, and the plan was ${p.allowed}. ${result}`), h('button', { type: 'button', onclick: end('Finished.') }, 'Finish')]
        : [h('p', {}, h('b', {}, `${p.week} of ${cut.weekly_times}`), ` used this week. Day ${p.days} of 28.`), p.days > 7 && h('p', {}, result), link('Stop this plan', end('Stopped.'))])];
  }
  const list = ideas(s, rows, today());
  if (!list.length) return null;
  const idea = list[state.idea % list.length];
  const { saves, ...values } = idea;
  return [section('One thing to try'), h('section', { class: 'prompt' },
    h('h2', {}, `${idea.name}: ${idea.weekly_times} a week`),
    h('p', {}, `You pay for it about ${Math.round(idea.weekly_before)} times a week, ${formatMoney(idea.average)} each time. This would save about ${formatMoney(saves)} a month.`),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'main grow', onclick: (e) => busy(e.currentTarget, async () => {
        state.cuts.push(...await db.insert('cuts', [{ ...values, objective_id: s.objective.id, started_on: today() }]));
        app.render();
        toast('Started. See how it goes here.');
      }) }, 'Try 4 weeks'),
      list.length > 1 && h('button', { type: 'button', onclick: () => { state.idea += 1; app.render(); } }, 'Another idea')))];
}

// Logging is one habit for the person, so this counts every objective.
function habitBlock(rows, month, now) {
  const all = logged(rows, state.quiet, month, addDays(month, daysInMonth(month) - 1), today());
  const week = now && loggedWeek(state.thisWeek, state.quiet, today());
  const empty = now && !week.days.find((d) => d.day === today()).done;
  return [
    section('Days logged', `${all.done} of ${all.of} this month`.replace(now ? '' : ' this month', '')),
    now && [h('ul', { class: 'days' }, week.days.map((d) => h('li', { 'aria-label': `${formatDay(d.day)}: ${d.done ? 'logged' : d.future ? 'to come' : 'nothing logged'}` },
      h('i', { class: d.done ? 'on' : d.future ? 'next' : null }), formatDay(d.day, { weekday: 'short' })))),
    line(`${week.done} of ${week.of} ${week.of === 1 ? 'day' : 'days'} this week.`)],
    empty && h('button', { type: 'button', onclick: (e) => busy(e.currentTarget, async () => {
      await db.upsert('quiet_days', [{ day: today() }]);
      state.quiet = [...state.quiet, today()];
      app.render();
      toast('Noted, a day without spending.');
    }) }, 'I spent nothing today'),
    !now && sum(rows) === 0 && line('Nothing was logged in this month.'),
  ];
}
