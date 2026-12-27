// Objectives, wallets and labels: the suggested set, and the sums over it.
// Shared by the app and the Telegram bot.
import { addMonths, daysInMonth } from './dates.js';
import { learnedLabel, suggestLabel } from './labels.js';
import { plain } from './money.js';
import { sum } from './report.js';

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
    ['Operations', 'spend', null, 'Rent!, Bills!, Meals, Transport, Repairs'],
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
      .map((w) => ({ id: w.id, name: `${w.name} wallet`, limit: w.monthly_amount, ids: new Set(scope.labelsIn(w).map((l) => l.id)), fixed: scope.fixed,
        planned: new Map(scope.labelsIn(w).filter((l) => l.fixed).map((l) => [l.id, l.monthly_limit ?? 0])) })),
    ...scope.labels.filter((l) => l.monthly_limit !== null && l.monthly_limit !== undefined && scope.wallets.find((w) => w.id === l.wallet_id)?.kind !== 'save')
      .map((l) => ({ name: l.name, limit: l.monthly_limit, ids: new Set([l.id]), fixed: scope.fixed, paid: l.fixed })),
  ];
}
export const spentOf = (limit, rows) => sum(rows.filter((r) => limit.ids.has(r.label_id)));

// How a limit is doing for the day of the month: 'over', 'fast' when at least
// half is used and it runs 15 points ahead of the days gone, or 'ok'. Fixed
// costs are taken out first, because rent on day 1 is not a fast start. mark
// is the part of the limit that would be used by today at an even pace.
export function paceOf(limit, rows, today) {
  const spent = spentOf(limit, rows);
  if (limit.limit === null || limit.limit === undefined) return { spent, state: 'none', mark: null };
  const ofFixed = [...limit.ids].filter((id) => limit.fixed.has(id)).map((id) => ({ paid: sum(rows.filter((r) => r.label_id === id)), planned: limit.planned?.get(id) ?? 0 }));
  const paid = ofFixed.reduce((s, f) => s + f.paid, 0);
  const free = Math.max(0, limit.limit - ofFixed.reduce((s, f) => s + Math.max(f.paid, f.planned), 0));
  const used = spent - paid;
  const gone = Number(today.slice(8)) / daysInMonth(today);
  const fast = !limit.paid && used > 0 && used >= free / 2 && used > free * (gone + 0.15);
  return { spent, state: spent > limit.limit ? 'over' : fast ? 'fast' : 'ok', mark: limit.paid || !limit.limit ? null : Math.min(1, (paid + free * gone) / limit.limit) };
}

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

// The ways to name an objective. "company" could be part of a shop's name, so
// it only counts after "for".
const NAMES = {
  personal: 'personal|ca nhan', family: 'family|gia dinh', business: 'business|kinh doanh',
};
const AFTER_FOR = { business: 'company|cong ty|cty', family: 'nha', personal: 'me|myself|minh' };
const FOR = 'for|cho';
const NOT_NAMES = /\b(family mart|business class|personal trainer)\b/g;
const flat = (text) => plain(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Finds the objective a message names, wherever it is: "business 200k ads" or
// "2tr lunch for business". One the person doesn't have is ignored.
export function takeObjective(text, objectives) {
  const words = flat(text).replace(NOT_NAMES, ' ');
  const at = (kind) => {
    const spots = [`\\b(?:${FOR})(?: my| the)? (?:${NAMES[kind]}|${AFTER_FOR[kind]})\\b`, `\\b(?:${NAMES[kind]})\\b`].map((p) => words.search(new RegExp(p)));
    // "for business" says more than the word alone.
    return spots[0] >= 0 ? spots[0] : spots[1] >= 0 ? 1000 + spots[1] : Infinity;
  };
  const [first] = objectives.map((o) => ({ o, at: at(o.kind) })).filter((x) => x.at < Infinity).sort((a, b) => a.at - b.at);
  return first?.o ?? null;
}

// Where a spending belongs: the objective it names, else what was chosen
// before for the same words, else the main objective, else any that fits.
export function placeFor(note, data, history = []) {
  const named = takeObjective(note, data.objectives);
  if (named) {
    const scope = scopeOf(data, named.id);
    return { scope, label_id: suggestLabel(note, scope.labels, history) };
  }
  const main = scopeOf(data);
  const all = [main, ...[...data.objectives].sort(byPosition).slice(1).map((o) => scopeOf(data, o.id))];
  const known = learnedLabel(note, all.flatMap((s) => s.labels), history);
  if (known) return { scope: all.find((s) => s.labels.some((l) => l.id === known)), label_id: known };
  for (const scope of all) {
    const label_id = suggestLabel(note, scope.labels);
    if (label_id) return { scope, label_id };
  }
  return { scope: main, label_id: null };
}
