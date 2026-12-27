// Objectives, wallets and labels: the suggested set, and the sums over it.
// Shared by the app and the Telegram bot.
import { addDays, addMonths, monthStart } from './dates.js';
import { learnedLabel, suggestLabel } from './labels.js';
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
  name, kind, share, giving: name === 'Giving',
  labels: labels.split(', ').map((l) => ({ name: l.replace(/[!?*]$/, ''), fixed: l.endsWith('!'), on: !l.endsWith('?'), goal: l.endsWith('*') })),
}));
export const TEMPLATES = {
  personal: wallets(
    ['Essentials', 'spend', 30, 'Rent!, Home bills!, Phone!, Subscriptions!, Home supplies, Transport'],
    ['Food', 'spend', 20, 'Groceries, Eating out, Cafés & bars'],
    ['Wellbeing', 'spend', 5, 'Self-care, Medical, Fitness'],
    ['Joy', 'spend', 10, 'Fun, Shopping, Travel'],
    ['Growth', 'spend', 10, 'Courses, Books, Events?'],
    ['Giving', 'spend', 5, 'Gifts, Parents, Charity'],
    ['Safety', 'save', 10, 'Emergency fund*, Insurance'],
    ['Future', 'save', 10, 'Saving, Investment, Retirement?'],
  ),
  family: wallets(
    ['Home', 'spend', 30, 'Rent!, Home bills!, Phone!, Subscriptions!, Home supplies, Repairs'],
    ['Food', 'spend', 25, 'Groceries, Eating out, Cafés & bars'],
    ['Children', 'spend', 15, 'School fees!, Childcare, Toys & clothes'],
    ['Wellbeing', 'spend', 5, 'Self-care, Medical, Fitness'],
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
  const home = (row) => walletOf.get(labelOf.get(row.label_id)?.wallet_id);
  const known = new Set(objectives.map((o) => o.id));
  const has = (row) => {
    const place = home(row)?.objective_id ?? (known.has(row.objective_id) ? row.objective_id : null);
    return place ? place === objective.id : main;
  };
  const saved = (row) => home(row)?.kind === 'save';
  const mine = data.wallets.filter((w) => w.objective_id === objective.id).sort(byPosition);
  // What was paid for someone else counts in the Giving wallet, if there is one.
  const giving = mine.find((w) => w.giving) ?? null;
  const wallet = (row) => (row.given && giving && !saved(row) && has(row) ? giving : home(row));
  const loose = main ? data.labels.filter((l) => !l.wallet_id) : [];
  const labels = [...mine.flatMap((w) => data.labels.filter((l) => l.wallet_id === w.id).sort(byPosition)), ...loose];
  return {
    objective, main, wallets: mine, labels, loose, wallet, giving,
    isGiven: (row) => Boolean(giving) && wallet(row) === giving && home(row) !== giving,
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
    isGiven: (row) => scopes.some((s) => s.isGiven(row)),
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

// The limits to watch: spending wallets first, then labels. has tells whether a
// spending uses a limit. What was paid for someone else leaves its own label's.
export function limitsOf(scope) {
  return [
    ...scope.wallets.filter((w) => w.kind === 'spend' && w.monthly_amount !== null)
      .map((w) => ({ name: `${w.name} wallet`, limit: w.monthly_amount, has: (r) => scope.wallet(r)?.id === w.id, fixed: scope.fixed })),
    ...scope.labels.filter((l) => l.monthly_limit !== null && l.monthly_limit !== undefined && scope.wallets.find((w) => w.id === l.wallet_id)?.kind !== 'save')
      .map((l) => ({ name: l.name, limit: l.monthly_limit, has: labelHas(scope, l), fixed: scope.fixed, paid: l.fixed })),
  ];
}
export const labelHas = (scope, label) => (r) => r.label_id === label.id && !scope.isGiven(r);
export const spentOf = (limit, rows) => sum(rows.filter(limit.has));
// A fixed cost is expected to reach its limit, so only going over counts.
export const stateOf = (limit, spent) => {
  const state = limitState(spent, limit.limit);
  return limit.paid && state === 'near' ? 'ok' : state;
};

// ---------- A budget for each month ----------

// The same plan with the amounts of one month: those of the newest month that
// was set up to then. budgets are the rows of month_budgets.
export function budgetAt(data, budgets, month) {
  const rows = new Map();
  for (const b of [...budgets].sort((x, y) => (x.month < y.month ? -1 : 1))) if (b.month <= month) rows.set(b.objective_id, b);
  return {
    ...data,
    objectives: data.objectives.map((o) => { const b = rows.get(o.id); return b ? { ...o, monthly_amount: b.monthly_amount, weekly_goal: b.weekly_goal } : o; }),
    wallets: data.wallets.map((w) => { const b = rows.get(w.objective_id); return b && w.id in b.wallets ? { ...w, monthly_amount: b.wallets[w.id] } : w; }),
  };
}

// The row that keeps one objective's amounts for a month. data has the amounts
// to start from, and changes has the new ones.
export function budgetRow(data, objective_id, month, changes = {}) {
  const o = data.objectives.find((x) => x.id === objective_id);
  const wallets = Object.fromEntries(data.wallets.filter((w) => w.objective_id === objective_id).map((w) => [w.id, w.monthly_amount]));
  return { objective_id, month, monthly_amount: o?.monthly_amount ?? null, weekly_goal: o?.weekly_goal ?? null, ...changes, wallets: { ...wallets, ...changes.wallets } };
}

// The month to set a budget for, and the objectives still without one. It is
// asked from the last day of the month before. Null when nothing is open.
export function budgetDue(data, budgets, today) {
  const next = addMonths(today, 1);
  const month = addDays(today, 1) === next ? next : monthStart(today);
  const open = budgetAt(data, budgets, month).objectives.filter((o) => o.monthly_amount !== null && !budgets.some((b) => b.objective_id === o.id && b.month === month));
  return open.length ? { month, objectives: open.sort(byPosition), day: month === next ? 0 : Number(today.slice(8)) } : null;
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

// Words that say a spending was a treat, or for a friend or relative. Without
// accents, "moi" is also "new" and "cho" is also "market", so a person must
// follow. "With a friend" is left out: the person may have paid only their part.
const PERSON = 'me|mum|mom|ma|bo|bo me|ba me|ban|ban be|em|anh|chi|ong|ba ngoai|ba noi|ong ba|co|di|chu|bac|chau|nguoi yeu|dong nghiep';
const GIVEN = new RegExp(`\\b(treat|treated|treating)\\b|\\bfor (my |a |our )?(mom|mum|mother|dad|father|parents|friends?|sister|brother|grandma|grandpa|aunt|uncle|cousin|niece|nephew|colleagues?)\\b|\\b(moi|dai|bao|cho|tang|bieu) (${PERSON})\\b`);
export function saysGiven(text) {
  const accents = String(text ?? '').normalize('NFC').toLowerCase();
  if (/(?<!\p{L})mời(?!\p{L})|(?<!ưu )(?<!\p{L})đãi(?!\p{L})/u.test(accents)) return true;
  // With accents, "mới", "dài", "chợ" and "bán" are other words.
  return GIVEN.test(flat(accents.replace(/(?<!\p{L})(mới|dài|dại|chợ|chờ|báo|bào|bán|bàn|bạn hàng|cổ|cỏ|đi|chỉ)(?!\p{L})/gu, 'x')));
}

// Whether a new spending with this note starts as paid for someone else.
export const givenFor = (note, scope, label_id) => saysGiven(note) && scope.isGiven({ given: true, label_id, objective_id: scope.objective.id });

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
