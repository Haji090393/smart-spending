// Small helpers for building the page. Text is always set as text, never HTML.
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
  const hide = () => { if (box.matches(':popover-open')) box.hidePopover(); };
  hide();
  box.replaceChildren(h('span', {}, message), action ? h('button', { type: 'button', onclick: () => { hide(); action.run(); } }, action.name) : '');
  // As a popover, the message also shows above an open sheet.
  box.showPopover();
  clearTimeout(hideToast);
  hideToast = setTimeout(hide, action ? 7000 : 5000);
}

export function explain(error) {
  if (!navigator.onLine || /fetch|network/i.test(error?.message ?? '')) return 'No connection. Check your internet and try again.';
  if (error?.code === '23505') return 'That name is already used.';
  return error?.message || 'Something went wrong. Please try again.';
}

// Runs a task from a button or form, blocking a second press until it ends.
export async function busy(button, task) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try { await task(); } catch (error) { console.error(error); toast(explain(error)); } finally { if (button) button.disabled = false; }
}

export const form = (props, submit, ...children) => h('form', {
  ...props,
  onsubmit: (event) => {
    event.preventDefault();
    busy(event.target.querySelector('[type=submit]'), () => submit(event.target));
  },
}, ...children);

export const field = (name, input, hint) => h('label', { class: 'field' }, h('span', {}, name), input, hint);

export function sheet(title, ...children) {
  const dialog = document.querySelector('#sheet');
  dialog.replaceChildren(
    h('header', {}, h('h2', {}, title), h('button', { type: 'button', class: 'icon', 'aria-label': 'Close', onclick: () => dialog.close() }, '✕')),
    ...children,
  );
  dialog.dataset.waiting = '';
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
export const closeSheet = () => document.querySelector('#sheet').close();

export function meter(value, max, state, name) {
  const fill = h('i');
  fill.style.width = `${max ? Math.min(100, (value / max) * 100) : value ? 100 : 0}%`;
  return h('div', { class: `meter ${state}`, role: 'img', 'aria-label': name }, fill);
}
