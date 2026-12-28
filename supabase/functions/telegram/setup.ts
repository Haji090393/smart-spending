// Tells Telegram about this bot, and asks how its deliveries go.
import { env, telegram, webhookSecret } from './telegram.ts';

export async function setup() {
  const me = await telegram('getMe', {});
  const hook = await telegram('setWebhook', {
    url: `${env('SUPABASE_URL')}/functions/v1/telegram`,
    secret_token: await webhookSecret(),
    allowed_updates: ['message', 'callback_query'],
  });
  await telegram('setMyCommands', {
    commands: [
      { command: 'today', description: "Today's spending" },
      { command: 'week', description: 'This week' },
      { command: 'money', description: 'Money in and out' },
      { command: 'check', description: 'What still needs you' },
      { command: 'owed', description: 'What friends still pay back' },
      { command: 'auto', description: 'Log payments from iPhone notifications' },
      { command: 'help', description: 'How to log spending' },
    ],
  });
  return {
    bot: me.result?.username ?? null,
    ok: Boolean(me.ok && hook.ok),
    problem: me.description ?? (hook.ok ? undefined : hook.description),
  };
}

export async function status() {
  const [me, hook] = await Promise.all([telegram('getMe', {}), telegram('getWebhookInfo', {})]);
  const { url, pending_update_count, last_error_date, last_error_message, allowed_updates } =
    hook.result ?? {};
  return {
    bot: me.result?.username ?? null,
    url,
    pending_update_count,
    last_error_date,
    last_error_message,
    allowed_updates,
    problem: me.description ?? hook.description,
  };
}
