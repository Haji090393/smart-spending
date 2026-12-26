// Objectives, wallets and labels: the suggested set, and the sums over it.
// Shared by the app and the Telegram bot.
import { addMonths } from './dates.js';
import { plain } from './money.js';
import { limitState, sum } from './report.js';

export const KINDS = {
  personal: { name: 'Personal', hint: 'Your own income and spending' },
  family: { name: 'Family', hint: 'Home, food and children' },
  business: { name: 'Business', hint: 'Stock, marketing and costs' },
};

// name, kind, share of the month in percent, labels. After a label's name:
// "!" is a fixed cost, "?" starts unticked, "*" is the first savings target.
const wallets = (...list) => list.map(([name, kind, share, labels]) => ({
  name, kind, share,
  labels: labels.split(', ').map((l) => ({ name: l.replace(/[!?*]$/, ''), fixed: l.endsWith('!'), on: !l.endsWith('?'), goal: l.endsWith('*') })),
}));
export const TEMPLATES = {
  personal: wallets(
    ['Essentials', 'spend', 50, 'Rent!, Bills!, Groceries, Food & drink, Transport, Laundry & home'],
    ['Health', 'spend', 5, 'Medicine, Check-ups, Gym'],
    ['Joy', 'spend', 10, 'Fun, Shopping, Travel'],
    ['Growth', 'spend', 10, 'Courses, Books, Events?'],
    ['Giving', 'spend', 5, 'Gifts, Parents, Charity'],
    ['Safety', 'save', 10, 'Emergency fund*, Insurance'],
    ['Future', 'save', 10, 'Saving, Investment, Retirement?'],
  ),
  family: wallets(
    ['Home', 'spend', 30, 'Rent!, Bills!, Laundry & home, Repairs'],
    ['Food', 'spend', 25, 'Groceries, Eating out'],
    ['Children', 'spend', 15, 'School fees!, Childcare, Toys & clothes'],
    ['Health', 'spend', 5, 'Medicine, Check-ups'],
    ['Joy', 'spend', 5, 'Outings, Travel, Gifts'],
    ['Safety', 'save', 10, 'Emergency fund*, Insurance'],
    ['Future', 'save', 10, 'Saving, Education fund, Investment?'],
  ),
  // Businesses differ too much for a useful split.
  business: wallets(
    ['Operations', 'spend', null, 'Rent!, Bills!, Transport, Repairs'],
    ['Stock', 'spend', null, 'Goods, Packaging, Shipping'],
    ['Marketing', 'spend', null, 'Ads, Content, Events?'],
    ['People', 'spend', null, 'Salaries!, Freelancers'],
    ['Tools', 'spend', null, 'Software, Equipment'],
    ['Tax', 'save', null, 'Tax'],
    ['Reserve', 'save', null, 'Reserve fund*'],
  ),
};

const byPosition = (a, b) => a.position - b.position;

// Everything that belongs to one objective. The first objective is the main
// one, and also takes spending and labels that are in no wallet.
export function scopeOf(data, id) {
  const objectives = [...data.objectives].sort(byPosition);
  const objective = objectives.find((o) => o.id === id) ?? objectives[0] ?? { id: null, kind: 'personal', monthly_amount: null, weekly_goal: null };
  const main = !objectives.length || objective === objectives[0];
  const walletOf = new Map(data.wallets.map((w) => [w.id, w]));
  const labelOf = new Map(data.labels.map((l) => [l.id, l]));
  const wallet = (row) => walletOf.get(labelOf.get(row.label_id)?.wallet_id);
  const known = new Set(objectives.map((o) => o.id));
  const has = (row) => {
    const place = wallet(row)?.objective_id ?? (known.has(row.objective_id) ? row.objective_id : null);
    return place ? place === objective.id : main;
  };
  const saved = (row) => wallet(row)?.kind === 'save';
  const mine = data.wallets.filter((w) => w.objective_id === objective.id).sort(byPosition);
  const loose = main ? data.labels.filter((l) => !l.wallet_id) : [];
  const labels = [...mine.flatMap((w) => data.labels.filter((l) => l.wallet_id === w.id).sort(byPosition)), ...loose];
  return {
    objective, main, wallets: mine, labels, loose, wallet,
    name: KINDS[objective.kind].name,
    labelsIn: (w) => labels.filter((l) => l.wallet_id === w.id),
    spent: (rows) => rows.filter((r) => has(r) && !saved(r)),
    setAside: (rows) => rows.filter((r) => has(r) && saved(r)),
    all: (rows) => rows.filter(has),
    fixed: new Set(labels.filter((l) => l.fixed).map((l) => l.id)),
  };
}

// Every objective seen as one, for a report over all of them. The weekly goal
// is only given when each objective has one, or it would look too easy to meet.
export function combine(scopes) {
  const goals = scopes.map((s) => s.objective.weekly_goal);
  const names = scopes.flatMap((s) => s.labels.map((l) => l.name));
  return {
    spent: (rows) => scopes.flatMap((s) => s.spent(rows)),
    setAside: (rows) => scopes.flatMap((s) => s.setAside(rows)),
    fixed: new Set(scopes.flatMap((s) => [...s.fixed])),
    // Two objectives can both have a label such as Rent.
    labels: scopes.flatMap((s) => s.labels.map((l) => ({ ...l, name: names.filter((n) => n === l.name).length > 1 ? `${l.name} (${s.name})` : l.name }))),
    limits: scopes.flatMap((s) => limitsOf(s).map((l) => ({ ...l, name: `${s.name}: ${l.name}` }))),
    goal: goals.every((g) => g !== null) ? goals.reduce((a, b) => a + b, 0) : null,
  };
}

export const inWallet = (scope, wallet, rows) => rows.filter((r) => scope.wallet(r)?.id === wallet.id);

// What is left of a month: money set aside is taken off before spending.
export function monthOf(scope, rows) {
  const total = scope.objective.monthly_amount;
  const amounts = (kind) => scope.wallets.filter((w) => w.kind === kind).reduce((s, w) => s + (w.monthly_amount ?? 0), 0);
  const planned = total === null ? null : Math.max(0, total - amounts('save'));
  const spent = sum(scope.spent(rows));
  return {
    planned, spent, left: planned === null ? null : planned - spent,
    unassigned: total === null ? null : total - amounts('save') - amounts('spend'),
    saved: sum(scope.setAside(rows)),
  };
}

// The limits to watch: spending wallets first, then labels.
export function limitsOf(scope) {
  return [
    ...scope.wallets.filter((w) => w.kind === 'spend' && w.monthly_amount !== null)
      .map((w) => ({ name: `${w.name} wallet`, limit: w.monthly_amount, ids: new Set(scope.labelsIn(w).map((l) => l.id)), fixed: scope.fixed })),
    ...scope.labels.filter((l) => l.monthly_limit !== null && l.monthly_limit !== undefined && scope.wallets.find((w) => w.id === l.wallet_id)?.kind !== 'save')
      .map((l) => ({ name: l.name, limit: l.monthly_limit, ids: new Set([l.id]), fixed: scope.fixed, paid: l.fixed })),
  ];
}
export const spentOf = (limit, rows) => sum(rows.filter((r) => limit.ids.has(r.label_id)));
// A fixed cost is expected to reach its limit, so only going over counts.
export const stateOf = (limit, spent) => {
  const state = limitState(spent, limit.limit);
  return limit.paid && state === 'near' ? 'ok' : state;
};

// A week's share of what is left after setting aside and fixed costs.
export function weeklyGoal(amount, setAside, fixed) {
  const goal = Math.floor(((amount - setAside - fixed) * 12) / 52 / 50000) * 50000;
  return goal > 0 ? goal : null;
}

// When a target is reached, if the same amount is added from next month on.
export function targetPlan({ target, saved, rate, today }) {
  const left = Math.max(0, target - saved);
  const months = left === 0 ? 0 : rate > 0 ? Math.ceil(left / rate) : null;
  return { left, months, by: months ? addMonths(today, months) : null, blocks: rate > 0 ? Math.ceil(target / rate) : null };
}

const NAMES = { personal: 'personal', 'ca nhan': 'personal', family: 'family', 'gia dinh': 'family', business: 'business', 'kinh doanh': 'business' };

// "business 200k ads" goes to Business, if the person has that objective.
export function takeObjective(text, objectives) {
  const words = String(text).trim().split(/\s+/);
  for (const n of [2, 1]) {
    const kind = NAMES[plain(words.slice(0, n).join(' ')).replace(/^#/, '')];
    const objective = kind && words.length > n && objectives.find((o) => o.kind === kind);
    if (objective) return { objective, text: words.slice(n).join(' ') };
  }
  return { objective: null, text: String(text).trim() };
}
