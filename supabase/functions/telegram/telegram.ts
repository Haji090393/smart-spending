// The settings of the bot, and the calls it makes to Telegram.

export const env = (name: string) => Deno.env.get(name) ?? '';

export const TOKEN = env('TELEGRAM_BOT_TOKEN');

const API = env('TELEGRAM_API') || 'https://api.telegram.org';

export const APP = 'https://smart-spending-ten.vercel.app';

export async function sha256(text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Always the same id for the same text, so that nothing is saved twice.
export async function idFrom(text: string) {
  const hash = await sha256(text);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export const webhookSecret = () => sha256(`${TOKEN}:webhook`);

export async function telegram(method: string, body: unknown) {
  const response = await fetch(`${API}/bot${TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!result.ok) console.error(method, result.error_code, result.description);
  return result;
}

export const say = (chat_id: number, text: string, buttons?: unknown[][]) =>
  telegram('sendMessage', {
    chat_id,
    text,
    link_preview_options: { is_disabled: true },
    ...(buttons && { reply_markup: { inline_keyboard: buttons } }),
  });

// Tries again when Telegram is busy or can't be reached.
export async function sayAgain(chat: number, text: string, buttons?: unknown[][]) {
  for (let attempt = 1; ; attempt += 1) {
    const result = await say(chat, text, buttons).catch((error) => ({
      ok: false,
      error_code: 0,
      description: String(error?.name),
    }));
    // Any other refusal, such as a blocked bot, would be the same next time.
    if (
      result.ok ||
      attempt === 3 ||
      (result.error_code && result.error_code !== 429 && result.error_code < 500)
    )
      return result;
    await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
  }
}
