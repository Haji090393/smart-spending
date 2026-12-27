// Connecting Telegram, and choosing which alerts to get.
import { TELEGRAM_BOT } from '../config.js';
import * as db from '../data/db.js';
import { state } from '../data/state.js';
import { busy, h, sheet, toast } from '../ui/ui.js';

const ALERTS = [
  ['alert_evening', 'Evening reminder when nothing is logged'],
  ['alert_limits', 'A wallet or label reaches 80% or passes its limit'],
  ['alert_supplies', 'Supplies are due'],
  ['alert_weekly', 'Weekly report on Sunday'],
  ['alert_check', 'What is left to check, and the cash check on Sunday'],
  ['alert_budget', 'Set the next month’s budget'],
];

// Three ways to connect, because the link alone fails where Telegram isn't
// installed or t.me is blocked. All of them send the same one-time code.
function connectBox(code) {
  const command = `/start ${code}`;
  const address = `tg://resolve?domain=${TELEGRAM_BOT}&start=${code}`;
  const link = (href, text, main) =>
    h(
      'a',
      {
        class: `button${main ? ' main' : ''}`,
        href,
        target: href.startsWith('tg:') ? null : '_blank',
        rel: 'noopener',
      },
      text,
    );
  const text = h('input', {
    readOnly: true,
    value: command,
    'aria-label': 'Message to send',
    onclick: (e) => e.target.select(),
  });
  const copy = async (e) => {
    const button = e.currentTarget;
    try {
      await navigator.clipboard.writeText(command);
      button.textContent = 'Copied';
    } catch {
      text.select();
      toast('Select the message and copy it.');
    }
  };
  return h(
    'div',
    { class: 'block' },
    h(
      'p',
      {},
      'Connect Telegram to get alerts, and to log spending by sending a message such as “45k lunch”.',
    ),
    link(address, 'Open the Telegram app', true),
    link(
      `https://web.telegram.org/a/#?tgaddr=${encodeURIComponent(address)}`,
      'Open Telegram in the browser',
    ),
    h('p', { class: 'hint' }, 'Then tap Start in the chat.'),
    h('p', {}, h('b', {}, 'Nothing opened, or no Start button?')),
    h('p', {}, 'In Telegram, search for ', h('b', {}, `@${TELEGRAM_BOT}`), ' and send it this message:'),
    h('div', { class: 'row' }, text, h('button', { type: 'button', onclick: copy }, 'Copy')),
    h(
      'p',
      { class: 'hint', role: 'status' },
      'Waiting for Telegram. This page updates by itself. The message works once, for 15 minutes.',
    ),
  );
}

// Notices the connection while Telegram is open beside this page.
let watching;

function watchTelegram() {
  clearInterval(watching);
  const dialog = document.querySelector('#sheet');
  const box = dialog.lastChild;
  const until = Date.now() + 15 * 60000;
  watching = setInterval(async () => {
    if (!dialog.open || !box.isConnected || Date.now() > until) {
      clearInterval(watching);
      return;
    }
    const linked = await db.telegramAccount().catch(() => null);
    if (!linked || !box.isConnected) return;
    clearInterval(watching);
    await busy(null, alertsSheet);
    toast('Telegram is connected.');
  }, 3000);
}

export async function alertsSheet() {
  const linked = await db.telegramAccount();
  // The code is ready before the tap, because phones block links that open late.
  const code = linked ? null : await db.telegramCode();
  sheet(
    'Alerts',
    linked
      ? h(
          'div',
          { class: 'block' },
          h('p', {}, `Telegram is connected. Send spending to @${TELEGRAM_BOT}, such as “45k lunch”.`),
          h(
            'div',
            { class: 'row' },
            h(
              'a',
              {
                class: 'button grow',
                href: `https://t.me/${TELEGRAM_BOT}`,
                target: '_blank',
                rel: 'noopener',
              },
              'Open Telegram',
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'danger',
                onclick: (e) =>
                  busy(e.currentTarget, async () => {
                    await db.disconnectTelegram();
                    await alertsSheet();
                  }),
              },
              'Disconnect',
            ),
          ),
        )
      : connectBox(code),
    h(
      'fieldset',
      {},
      h('legend', {}, 'Send me'),
      ALERTS.map(([key, name]) =>
        h(
          'label',
          { class: 'check' },
          h('input', {
            type: 'checkbox',
            checked: state.settings[key] ?? true,
            onchange: (e) => {
              const box = e.target;
              busy(box, async () => {
                try {
                  state.settings = await db.saveSettings({ [key]: box.checked });
                } catch (error) {
                  box.checked = !box.checked;
                  throw error;
                }
              });
            },
          }),
          name,
        ),
      ),
      h(
        'p',
        { class: 'hint' },
        'The reminder, supplies and weekly report arrive at 20:00, Vietnam time. What is left to check comes at 22:00, only when there is something. The budget is asked at 22:00 on the last day of the month, and for up to 3 more evenings until you set it.',
      ),
    ),
  );
  document.querySelector('#sheet').dataset.waiting = linked ? '' : 'telegram';
  if (!linked) watchTelegram();
}
