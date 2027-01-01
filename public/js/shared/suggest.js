// Suggests how to split one month's amount over the labels of an objective.
import { sum } from './report.js';
import { TEMPLATES } from './templates.js';

const up = (n, unit) => Math.ceil(n / unit) * unit;
const down = (n, unit) => Math.floor(n / unit) * unit;

// The label that is saved for before anything else, such as the emergency fund.
export const savedFirst = (kind, label) =>
  TEMPLATES[kind].some((w) => w.kind === 'save' && w.labels.some((l) => l.goal && l.name === label.name));

// In this order: the emergency fund and other savings, bills, then everyday
// labels share the rest. typed holds the amounts the person entered, which stay.
// rows are last month's spending, saved tells what a label has so far, and kept
// is what wallets without labels use. Returns an amount, or null, by label id.
export function suggestSplit({ scope, total, typed = {}, rows = [], saved = () => 0, kept = 0 }) {
  const { kind } = scope.objective;
  const unit = total >= 5000000 ? 50000 : 10000;
  const amounts = {};
  const open = [];
  const shares = new Map(
    TEMPLATES[kind].flatMap((w) => w.labels.map((l) => [`${w.name}/${l.name}`, l.share])),
  );
  const anywhere = new Map(TEMPLATES[kind].flatMap((w) => w.labels.map((l) => [l.name, l.share])));
  for (const w of scope.wallets)
    for (const l of scope.labelsIn(w)) {
      if (l.id in typed) {
        amounts[l.id] = typed[l.id];
        continue;
      }
      const used = sum(rows.filter((r) => r.label_id === l.id && !scope.isGiven(r)));
      const share = shares.get(`${w.name}/${l.name}`) ?? anywhere.get(l.name) ?? 0;
      open.push({ l, saving: w.kind === 'save', used, share });
    }
  const give = (x, n) => {
    amounts[x.l.id] = n > 0 ? n : null;
  };
  const left = () => total - kept - Object.values(amounts).reduce((n, x) => n + (x ?? 0), 0);

  // The emergency fund gets all of the savings until its target is reached. Then
  // they go to the other savings. What was typed for savings is part of them.
  const savings = open.filter((x) => x.saving && x.share);
  const first = savings.find((x) => savedFirst(kind, x.l));
  const others = savings.filter((x) => x !== first);
  const typedFor = scope.labels
    .filter((l) => l.id in typed && scope.wallets.find((w) => w.id === l.wallet_id)?.kind === 'save')
    .reduce((n, l) => n + (typed[l.id] ?? 0), 0);
  const part = TEMPLATES[kind].flatMap((w) => (w.kind === 'save' ? w.labels : []));
  const pool = Math.max(0, (total * part.reduce((n, l) => n + l.share, 0)) / 100 - typedFor);
  let spare = Math.min(down(pool, unit), Math.max(0, down(left(), unit)));
  if (first) {
    const needs = first.l.target_amount ? Math.max(0, first.l.target_amount - saved(first.l)) : spare;
    give(first, Math.min(spare, needs));
    spare -= amounts[first.l.id] ?? 0;
  }
  const weight = others.reduce((n, x) => n + x.share, 0);
  for (const x of others) give(x, down((spare * x.share) / weight, unit));

  // A bill costs what it cost last month. Rent differs too much to guess. Labels
  // that no suggestion covers go on with what they used.
  for (const x of open.filter((y) => !savings.includes(y) && (y.l.fixed || !y.share))) {
    const known = x.used || (x.l.fixed && x.l.monthly_limit);
    const guess = x.l.name === 'Rent' ? 0 : down((total * x.share) / 100, unit);
    give(x, known ? up(known, 10000) : guess);
  }

  const everyday = open.filter((x) => !(x.l.id in amounts));
  const all = everyday.reduce((n, x) => n + x.share, 0);
  const rest = Math.max(0, left());
  for (const x of everyday) give(x, down((rest * x.share) / all, unit));
  // What rounding leaves over goes to the largest one.
  const largest = [...everyday].sort((a, b) => b.share - a.share)[0];
  if (largest && left() > 0) give(largest, (amounts[largest.l.id] ?? 0) + left());
  return amounts;
}

// A rent that is planned but not known, so that the person can be asked for it.
export const rentMissing = (scope, amounts) =>
  scope.labels.find((l) => l.name === 'Rent' && l.fixed && (amounts[l.id] ?? null) === null);
