// Small helpers for building the page. Text is always set as text, never HTML.
import { PICTURES } from './icons.js';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key in el && !key.startsWith('aria') && key !== 'list') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

let hideToast;
export function toast(message, action) {
  const box = document.querySelector('#toast');
  const hide = () => {
    if (box.matches(':popover-open')) box.hidePopover();
  };
  hide();
  box.replaceChildren(
    h('span', {}, message),
    action
      ? h(
          'button',
          {
            type: 'button',
            onclick: () => {
              hide();
              action.run();
            },
          },
          action.name,
        )
      : '',
  );
  // As a popover, the message also shows above an open sheet.
  box.showPopover();
  clearTimeout(hideToast);
  hideToast = setTimeout(hide, action ? 7000 : 5000);
}

export function explain(error) {
  if (!navigator.onLine || /fetch|network/i.test(error?.message ?? ''))
    return 'No connection. Check your internet and try again.';
  if (error?.code === '23505') return 'That name is already used.';
  return error?.message || 'Something went wrong. Please try again.';
}

// Runs a task from a button or form, blocking a second press until it ends.
export async function busy(button, task) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    await task();
  } catch (error) {
    console.error(error);
    toast(explain(error));
  } finally {
    if (button) button.disabled = false;
  }
}

export const form = (props, submit, ...children) =>
  h(
    'form',
    {
      ...props,
      onsubmit: (event) => {
        event.preventDefault();
        busy(event.target.querySelector('[type=submit]'), () => submit(event.target));
      },
    },
    ...children,
  );

export const field = (name, input, hint) => h('label', { class: 'field' }, h('span', {}, name), input, hint);

export function sheet(title, ...children) {
  const dialog = document.querySelector('#sheet');
  dialog.replaceChildren(
    h(
      'header',
      {},
      h('h2', {}, title),
      h('button', { type: 'button', class: 'link', onclick: () => dialog.close() }, 'Close'),
    ),
    ...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false),
  );
  dialog.dataset.waiting = '';
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
export const closeSheet = () => document.querySelector('#sheet').close();

export function meter(value, max, state, name) {
  const fill = h('i');
  fill.style.width = `${max ? Math.min(100, (value / max) * 100) : value ? 100 : 0}%`;
  return h('span', { class: `meter ${state}`, role: 'img', 'aria-label': name }, fill);
}

const ICONS = {
  match: 'M3 12l5 5L19 5',
  arrow: 'M2 11h17M12 4l7 7-7 7',
  back: 'M20 11H3M10 4l-7 7 7 7',
  bell: 'M4 16h14l-2-3V9a5 5 0 0 0-10 0v4zM9 19h4',
  person: 'M11 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM3 20c0-4 3.500-6 8-6s8 2 8 6',
};
export const icon = (name, size = 22) => draw(ICONS[name], 22, size, 2);
export const picture = (name, size = 22) => draw(PICTURES[name], 24, size, 1.8);
// A round picture at the start of a row. Its colour is the objective.
export const tile = (name, look = '') =>
  h('span', { class: `tile ${look}`, 'aria-hidden': 'true' }, picture(name));
function draw(d, grid, size, width) {
  const make = (tag, props) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
    return el;
  };
  const svg = make('svg', {
    viewBox: `0 0 ${grid} ${grid}`,
    width: size,
    height: size,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': width,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  });
  svg.append(make('path', { d }));
  return svg;
}

// The one large figure of a screen. Long amounts are set smaller, to fit.
export const big = (text, tag = 'p') =>
  h(tag, { class: `big number${text.length > 11 ? ' long' : ''}` }, text);
export const section = (title, side) =>
  h('div', { class: 'section' }, h('h2', {}, title), side && h('span', {}, side));

// A row: a tile, a name and a figure, a line of detail, and a bar.
export function ruled({ lead, name, sub, right, state = '', bar, onclick }) {
  const text = [
    h('span', { class: 'between' }, h('b', {}, name), h('span', { class: `number figure ${state}` }, right)),
    sub && h('small', {}, sub),
    bar && meter(bar[0], bar[1], state, `${name}: ${sub || right}`),
  ];
  const inside = lead ? [lead, h('span', { class: 'grow' }, text)] : text;
  const look = lead ? 'ruled led' : 'ruled';
  return h(
    'li',
    {},
    onclick
      ? h('button', { type: 'button', class: look, onclick }, inside)
      : h('div', { class: look }, inside),
  );
}

// One choice out of a few, side by side. options: [[value, name, look]].
export function segments(title, options, value, onchange) {
  const name = `s${Math.random().toString(36).slice(2)}`;
  return h(
    'fieldset',
    { class: 'segments' },
    h('legend', {}, title),
    h(
      'div',
      {},
      options.map(([id, text, look = '']) =>
        h(
          'label',
          { class: look },
          h('input', { type: 'radio', name, value: id, checked: id === value, onchange: () => onchange(id) }),
          text,
        ),
      ),
    ),
  );
}
