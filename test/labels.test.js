import test from 'node:test';
import assert from 'node:assert/strict';
import { learnedLabel, suggestLabel } from '../public/js/shared/labels.js';
import { placeFor, takeObjective } from '../public/js/shared/placing.js';
import { TEMPLATES } from '../public/js/shared/templates.js';
import { PLAN } from './fixtures.js';

test('a message can name its objective anywhere, in English or Vietnamese', () => {
  const pick = (text) => takeObjective(text, PLAN.objectives)?.id ?? null;
  for (const text of [
    'business 200k ads',
    'Kinh doanh 200k quảng cáo',
    '2tr lunch for business',
    'lunch for my business 2tr',
    '200k business lunch',
    '#business 50k',
    '300k ăn trưa cho công ty',
    'personal laptop for business 2tr',
  ])
    assert.equal(pick(text), 'B', text);
  for (const text of [
    'family 200k dinner',
    '200k lunch',
    '3tr business class',
    '500k tiền điện công ty',
    '45k businesslike',
  ])
    assert.equal(pick(text), null, text);
  const both = [...PLAN.objectives, { id: 'F', kind: 'family', position: 2 }];
  assert.equal(takeObjective('35k family mart', both), null);
  assert.equal(takeObjective('500k ăn tối cho gia đình', both).id, 'F');
});

test('spending goes to the right objective and label, and corrections are remembered', () => {
  const objectives = ['personal', 'family', 'business'].map((kind, position) => ({
    id: kind,
    kind,
    position,
  }));
  const wallets = objectives.flatMap((o) =>
    TEMPLATES[o.kind].map((w, position) => ({
      id: `${o.id}/${w.name}`,
      objective_id: o.id,
      name: w.name,
      kind: w.kind,
      position,
    })),
  );
  const labels = objectives.flatMap((o) =>
    TEMPLATES[o.kind].flatMap((w) =>
      w.labels.map((l, position) => ({
        id: `${o.id}/${w.name}/${l.name}`,
        name: l.name,
        wallet_id: `${o.id}/${w.name}`,
        position,
      })),
    ),
  );
  const pick = (note, history) => {
    const p = placeFor(note, { objectives, wallets, labels }, history);
    return p.label_id ?? p.scope.objective.id;
  };
  assert.equal(pick('lunch for business'), 'business/Operations/Meals');
  assert.equal(pick('grab for business'), 'business/Operations/Transport');
  assert.equal(pick('lunch'), 'personal/Food/Eating out');
  assert.equal(pick('facebook ads'), 'business/Marketing/Ads'); // only Business has it
  assert.equal(pick('xyz for business'), 'business');
  assert.equal(pick('xyz'), 'personal');
  const chose = (note, label_id) => ({ shop: '', note, label_id });
  assert.equal(pick('grab for family'), 'family/Home/Transport');
  assert.equal(pick('xem phim cho gia đình'), 'family/Joy/Entertainment');
  assert.equal(pick('cgv'), 'personal/Joy/Entertainment');
  assert.equal(pick('fun'), 'personal/Joy/Entertainment');
  // A correction moves the same words, also inside a longer note.
  const moved = [
    chose('client coffee', 'business/Operations/Meals'),
    chose('client coffee', 'personal/Food/Cafés & bars'),
  ];
  assert.equal(pick('client coffee', moved), 'business/Operations/Meals');
  assert.equal(pick('client coffee with An', moved), 'business/Operations/Meals');
  assert.equal(pick('coffee', moved), 'personal/Food/Cafés & bars');
  // Naming the objective teaches nothing about the words alone.
  assert.equal(
    pick('lunch', [chose('lunch for business', 'business/Operations/Meals')]),
    'personal/Food/Eating out',
  );
  // A longer keyword beats a shorter earlier choice.
  assert.equal(learnedLabel('nước giặt', labels, [chose('nước', 'personal/Essentials/Home bills')]), null);
});

test('labels come from past choices, then names, then keywords', () => {
  const labels = TEMPLATES.personal.flatMap((w) => w.labels).map((l) => ({ ...l, id: l.name }));
  assert.equal(suggestLabel('Nước giặt túi 3,6L', labels), 'Home supplies');
  assert.equal(suggestLabel('Cà phê sữa', labels), 'Cafés & bars');
  assert.equal(
    suggestLabel('Cà phê sữa', labels, [{ shop: '', note: 'cà phê sữa', label_id: 'Shopping' }]),
    'Shopping',
  );
  assert.equal(suggestLabel('Pets food', [{ id: 'p', name: 'Pets' }]), 'p');
  assert.equal(suggestLabel('xyz', labels), null);
  assert.equal(suggestLabel('karaoke', [{ id: 'f', name: 'Fun' }]), 'f');
  // Labels from version 1, and other objectives, get the nearest one they have.
  assert.equal(suggestLabel('thuốc cảm', labels), 'Medical');
  assert.equal(suggestLabel('thuốc cảm', [{ id: 'h', name: 'Health' }]), 'h');
  assert.equal(suggestLabel('tiền nhà', [{ id: 'b', name: 'Bills' }]), 'b');
  assert.equal(
    suggestLabel(
      'bún chả',
      TEMPLATES.family.flatMap((w) => w.labels).map((l) => ({ ...l, id: l.name })),
    ),
    'Eating out',
  );
  assert.equal(
    suggestLabel(
      'facebook ads',
      TEMPLATES.business.flatMap((w) => w.labels).map((l) => ({ ...l, id: l.name })),
    ),
    'Ads',
  );
});

test('shops, bills and treatments get their own type, and “cho” is not a market', () => {
  const labels = TEMPLATES.personal.flatMap((w) => w.labels).map((l) => ({ ...l, id: l.name }));
  const cases = {
    'Self-care': ['gội đầu', 'massage', 'spa', 'cắt tóc', 'massage cho mẹ'],
    Groceries: ['siêu thị', 'đi chợ', 'di cho', 'Co.opmart'],
    'Eating out': ['nhà hàng', 'lẩu cho bạn', 'GrabFood'],
    'Cafés & bars': ['cà phê', 'wine bar', 'trà sữa'],
    Subscriptions: ['iCloud', 'GG photos', 'ChatGPT', 'ClaudeAI'],
    Phone: ['viettel', 'nạp điện thoại'],
    'Home bills': ['tiền nước', 'tiền điện'],
    Transport: ['Green SM', 'grab', 'xăng'],
    Shopping: ['shopee', 'tiktok shop'],
    Fashion: ['áo mới', 'Uniqlo', 'thời trang'],
    Gifts: ['quà cho mẹ'],
    'Home supplies': ['dầu gội', 'nước giặt'],
  };
  for (const [name, notes] of Object.entries(cases))
    for (const note of notes) assert.equal(suggestLabel(note, labels), name, note);
});
