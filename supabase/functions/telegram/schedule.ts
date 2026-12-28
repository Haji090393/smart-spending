// The messages that the database schedule asks for.
import { budgetMessage, eveningMessage } from '../../../public/js/shared/alerts.js';
import { addMonths } from '../../../public/js/shared/dates.js';
import { budgetDue } from '../../../public/js/shared/plan.js';
import { ask, db, everything, mine, planOf, spendings, vietnamDay } from './database.ts';
import { nightMessage } from './review.ts';
import { APP, say, sayAgain } from './telegram.ts';

export async function evening() {
  const today = vietnamDay(new Date());
  const accounts = await ask(
    db
      .from('telegram_accounts')
      .select('user_id,chat_id')
      .or(`last_evening.is.null,last_evening.lt.${today}`)
      .limit(1000),
  );
  let sent = 0;
  for (const { user_id, chat_id } of accounts) {
    try {
      const all = await everything(user_id, today);
      const text = eveningMessage({
        ...all,
        today,
        loggedToday: (r: { created_at: string }) => vietnamDay(new Date(r.created_at)) === today,
      });
      if (text) {
        const result = await say(chat_id, text);
        // The person blocked the bot: stop writing to them.
        if (result.error_code === 403) {
          await ask(db.from('telegram_accounts').delete().eq('user_id', user_id));
          continue;
        }
        if (!result.ok) continue;
        sent += 1;
      }
      await ask(db.from('telegram_accounts').update({ last_evening: today }).eq('user_id', user_id));
    } catch (error) {
      console.error('evening', error);
    }
  }
  return { accounts: accounts.length, sent };
}

// One message at 22:00, with only what needs the person. The question about
// the next month's budget comes after it.
export async function night() {
  const today = vietnamDay(new Date());
  const accounts = await ask(
    db
      .from('telegram_accounts')
      .select('user_id,chat_id')
      .or(`last_night.is.null,last_night.lt.${today}`)
      .limit(1000),
  );
  let sent = 0;
  for (const { user_id, chat_id } of accounts) {
    try {
      const settings = await ask(mine('settings', user_id).maybeSingle());
      const { text, buttons } =
        settings?.alert_check === false ? { text: '', buttons: [] } : await nightMessage(user_id, today);
      if (text) {
        const result = await sayAgain(chat_id, text, buttons);
        if (result.error_code === 403) {
          await ask(db.from('telegram_accounts').delete().eq('user_id', user_id));
          continue;
        }
        if (!result.ok) continue;
        sent += 1;
      }
      await ask(db.from('telegram_accounts').update({ last_night: today }).eq('user_id', user_id));
    } catch (error) {
      console.error('night', error);
    }
  }
  return { accounts: accounts.length, sent, budget: await budget() };
}

// Asks for the next month's budget, on the last day of a month and, while there
// is no answer, on the first three days of the next.
export async function budget() {
  const today = vietnamDay(new Date());
  const accounts = await ask(
    db
      .from('telegram_accounts')
      .select('user_id,chat_id')
      .or(`last_budget.is.null,last_budget.lt.${today}`)
      .limit(1000),
  );
  let sent = 0;
  for (const { user_id, chat_id } of accounts) {
    try {
      const [data, settings] = await Promise.all([
        planOf(user_id),
        ask(mine('settings', user_id).maybeSingle()),
      ]);
      const due = budgetDue(data, data.budgets, today);
      if (!due || settings?.alert_budget === false) continue;
      const text = budgetMessage({
        rows: await spendings(user_id, addMonths(due.month, -1)),
        data,
        budgets: data.budgets,
        today,
      });
      if (!text) continue;
      const result = await sayAgain(chat_id, text, [
        [{ text: 'Keep the same budget', callback_data: `budget:keep:${due.month}` }],
        [{ text: 'Change it in the app', url: `${APP}/#budget` }],
      ]);
      if (result.error_code === 403) {
        await ask(db.from('telegram_accounts').delete().eq('user_id', user_id));
        continue;
      }
      if (!result.ok) continue;
      sent += 1;
      await ask(db.from('telegram_accounts').update({ last_budget: today }).eq('user_id', user_id));
    } catch (error) {
      console.error('budget', error);
    }
  }
  return { accounts: accounts.length, sent };
}
