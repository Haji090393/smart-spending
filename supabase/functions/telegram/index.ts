// The Telegram bot. Routes:
//   /telegram          messages from Telegram
//   /telegram/evening  the daily message, called by the database schedule
//   /telegram/night    what is left to check, cash and next month's budget, at 22:00
//   /telegram/setup    tells Telegram where to send messages; run once
//   /telegram/status   what Telegram says about its deliveries to this bot
//   /telegram/payment  a payment notification, sent by the person's phone
import { ask, db } from './database.ts';
import { receive } from './messages.ts';
import { payment } from './payments.ts';
import { budget, evening, night } from './schedule.ts';
import { setup, status } from './setup.ts';
import { say, TOKEN, webhookSecret } from './telegram.ts';

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response('Not found', { status: 404 });
  if (!TOKEN) return Response.json({ ok: false, problem: 'TELEGRAM_BOT_TOKEN is not set' }, { status: 503 });
  const route = new URL(request.url).pathname.split('/').filter(Boolean).at(-1);
  if (
    route === 'evening' ||
    route === 'night' ||
    route === 'budget' ||
    route === 'setup' ||
    route === 'status'
  ) {
    const allowed = await ask(
      db.rpc('is_cron_secret', { candidate: request.headers.get('x-cron-secret') ?? '' }),
    );
    if (!allowed) return new Response('Forbidden', { status: 403 });
    return Response.json(await { evening, night, budget, setup, status }[route]());
  }
  if (route === 'payment') return payment(await request.json().catch(() => null));
  if (request.headers.get('x-telegram-bot-api-secret-token') !== (await webhookSecret()))
    return new Response('Forbidden', { status: 403 });
  const update = await request.json();
  try {
    await receive(update);
  } catch (error) {
    console.error(error);
    const chat = update.message?.chat.id;
    if (chat) await say(chat, 'Something went wrong, and this was not saved. Please try again.');
  }
  // Any other answer would make Telegram send the message again.
  return new Response('ok');
});
