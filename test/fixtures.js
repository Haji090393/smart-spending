// Made-up data that the tests share.
export const lines = (text, confidence = 95) =>
  text
    .trim()
    .split('\n')
    .map((t) => ({ text: t, confidence }));
export const TODAY = '2026-12-26';
export const limit = (id, name, amount, rest) => ({
  name,
  limit: amount,
  has: (r) => r.label_id === id,
  fixed: new Set(),
  ...rest,
});

// One main objective with a spending and a savings wallet, and a second one.
export const PLAN = {
  objectives: [
    { id: 'P', kind: 'personal', position: 0, monthly_amount: 20000000, weekly_goal: 2000000 },
    { id: 'B', kind: 'business', position: 1, monthly_amount: null, weekly_goal: null },
  ],
  wallets: [
    { id: 'e', objective_id: 'P', name: 'Essentials', kind: 'spend', monthly_amount: 10000000, position: 0 },
    { id: 's', objective_id: 'P', name: 'Safety', kind: 'save', monthly_amount: 4000000, position: 1 },
    { id: 'm', objective_id: 'B', name: 'Marketing', kind: 'spend', monthly_amount: 1000000, position: 0 },
  ],
  labels: [
    ['rent', 'e', true],
    ['food', 'e'],
    ['fund', 's'],
    ['ads', 'm'],
    ['pets', null],
  ].map(([id, wallet_id, fixed = false], position) => ({
    id,
    name: id,
    wallet_id,
    fixed,
    position,
    monthly_limit: null,
  })),
};
export const spend = (label_id, amount, spent_on = '2026-12-23', rest) => ({
  label_id,
  amount,
  spent_on,
  shop: '',
  note: '',
  ...rest,
});
