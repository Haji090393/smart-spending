// Favourites, which log a spending in one tap.
import * as db from '../data/db.js';
import { app, labelName, state, suggest } from '../data/state.js';
import { formatMoney } from '../shared/money.js';
import { amountInput, confirmDelete, labelSelect, labelTile, needAmount } from '../ui/inputs.js';
import { field, form, h, sheet } from '../ui/ui.js';

export function favouritesSheet() {
  const { input, hint } = amountInput();
  sheet(
    'Favourites',
    h('p', { class: 'hint' }, 'One tap logs a favourite for today.'),
    state.favourites.length > 0 &&
      h(
        'ul',
        { class: 'list field' },
        state.favourites.map((f) =>
          h(
            'li',
            { class: 'row' },
            labelTile(f.label_id),
            h(
              'span',
              { class: 'grow' },
              h('b', {}, f.name),
              h('small', {}, `${formatMoney(f.amount)}, ${labelName(f.label_id)}`),
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'danger',
                onclick: (e) =>
                  confirmDelete(e.currentTarget, async () => {
                    await db.remove('favourites', f.id);
                    state.favourites = state.favourites.filter((x) => x !== f);
                    app.render();
                    favouritesSheet();
                  }),
              },
              'Delete',
            ),
          ),
        ),
      ),
    form(
      {},
      async (f) => {
        state.favourites.push(
          ...(await db.insert('favourites', [
            {
              name: f.title.value.trim(),
              amount: needAmount(f.amount.value),
              label_id: f.label.value || suggest(f.title.value),
            },
          ])),
        );
        app.render();
        favouritesSheet();
      },
      field(
        'Name',
        h('input', {
          name: 'title',
          required: true,
          maxLength: 40,
          placeholder: 'Coffee',
          pattern: '.*\\S.*',
        }),
      ),
      field('Amount', input, hint),
      field('Label', labelSelect(null)),
      h('button', { type: 'submit', class: 'main wide' }, 'Add favourite'),
    ),
  );
}
