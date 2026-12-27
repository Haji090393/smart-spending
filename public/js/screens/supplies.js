// Household supplies, and when to buy them again.
import * as db from '../data/db.js';
import { app, state } from '../data/state.js';
import { formatDay, today } from '../shared/dates.js';
import { supplyStatus } from '../shared/report.js';
import { confirmDelete } from '../ui/inputs.js';
import { busy, closeSheet, field, form, h, sheet, toast } from '../ui/ui.js';

export function suppliesView() {
  const rows = state.supplies
    .map((s) => ({ s, status: supplyStatus(s, today()) }))
    .sort((a, b) => a.status.days - b.status.days);
  return [
    h(
      'div',
      { class: 'between top' },
      h('h1', {}, 'Supplies'),
      h('button', { type: 'button', class: 'main', onclick: () => supplySheet() }, 'Add item'),
    ),
    h('p', { class: 'soft' }, 'Add what you buy regularly, and see when it is time to restock.'),
    rows.length === 0 &&
      h('p', { class: 'empty' }, 'Nothing here yet. Rice, detergent and toilet paper are good first items.'),
    rows.length > 0 &&
      h(
        'ul',
        { class: 'list' },
        rows.map(({ s, status }) =>
          h(
            'li',
            { class: 'row' },
            h(
              'button',
              { type: 'button', class: 'ruled grow', onclick: () => supplySheet(s) },
              h('b', {}, s.name),
              h('span', { class: `figure ${status.state === 'over' ? 'over' : ''}` }, status.text),
              h(
                'small',
                {},
                `Every ${s.every_days === 1 ? 'day' : `${s.every_days} days`}, last bought ${formatDay(s.last_bought, { day: 'numeric', month: 'short' })}`,
              ),
            ),
            s.last_bought < today() &&
              h(
                'button',
                {
                  type: 'button',
                  onclick: (e) =>
                    busy(e.currentTarget, async () => {
                      Object.assign(s, await db.update('supplies', s.id, { last_bought: today() }));
                      app.render();
                      toast(`${s.name}: ${supplyStatus(s, today()).text.toLowerCase()}.`);
                    }),
                },
                'Bought',
              ),
          ),
        ),
      ),
  ];
}

function supplySheet(supply) {
  sheet(
    supply ? 'Edit item' : 'Add item',
    form(
      {},
      async (f) => {
        const values = {
          name: f.title.value.trim(),
          every_days: Number(f.every.value),
          last_bought: f.last.value,
        };
        if (supply) Object.assign(supply, await db.update('supplies', supply.id, values));
        else state.supplies.push(...(await db.insert('supplies', [values])));
        closeSheet();
        app.render();
      },
      field(
        'Item',
        h('input', {
          name: 'title',
          required: true,
          maxLength: 60,
          pattern: '.*\\S.*',
          placeholder: 'Rice',
          value: supply?.name ?? '',
        }),
      ),
      field(
        'I buy it every … days',
        h('input', {
          name: 'every',
          type: 'number',
          min: 1,
          max: 365,
          required: true,
          inputMode: 'numeric',
          value: supply?.every_days ?? 30,
        }),
      ),
      field(
        'Last bought',
        h('input', {
          name: 'last',
          type: 'date',
          required: true,
          max: today(),
          value: supply?.last_bought ?? today(),
        }),
      ),
      h(
        'div',
        { class: 'actions' },
        supply &&
          h(
            'button',
            {
              type: 'button',
              class: 'danger',
              onclick: (e) =>
                confirmDelete(e.currentTarget, async () => {
                  await db.remove('supplies', supply.id);
                  state.supplies = state.supplies.filter((s) => s !== supply);
                  closeSheet();
                  app.render();
                }),
            },
            'Delete',
          ),
        h('button', { type: 'submit', class: 'main' }, 'Save'),
      ),
    ),
  );
}
