// The answers of the setup. They are kept in a draft, saved after every step,
// and become wallets and labels in one go.
import * as db from '../data/db.js';
import { app, loadLists, refresh, state } from '../data/state.js';
import { monthStart, today } from '../shared/dates.js';
import { scopeOf, weeklyGoal } from '../shared/plan.js';
import { TEMPLATES } from '../shared/templates.js';
import { toast } from '../ui/ui.js';

export const STEPS = {
  full: ['welcome', 'objective', 'amount', 'wallets', 'split', 'target', 'first'],
  objective: ['amount', 'wallets', 'split', 'target'],
};

export const id = () => crypto.randomUUID();

// Starts from what the person already has, then adds the suggestions.
export function draftOf(kind) {
  const own = state.objectives.find((o) => o.kind === kind);
  const s = own ? scopeOf(state, own.id) : null;
  const total = own?.monthly_amount ?? null;
  const taken = new Set((s?.loose ?? []).map((l) => l.name));
  const suggested = TEMPLATES[kind].map((t) => ({
    id: id(),
    name: t.name,
    kind: t.kind,
    giving: t.giving,
    share: t.share,
    amount: null,
    on: !own,
    old: false,
    labels: t.labels.map((l) => ({
      id: id(),
      name: l.name,
      on: l.on,
      old: false,
      fixed: l.fixed,
      goal: l.goal,
      limit: null,
      target: null,
      start: 0,
    })),
  }));
  const mine = (s?.wallets ?? []).map((w) => {
    const t = suggested.find((x) => x.name === w.name);
    const labels = s.labelsIn(w).map((l) => ({
      id: l.id,
      name: l.name,
      on: true,
      old: true,
      fixed: l.fixed,
      limit: l.monthly_limit,
      target: l.target_amount,
      start: l.target_start,
      goal: t?.labels.find((x) => x.name === l.name)?.goal,
    }));
    const extra = (t?.labels ?? [])
      .filter((l) => !taken.has(l.name) && !labels.some((x) => x.name === l.name))
      .map((l) => ({ ...l, on: !labels.length && l.on }));
    return {
      id: w.id,
      name: w.name,
      kind: w.kind,
      giving: w.giving,
      amount: w.monthly_amount,
      on: true,
      old: true,
      labels: [...labels, ...extra],
      share: w.monthly_amount !== null && total ? (w.monthly_amount / total) * 100 : (t?.share ?? null),
    };
  });
  const list = [...mine, ...suggested.filter((t) => !mine.some((w) => w.name === t.name))];
  return {
    kind,
    id: own?.id ?? id(),
    position: own?.position ?? Math.max(-1, ...state.objectives.map((o) => o.position)) + 1,
    old: Boolean(own),
    total,
    goal: own?.weekly_goal ?? undefined,
    wallets: list,
    target: null,
    auto: true,
  };
}

export function beginSetup(steps = 'full', kind = 'personal') {
  state.setup = { steps, step: STEPS[steps][0], ...draftOf(kind) };
  app.render();
  window.scrollTo(0, 0);
}

export const on = (d, kind) => d.wallets.filter((w) => w.on && (!kind || w.kind === kind));

export const add = (list) => list.reduce((s, w) => s + (w.amount ?? 0), 0);

export const fixedLabels = (d) => on(d, 'spend').flatMap((w) => w.labels.filter((l) => l.on && l.fixed));

export const suggestedGoal = (d) =>
  d.total
    ? weeklyGoal(
        d.total,
        add(on(d, 'save')),
        fixedLabels(d).reduce((s, l) => s + (l.limit ?? 0), 0),
      )
    : null;

// Amounts follow the shares. What rounding leaves over goes to the first wallet.
export function share(d) {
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

const keep = async () => {
  state.settings = await db.saveSettings({ setup: state.setup });
};

export async function move(by) {
  const d = state.setup;
  const steps = STEPS[d.steps];
  let at = steps.indexOf(d.step) + by;
  // Without a monthly amount there is nothing to split.
  if (steps[at] === 'split' && !d.total) at += by;
  if (at < 0) return cancel();
  if (by > 0 && d.step === 'target') {
    await save(d);
    if (at >= steps.length) return finish();
  }
  d.step = steps[at];
  if (d.step === 'split' && on(d).every((w) => w.amount === null)) share(d);
  if (
    d.step === 'target' &&
    (d.auto || !on(d, 'save').some((w) => w.labels.some((l) => l.on && l.id === d.target?.label)))
  )
    d.target = d.target === null && !d.auto ? null : firstTarget(d);
  await keep();
  app.render();
  window.scrollTo(0, 0);
}

export async function cancel() {
  state.settings = await db.saveSettings({ setup: null });
  state.setup = null;
  app.render();
}

export async function finish(message = 'Your wallets are ready.') {
  await cancel();
  app.go('budget');
  toast(message);
}

// Ids are made on the device, so trying again after a lost connection
// updates the same rows and creates nothing twice.
export async function save(d) {
  const target = d.target;
  const list = on(d);
  const amounts = { monthly_amount: d.total, weekly_goal: d.goal === undefined ? suggestedGoal(d) : d.goal };
  await db.upsert('objectives', [{ id: d.id, kind: d.kind, position: d.position, ...amounts }]);
  if (list.length)
    await db.upsert(
      'wallets',
      list.map((w, position) => ({
        id: w.id,
        objective_id: d.id,
        name: w.name,
        kind: w.kind,
        giving: Boolean(w.giving),
        monthly_amount: w.amount || null,
        position,
      })),
    );
  await db.upsert('month_budgets', [
    {
      objective_id: d.id,
      month: monthStart(today()),
      ...amounts,
      wallets: Object.fromEntries(list.map((w) => [w.id, w.amount || null])),
      labels: Object.fromEntries(
        list.flatMap((w) => w.labels.filter((l) => l.on).map((l) => [l.id, l.limit ?? null])),
      ),
    },
  ]);
  // Labels and wallets that were unticked keep their spending.
  for (const l of list.flatMap((w) => w.labels.filter((x) => x.old && !x.on)))
    await db.update('labels', l.id, { wallet_id: null });
  const gone = d.wallets.filter((w) => w.old && !w.on).map((w) => w.id);
  if (gone.length) await db.remove('wallets', gone);
  const labels = list.flatMap((w) => w.labels.filter((l) => l.on).map((l) => ({ ...l, wallet: w })));
  if (labels.length) {
    await db.upsert(
      'labels',
      labels.map((l, position) => {
        const chosen = target?.label === l.id;
        return {
          id: l.id,
          wallet_id: l.wallet.id,
          name: l.name,
          position,
          fixed: l.wallet.kind === 'spend' && l.fixed,
          monthly_limit: l.limit,
          target_amount: chosen ? target.amount : l.target,
          target_start: chosen ? target.start : l.start,
        };
      }),
    );
  }
  for (const w of list) {
    w.old = true;
    for (const l of w.labels) l.old = l.on;
  }
  await loadLists();
  state.objective = d.id;
  await refresh();
}
