// Starts the app: signing in, the five screens, and moving between them.
import * as db from './data/db.js';
import { app, loadLists, loadSpending, refresh, reset, state } from './data/state.js';
import { useNewVersion } from './data/updates.js';
import { budgetView } from './screens/budget.js';
import { moneyInView } from './screens/money-in.js';
import { checkList } from './screens/money-list.js';
import { moneyOutView } from './screens/money-out.js';
import { openPlan } from './screens/month-plan.js';
import { beginSetup } from './screens/setup-draft.js';
import { setupView } from './screens/setup.js';
import { authView } from './screens/sign-in.js';
import { suppliesView } from './screens/supplies.js';
import { reportView } from './screens/report.js';
import { monthStart, today, weekStart } from './shared/dates.js';
import { budgetDue } from './shared/plan.js';
import { alertsSheet } from './sheets/alerts.js';
import { busy, explain, h } from './ui/ui.js';

const view = document.querySelector('#view');

const tabs = document.querySelector('#tabs');

let recovering = false; // a password reset link was opened

async function start(user) {
  reset(user);
  view.replaceChildren(h('p', { class: 'empty' }, 'Loading…'));
  try {
    const [settings] = await Promise.all([db.loadSettings(), loadLists(), loadSpending()]);
    state.settings = settings ?? {};
    // A new account starts with the setup, and an unfinished one goes on.
    if (settings?.setup?.step) state.setup = settings.setup;
    else if (!settings) {
      beginSetup();
      state.settings = await db.saveSettings({ setup: state.setup });
    }
    // The reminder in Telegram opens the new month's budget.
    const due =
      window.location.hash === '#budget' && !state.setup && budgetDue(state, state.budgets, today());
    if (window.location.hash === '#budget') {
      state.tab = 'budget';
      window.history.replaceState(null, '', '/');
    }
    if (due) await openPlan(due.month);
    else render();
  } catch (error) {
    console.error(error);
    view.replaceChildren(
      h(
        'div',
        { class: 'empty' },
        h('p', {}, explain(error)),
        h('button', { type: 'button', onclick: () => start(user) }, 'Try again'),
      ),
    );
  }
}

const VIEWS = {
  out: ['Money out', moneyOutView],
  in: ['Money in', moneyInView],
  budget: ['Budget', budgetView],
  report: ['Report', reportView],
  supplies: ['Supplies', suppliesView],
};

function go(tab) {
  Object.assign(state, { tab, wallet: null, plan: null });
  render();
  window.scrollTo(0, 0);
}

function render() {
  if (recovering || !state.user) return;
  const setup = Boolean(state.setup);
  tabs.hidden = setup;
  document.body.classList.toggle('welcoming', state.setup?.step === 'welcome');
  document.body.classList.toggle('setting', setup);
  const toDo = setup ? 0 : checkList().length;
  tabs.replaceChildren(
    ...Object.entries(VIEWS).map(([id, [name]]) =>
      h(
        'button',
        { type: 'button', 'aria-current': id === state.tab ? 'page' : null, onclick: () => go(id) },
        name,
        id === 'out' && toDo > 0 && h('i', { class: 'count number', 'aria-hidden': 'true' }, toDo),
      ),
    ),
  );
  view.replaceChildren(...(setup ? setupView() : VIEWS[state.tab][1]()).flat(4).filter(Boolean));
}

const signedIn = (user) => {
  recovering = false;
  return start(user);
};

Object.assign(app, { render, go, signedIn, alerts: alertsSheet });

// Supabase asks that its calls are not awaited inside this callback.
db.auth.onAuthStateChange((event, session) => {
  setTimeout(() => {
    if (event === 'PASSWORD_RECOVERY') {
      recovering = true;
      authView('recover');
    }
    if (recovering) return;
    if (!session) {
      reset();
      authView();
      return;
    }
    if (state.user?.id !== session.user.id) start(session.user);
  });
});

const typing = () =>
  [...view.querySelectorAll('input:not([type=file]), textarea')].some((i) => i.value !== i.defaultValue);

// Catches up when the app is shown again, which can be days later.
let shownOn = today();

document.addEventListener('visibilitychange', () => {
  const dialog = document.querySelector('#sheet');
  if (document.hidden || !state.user) return;
  if (dialog.open) {
    if (dialog.dataset.waiting === 'telegram')
      busy(null, async () => {
        if (await db.telegramAccount()) await alertsSheet();
      });
    return;
  }
  if (state.setup || typing()) return; // would clear what is being typed
  if (useNewVersion()) return;
  // Spending may have been added in Telegram meanwhile.
  if (shownOn !== today())
    Object.assign(state, {
      month: monthStart(today()),
      reviewMonth: monthStart(today()),
      week: weekStart(today()),
    });
  shownOn = today();
  busy(null, async () => {
    await loadLists();
    await refresh();
  });
});
