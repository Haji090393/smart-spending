// How the amount left over at the end of the month is worked out.
import { daysInMonth, formatDay } from '../shared/dates.js';
import { formatMoney } from '../shared/money.js';
import { big, h, section, sheet } from '../ui/ui.js';

export function leftOverSheet({ x, parts, month, without }) {
  const line = (name, value, look) =>
    h('li', { class: `between ${look ?? ''}` }, h('span', {}, name), h('span', { class: 'number' }, value));
  const less = (n) => `−${formatMoney(n)}`;
  const name = formatDay(month, { month: 'long' });
  const over = x.left < 0;
  const speed = formatMoney(Math.round(x.forecastSpeed / 1000) * 1000);
  const planned = parts.filter((p) => p.x.planned !== null);
  sheet(
    over ? 'Over plan' : 'Left over',
    h(
      'section',
      { class: 'hero' },
      h('p', { class: 'lead' }, `By ${daysInMonth(month)} ${name}, at this speed`),
      big(formatMoney(Math.abs(x.left))),
    ),
    h(
      'ul',
      { class: 'list sums' },
      line(`Plan for ${name}`, formatMoney(x.planned)),
      line('Spent so far', less(x.planSpent)),
      x.bills > 0 && line('Bills still to pay', less(x.bills)),
      x.daysLeft > 0 &&
        line(`${x.daysLeft} more ${x.daysLeft === 1 ? 'day' : 'days'} at about ${speed}`, less(x.ahead)),
      line(over ? 'Over plan' : 'Left over', formatMoney(Math.abs(x.left)), 'last'),
    ),
    ...(planned.length > 1
      ? [
          section('By objective'),
          h(
            'ul',
            { class: 'list sums' },
            planned.map(({ scope, x: own }) =>
              h(
                'li',
                { class: 'between' },
                h('span', {}, h('i', { class: `dot ${scope.objective.kind}` }), ` ${scope.name}`),
                h(
                  'b',
                  { class: `number ${own.left < 0 ? 'pill' : ''}` },
                  `${formatMoney(Math.abs(own.left))}${own.left < 0 ? ' over' : ''}`,
                ),
              ),
            ),
          ),
        ]
      : []),
    h(
      'p',
      { class: 'hint' },
      [
        'This is what stays of your plan. It is not your bank balance.',
        x.large > 0 && `Large purchases of ${formatMoney(x.large)} count once, not in the speed.`,
        without.length > 0 && `${without.join(' and ')} is left out, because it has no monthly amount.`,
      ]
        .filter(Boolean)
        .join(' '),
    ),
  );
}
