// Suggests how to split one month's amount over the labels of an objective.
import { sum } from './report.js';
import { canLearn } from './shares.js';
import { TEMPLATES } from './templates.js';

const up = (n, unit) => Math.ceil(n / unit) * unit;
const down = (n, unit) => Math.floor(n / unit) * unit;

// The label that is saved for before anything else, such as the emergency fund.
export const savedFirst = (kind, label) =>
  TEMPLATES[kind].some((w) => w.kind === 'save' && w.labels.some((l) => l.goal && l.name === label.name));

// In this order: the emergency fund and other savings, bills, then everyday
// labels share the rest. typed holds the amounts the person entered, which stay.
// before is last month's plan and rows its spending, saved tells what a label
// has so far, and kept is what wallets without labels use.
//
// The first month uses fixed shares. Once a month can be learned from, each
// label gets the middle between its planned and its actual share. What that
// leaves over is saved, and what it lacks comes off the everyday labels.
//
// Returns an amount, or null, by label id, what to keep for other people in the
// Giving wallet, and whether it learned.
export function suggestSplit({
  scope,
  before = scope,
  total,
  typed = {},
  rows = [],
  saved = () => 0,
  kept = 0,
}) {
  const { kind } = scope.objective;
  const unit = total >= 5000000 ? 50000 : 10000;
  const learned = canLearn(before, rows);
  const given = learned
    ? up((sum(rows.filter(scope.isGiven)) / before.objective.monthly_amount) * total, unit)
    : 0;
  const amounts = {};
  const give = (x, n) => {
    amounts[x.l.id] = n > 0 ? n : null;
  };
  const left = () => total - kept - given - Object.values(amounts).reduce((n, x) => n + (x ?? 0), 0);

  const open = [];
  const usual = usualShares(kind);
  for (const w of scope.wallets)
    for (const l of scope.labelsIn(w)) {
      if (l.id in typed) {
        amounts[l.id] = typed[l.id];
        continue;
      }
      const used = sum(rows.filter((r) => r.label_id === l.id && !scope.isGiven(r)));
      const limit = before.labels.find((x) => x.id === l.id)?.monthly_limit ?? null;
      const saving = w.kind === 'save';
      let share = usual(w, l);
      if (learned) {
        const of = (n) => (n / before.objective.monthly_amount) * 100;
        // Savings go on as planned, because saving less is not a habit to follow.
        share = saving ? of(limit ?? 0) : limit === null ? of(used) : (of(limit) + of(used)) / 2;
      }
      open.push({ l, saving, used, limit, share });
    }

  // The emergency fund gets all of the savings until its target is reached. Then
  // they go to the other savings. What was typed for savings is part of them.
  const savings = open.filter((x) => x.saving);
  const first = savings.find((x) => savedFirst(kind, x.l));
  const isSaving = (l) => scope.wallets.find((w) => w.id === l.wallet_id)?.kind === 'save';
  const ownSavings = scope.labels
    .filter((l) => l.id in typed && isSaving(l))
    .reduce((n, l) => n + (typed[l.id] ?? 0), 0);
  const needs = (x, n) => (x.l.target_amount ? Math.min(n, Math.max(0, x.l.target_amount - saved(x.l))) : n);
  const plannedSavings = savings.reduce((n, x) => n + x.share, 0);
  if (learned && plannedSavings) {
    for (const x of savings)
      give(x, needs(x, Math.min(down((total * x.share) / 100, unit), Math.max(0, left()))));
  } else {
    const pool = Math.max(0, (total * savingsShare(kind)) / 100 - ownSavings);
    save(Math.min(down(pool, unit), Math.max(0, down(left(), unit))));
  }
  function save(amount) {
    let spare = amount;
    if (first) {
      const more = needs(first, (amounts[first.l.id] ?? 0) + spare) - (amounts[first.l.id] ?? 0);
      give(first, (amounts[first.l.id] ?? 0) + Math.max(0, more));
      spare -= Math.max(0, more);
    }
    const others = savings.filter((x) => x !== first && usual(walletOf(scope, x.l), x.l));
    const weight = others.reduce((n, x) => n + usual(walletOf(scope, x.l), x.l), 0);
    for (const x of others)
      give(x, (amounts[x.l.id] ?? 0) + down((spare * usual(walletOf(scope, x.l), x.l)) / weight, unit));
  }

  // A bill costs what it cost last month. Rent differs too much to guess. Labels
  // that no share covers go on with what they used.
  for (const x of open.filter((y) => !(y.l.id in amounts) && (y.l.fixed || !y.share || y.saving))) {
    const known = x.used || (x.l.fixed && (x.limit ?? x.l.monthly_limit));
    const guess = learned || x.l.name === 'Rent' ? 0 : down((total * x.share) / 100, unit);
    give(x, known ? up(known, 10000) : guess);
  }

  const everyday = open.filter((x) => !(x.l.id in amounts));
  const all = everyday.reduce((n, x) => n + x.share, 0);
  const rest = Math.max(0, left());
  // Fixed shares use up the rest. Learned ones only shrink, and never grow to fill it.
  const room = learned ? Math.min(rest, (total * all) / 100) : rest;
  for (const x of everyday) give(x, down((room * x.share) / all, unit));
  const largest = [...everyday].sort((a, b) => b.share - a.share)[0];
  if (learned && savings.length) save(Math.max(0, down(rest - room, unit)));
  // What rounding leaves over goes to the largest one.
  const over = left();
  if (largest && over > 0 && (!learned || over < unit * (everyday.length + 2)))
    give(largest, (amounts[largest.l.id] ?? 0) + over);
  return { amounts, given, learned };
}

const walletOf = (scope, label) => scope.wallets.find((w) => w.id === label.wallet_id);

// The share that templates.js gives a label, in its wallet or else anywhere.
function usualShares(kind) {
  const all = TEMPLATES[kind].flatMap((w) => w.labels.map((l) => ({ ...l, wallet: w.name })));
  return (w, l) =>
    (all.find((x) => x.wallet === w.name && x.name === l.name) ?? all.find((x) => x.name === l.name))
      ?.share ?? 0;
}

const savingsShare = (kind) =>
  TEMPLATES[kind].flatMap((w) => (w.kind === 'save' ? w.labels : [])).reduce((n, l) => n + l.share, 0);

// A rent that is planned but not known, so that the person can be asked for it.
export const rentMissing = (scope, amounts) =>
  scope.labels.find((l) => l.name === 'Rent' && l.fixed && (amounts[l.id] ?? null) === null);
