// The Report screen: a month or a week, for one objective or all of them.
import { app, state } from '../data/state.js';
import { objectiveTabs } from '../ui/inputs.js';
import { h } from '../ui/ui.js';
import { monthView } from './month-report.js';
import { weekView } from './weekly-report.js';

export function reportView() {
  const several = state.objectives.length > 1;
  const all = state.reportAll && several;
  const period = (id, name) =>
    h(
      'button',
      {
        type: 'button',
        'aria-pressed': String(state.period === id),
        onclick: () => {
          state.period = id;
          app.render();
        },
      },
      name,
    );
  return [
    h(
      'div',
      { class: 'between' },
      h('h1', {}, 'Report'),
      h(
        'div',
        { class: 'switch', role: 'group', 'aria-label': 'Period' },
        period('month', 'Month'),
        period('week', 'Week'),
      ),
    ),
    several &&
      objectiveTabs({
        all: {
          on: all,
          pick: () => {
            state.reportAll = true;
            app.render();
          },
        },
      }),
    ...(state.period === 'week' ? weekView(all) : monthView(all)),
  ];
}
