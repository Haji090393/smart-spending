// Every payment scenario, from the phone's notification to the Money page:
// the real bot, database rules and page, with a stand-in for Telegram.
// Usage: setup.sh <folder>, then node e2e/payments.e2e.mjs <folder>
// All names, accounts and amounts here are made up.
import http from 'node:http';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { balancesOf, moneyList } from '../public/js/shared/payments.js';
import { TEMPLATES } from '../public/js/shared/templates.js';

const LAB = process.argv[2];
const REPO = fileURLToPath(new URL('..', import.meta.url));
const SECRET = 'x'.repeat(40);
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = (claims) => { const head = `${part({ alg: 'HS256', typ: 'JWT' })}.${part(claims)}`; return `${head}.${crypto.createHmac('sha256', SECRET).update(head).digest('base64url')}`; };
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const sql = (query) => execFileSync('psql', ['-h', '/tmp', '-p', '5544', '-U', 'postgres', '-d', 'lab', '-Atqc', query]).toString().trim();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const vietnamDay = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(date);
const GAP_WAIT = 400;
const CLOCK = `${LAB}/clock`;
// Moves the bot's clock to this moment, or back to the real time.
const botClock = (at) => writeFileSync(CLOCK, String(at ? Date.parse(at) - Date.now() : 0));
botClock();

// ---------- Stand-ins ----------
const sent = []; // what the bot sent to Telegram
let nextMessage = 100;
let telegramFails = 0;
let databaseFails = false;
const server = http.createServer((request, response) => {
  const chunks = [];
  request.on('data', (c) => chunks.push(c)).on('end', () => {
    const body = Buffer.concat(chunks);
    if (request.url.startsWith('/bot')) {
      response.setHeader('content-type', 'application/json');
      if (telegramFails > 0) { telegramFails -= 1; return response.end('{"ok":false,"error_code":429,"description":"busy"}'); }
      const message = { method: request.url.split('/').pop(), ...JSON.parse(body) };
      message.message_id ??= nextMessage += 1;
      sent.push(message);
      return response.end(JSON.stringify({ ok: true, result: { message_id: message.message_id } }));
    }
    if (databaseFails && request.url.includes('/rpc/log_payment')) { response.writeHead(500, { 'content-type': 'application/json' }); return response.end('{"message":"down"}'); }
    const proxy = http.request({ port: 3001, path: request.url.replace('/rest/v1', ''), method: request.method, headers: request.headers }, (r) => { response.writeHead(r.statusCode, r.headers); r.pipe(response); });
    proxy.on('error', () => { response.writeHead(502); response.end(); });
    return proxy.end(body);
  });
}).listen(3002);
let logs = '';
const run = (command, args, env, cwd = LAB) => {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {}); child.stderr.on('data', (d) => { logs += d; });
  return child;
};
const children = [
  run('./postgrest', [], { PGRST_DB_URI: 'postgres://postgres@127.0.0.1:5544/lab', PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: '3001' }),
  run('./node_modules/.bin/deno', ['run', '-A', '--no-lock', '--node-modules-dir=none', `${REPO}e2e/bot.mjs`], { CLOCK, GAP_WAIT_MS: String(GAP_WAIT), TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_API: 'http://127.0.0.1:3002', SUPABASE_URL: 'http://127.0.0.1:3002', SUPABASE_SERVICE_ROLE_KEY: sign({ role: 'service_role' }) }),
  run('node', ['scripts/serve.mjs'], { SUPABASE_URL: 'http://127.0.0.1:3002', SUPABASE_KEY: 'anon', PORT: '4173' }, REPO),
];
const BOT = 'http://127.0.0.1:8000/telegram';

// ---------- One made-up person per scenario ----------
let people = 0;
let lastUpdate = 0;
const plainMoney = (n) => Math.abs(n).toLocaleString('en-US');
function person() {
  people += 1;
  const n = people;
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  let key = sha(`key ${n}`).slice(0, 48);
  sql(`insert into auth.users values ('${id}'); insert into telegram_accounts (user_id, chat_id) values ('${id}', ${n});
    insert into settings (user_id) values ('${id}'); insert into payment_keys (user_id, key_hash, used_at) values ('${id}', '${sha(key)}', now());
    insert into objectives (user_id, kind, position) values ('${id}', 'personal', 0), ('${id}', 'business', 1);
    insert into wallets (user_id, objective_id, name) select '${id}', id, 'Essentials' from objectives where user_id = '${id}' and kind = 'personal';
    insert into wallets (user_id, objective_id, name) select '${id}', id, 'Operations' from objectives where user_id = '${id}' and kind = 'business';
    insert into labels (user_id, wallet_id, name) select '${id}', id, l from wallets, unnest(array['Eating out', 'Transport']) l where user_id = '${id}' and name = 'Essentials';
    insert into labels (user_id, wallet_id, name) select '${id}', id, 'Meals' from wallets where user_id = '${id}' and name = 'Operations'`);
  const telegram = (update) => fetch(BOT, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': sha('T:webhook') }, body: JSON.stringify(update) });
  const me = {
    id, n,
    setKey(value) { key = value; },
    // Everything the bot wrote to this person since the last call.
    read() { const mine = sent.filter((m) => m.chat_id === n && !m.seen); mine.forEach((m) => { m.seen = true; }); return mine; },
    async notify(app, title, text, extra = {}) {
      const response = await fetch(`${BOT}/payment`, { method: 'POST', body: JSON.stringify({ key, app, title, text, ...extra }) });
      return response.status;
    },
    tcb: (amount, balance, note = 'x', account = '19000000001234') => me.notify('Techcombank', `${amount < 0 ? '-' : '+'} VND ${plainMoney(amount)}`, `Tài khoản: ${account}\nSố dư: VND ${plainMoney(balance)}\n${note}`),
    msb: (amount, balance, note = 'x') => me.notify('MSB', 'MSB', `TK 0123xxx789 ${amount < 0 ? '-' : '+'}${plainMoney(amount)}VND luc 12:05. So du ${plainMoney(balance)}VND. ND: ${note}`),
    grab: (amount) => me.notify('Grab', 'Your GrabFood order has been confirmed', `VND ${plainMoney(amount).replaceAll(',', '.')} has been charged to your card 1111.`),
    say: (text) => telegram({ message: { message_id: lastUpdate += 1, chat: { id: n, type: 'private' }, text } }),
    // Presses the newest button with this text.
    async press(text) {
      const message = sent.findLast((m) => m.chat_id === n && m.reply_markup?.inline_keyboard.flat().some((b) => b.text === text));
      assert.ok(message, `no button “${text}”`);
      const { callback_data } = message.reply_markup.inline_keyboard.flat().find((b) => b.text === text);
      await telegram({ callback_query: { id: 'q', data: callback_data, message: { message_id: message.message_id, chat: { id: n, type: 'private' } } } });
    },
    // Moves everything so far into the past.
    age: (time) => sql(`update payments set created_at = created_at - interval '${time}', placed_at = placed_at - interval '${time}' where user_id = '${id}'; update spendings set created_at = created_at - interval '${time}' where user_id = '${id}'`),
    spending: () => sql(`select string_agg(amount || ' ' || note, ', ' order by created_at, amount) from spendings where user_id = '${id}'`),
    async get(path) { const r = await fetch(`http://127.0.0.1:3001/${path}`, { headers: { authorization: `Bearer ${sign({ role: 'authenticated', sub: id })}` } }); return [r.status, await r.json()]; },
    // The Money page's own list, read with this person's rights.
    async money() {
      const [[, movements], [, rows]] = await Promise.all([me.get('movements?order=placed_at'), me.get('spendings')]);
      const list = moneyList(movements, rows, (at) => vietnamDay(new Date(at)));
      return { in: list.in, out: list.out, check: list.rows.filter((r) => r.check).map((r) => `${r.name} ${r.amount}`), rows: list.rows };
    },
  };
  return me;
}
const texts = (messages) => messages.map((m) => m.text).filter(Boolean).join('\n---\n');

const scenarios = [];
const group = (title, list) => Object.entries(list).forEach(([name, test]) => scenarios.push({ title, name, test }));

group('One payment', {
  'A Techcombank payment is saved, shown and linked': async (p) => {
    await p.tcb(-45000, 955000, 'an trua'); assert.match(texts(p.read()), /✅ 45\.000đ · an trua[\s\S]*Số dư/);
    assert.equal(p.spending(), '45000 an trua'); const m = await p.money(); assert.deepEqual([m.in, m.out, m.check], [0, 45000, []]); assert.deepEqual([m.rows[0].apps, m.rows[0].status], [['Techcombank'], '']);
  },
  'A Grab payment on its own is saved': async (p) => { await p.grab(45000); assert.equal(p.spending(), '45000 GrabFood'); },
  'An MSB payment is saved': async (p) => { await p.msb(-45000, 955000, 'an trua'); assert.equal(p.spending(), '45000 an trua'); },
  'A Be ride whose text can’t be read is shown, not saved': async (p) => { await p.notify('Be', 'Chuyến đi hoàn tất', 'Tổng cộng 52.000đ'); assert.match(texts(p.read()), /can't read[\s\S]*52\.000đ/); assert.equal(p.spending(), ''); },
  'Changing the label keeps the link, and is remembered': async (p) => {
    await p.tcb(-45000, 955000, 'zzz'); await p.press('Eating out'); let m = await p.money(); assert.deepEqual([m.out, m.check], [45000, []]);
    await p.tcb(-45000, 910000, 'zzz'); assert.match(texts(p.read()), /Essentials · Eating out[\s\S]*Số dư: VND 910,000|Số dư: VND 910,000/);
    assert.equal(sql(`select count(*) from spendings where user_id='${p.id}' and label_id is not null`), '2');
  },
  'A new amount in the app is shown beside the bank’s amount': async (p) => {
    await p.tcb(-90000, 910000, 'an toi'); sql(`update spendings set amount = 45000 where user_id='${p.id}'`);
    const m = await p.money(); assert.equal(m.rows[0].status, 'Techcombank says 90.000đ'); assert.equal(m.out, 45000);
  },
  'Undo removes the spending but keeps the bank record': async (p) => {
    await p.tcb(-45000, 955000, 'an trua'); await p.press('Undo'); assert.equal(p.spending(), '');
    const m = await p.money(); assert.equal(m.out, 0); assert.equal(m.rows[0].status, 'Removed from your spending'); assert.deepEqual(m.check, []);
  },
});

group('One payment, two apps', {
  'Techcombank first, then Grab: counted once, with Grab’s description': async (p) => {
    await p.tcb(-45000, 955000, 'THANH TOAN QUA MOCA'); await p.grab(45000); assert.equal(p.spending(), '45000 GrabFood');
    const m = await p.money(); assert.deepEqual([m.out, m.check, m.rows.length, m.rows[0].apps], [45000, [], 1, ['Techcombank', 'Grab']]);
  },
  'Grab first, then Techcombank: counted once': async (p) => { await p.grab(45000); await p.tcb(-45000, 955000, 'THANH TOAN QUA MOCA'); assert.equal(p.spending(), '45000 GrabFood'); assert.equal((await p.money()).out, 45000); },
  'Both at the same moment: counted once': async (p) => { await Promise.all([p.grab(45000), p.tcb(-45000, 955000, 'THANH TOAN QUA MOCA')]); assert.equal(p.spending(), '45000 GrabFood'); },
  'Two equal orders, mixed up: counted twice, not four times': async (p) => {
    await p.tcb(-45000, 955000, 'THANH TOAN QUA MOCA'); await p.tcb(-45000, 910000, 'THANH TOAN QUA MOCA'); await p.grab(45000); await p.notify('Grab', 'Your GrabFood order has been confirmed', 'VND 45.000 has been charged to your card 1111. Order 2');
    assert.equal(p.spending(), '45000 GrabFood, 45000 GrabFood'); assert.equal((await p.money()).out, 90000);
  },
  'Neither names the other, answer Yes: counted twice': async (p) => {
    await p.tcb(-45000, 955000, 'QR COM TAM'); await p.grab(45000); assert.match(texts(p.read()), /already showed the same amount/);
    assert.deepEqual((await p.money()).check, ['GrabFood 45000']); await p.press('Yes, save it'); const m = await p.money(); assert.deepEqual([m.out, m.check], [90000, []]);
  },
  'Neither names the other, answer No: counted once': async (p) => { await p.tcb(-45000, 955000, 'QR COM TAM'); await p.grab(45000); await p.press('No'); assert.equal(p.spending(), '45000 QR COM TAM'); const m = await p.money(); assert.deepEqual([m.out, m.check], [45000, []]); },
  'The second app is 30 minutes late: the bot asks': async (p) => { await p.tcb(-45000, 955000, 'THANH TOAN QUA MOCA'); p.age('30 minutes'); await p.grab(45000); assert.match(texts(p.read()), /same amount/); assert.equal(p.spending(), '45000 Grab'); },
  'Another equal order hours later, seen by both apps: counted again': async (p) => {
    await p.tcb(-45000, 955000, 'THANH TOAN QUA MOCA'); await p.grab(45000); p.age('2 hours'); await p.tcb(-45000, 910000, 'THANH TOAN QUA MOCA'); await p.grab(45000);
    assert.equal(p.spending(), '45000 GrabFood, 45000 GrabFood');
  },
  'Removed, then the second app arrives: stays removed': async (p) => { await p.tcb(-45000, 955000, 'THANH TOAN QUA MOCA'); await p.press('Undo'); await p.grab(45000); assert.equal(p.spending(), ''); assert.equal((await p.money()).out, 0); },
  'Label changed before Grab arrives: the choice stays': async (p) => {
    await p.tcb(-45000, 955000, 'THANH TOAN QUA MOCA'); await p.press('Change label'); await p.press('Eating out'); await p.grab(45000);
    assert.equal(sql(`select l.name from spendings s join labels l on l.id = s.label_id where s.user_id='${p.id}'`), 'Eating out');
  },
});

group('Typed by hand as well', {
  'Typed first, then the notification, answer No: counted once': async (p) => { await p.say('45k lunch'); await p.tcb(-45000, 955000, 'QR COM TAM'); assert.match(texts(p.read()), /logged the same amount/); await p.press('No'); assert.equal(p.spending(), '45000 lunch'); const m = await p.money(); assert.deepEqual([m.out, m.check, m.rows.length], [45000, [], 1]); },
  'Typed first, then the notification, answer Yes: counted twice': async (p) => { await p.say('45k lunch'); await p.tcb(-45000, 955000, 'QR COM TAM'); await p.press('Yes, save it'); const m = await p.money(); assert.deepEqual([m.out, m.check], [90000, []]); },
  'Notification first, then typed in Telegram: the bot offers to join them': async (p) => {
    await p.tcb(-45000, 955000, 'QR COM TAM'); await p.say('45k lunch'); assert.match(texts(p.read()), /same amount/);
    await p.press('Same payment'); assert.equal(p.spending(), '45000 lunch'); const m = await p.money(); assert.deepEqual([m.out, m.check, m.rows.length], [45000, [], 1]);
  },
  'Notification first, then typed in the app: To check shows it': async (p) => {
    await p.tcb(-45000, 955000, 'QR COM TAM'); await wait(20); sql(`insert into spendings (user_id, amount, note, spent_on, source) values ('${p.id}', 45000, 'lunch', '${vietnamDay(new Date())}', 'quick')`);
    assert.deepEqual((await p.money()).check, ['lunch 45000']);
  },
  'Notification first, then typed, answer Keep both: counted twice': async (p) => { await p.tcb(-45000, 955000, 'QR COM TAM'); await p.say('45k lunch'); await p.press('Keep both'); const m = await p.money(); assert.deepEqual([m.out, m.check], [90000, []]); },
  'Seen by two apps, then typed: joined into one': async (p) => { await p.tcb(-45000, 955000, 'THANH TOAN QUA MOCA'); await p.grab(45000); await p.say('45k lunch'); await p.press('Same payment'); await p.press('Same payment'); assert.equal(p.spending(), '45000 lunch'); assert.equal((await p.money()).rows.length, 1); },
  'Cash typed by hand with another amount: just listed': async (p) => { await p.tcb(-45000, 955000, 'QR COM TAM'); await p.say('20k banh mi'); const m = await p.money(); assert.deepEqual([m.out, m.check], [65000, []]); assert.doesNotMatch(texts(p.read()), /same amount/); },
});

group('Money in', {
  'Money in is listed, never spending': async (p) => { await p.tcb(500000, 1500000, 'NGUYEN VAN A chuyen tien'); assert.match(texts(p.read()), /500\.000đ came into Techcombank/); assert.equal(p.spending(), ''); const m = await p.money(); assert.deepEqual([m.in, m.out, m.check], [500000, 0, []]); },
  'The same amount without a word about a refund: one tap': async (p) => { await p.tcb(-45000, 955000, 'QR COM TAM'); await p.tcb(45000, 1000000, 'com tam ck lai'); assert.match(texts(p.read()), /same amount as/); assert.equal((await p.money()).in, 45000); await p.press('Refund for it'); const m = await p.money(); assert.deepEqual([m.in, m.out, m.check], [0, 0, []]); await p.press('Undo'); assert.equal((await p.money()).out, 45000); await p.press('It is money in'); assert.equal((await p.money()).in, 45000); },
  'A refund for something that isn’t listed is not money in': async (p) => { await p.tcb(45000, 1045000, 'HOAN TIEN DON HANG DA HUY'); let m = await p.money(); assert.deepEqual([m.in, m.check], [0, ['HOAN TIEN DON HANG DA HUY 45000']]); await p.say('/check'); assert.match(texts(p.read()), /Refund for which spending/); await p.press('It isn’t listed here'); m = await p.money(); assert.deepEqual([m.in, m.check], [0, []]); },
  'A MoMo top-up asks first, and the payment from MoMo is counted once': async (p) => { await p.tcb(-300000, 700000, 'NAP TIEN VAO VI MOMO'); assert.match(texts(p.read()), /e-wallet/); await p.press('No'); await p.notify('MoMo', 'Thanh toán thành công', 'Bạn đã thanh toán 60.000đ cho QUAN AN'); assert.equal(p.spending(), '60000 MoMo'); assert.deepEqual((await p.money()).check, []); },
});

const isTransfer = async (p, name = 'Techcombank to MSB') => { assert.equal(p.spending(), ''); const m = await p.money(); assert.deepEqual([m.in, m.out, m.check, m.rows.map((r) => [r.type, r.name])], [0, 0, [], [['transfer', name]]]); };
group('Transfers between own accounts', {
  'Out first, then in: neither spending nor money in': async (p) => { await p.tcb(-300000, 700000, 'chuyen tien'); await p.msb(300000, 800000, 'chuyen tien'); assert.match(texts(p.read()), /moved from Techcombank to MSB[\s\S]*Your own transfer, not counted/); await isTransfer(p); },
  'In first, then out': async (p) => { await p.msb(300000, 800000, 'chuyen tien'); await p.tcb(-300000, 700000, 'chuyen tien'); assert.match(texts(p.read()), /moved from Techcombank to MSB/); await isTransfer(p); },
  'Both at the same moment, from MSB': async (p) => { await Promise.all([p.msb(-300000, 800000, 'ck'), p.tcb(300000, 1300000, 'ck')]); await isTransfer(p, 'MSB to Techcombank'); },
  'An older spending of the same amount doesn’t confuse it': async (p) => { await p.say('5k coffee'); p.age('5 hours'); await p.msb(5000, 105000, 'Test'); await p.tcb(-5000, 95000, 'Test'); assert.equal(p.spending(), '5000 coffee'); assert.deepEqual([(await p.money()).in, (await p.money()).out], [0, 5000]); },
  'Only one side arrives, and names the other account': async (p) => { await p.msb(-1000, 500000, 'nuoc'); await p.press('Undo'); await p.tcb(-300000, 700000, 'CHUYEN DEN TK 9990001113789'); assert.match(texts(p.read()), /moved from Techcombank to your other account/); assert.equal(p.spending(), ''); await p.msb(300000, 800000, 'x'); assert.deepEqual((await p.money()).rows.filter((r) => r.type === 'transfer').map((r) => r.name), ['Techcombank to MSB']); },
  'Only one side arrives, with no hint: one tap': async (p) => { await p.tcb(-300000, 700000, 'NGUYEN VAN A chuyen tien'); await p.press('My own transfer'); await isTransfer(p, 'Techcombank to your account'); },
  'Only money in arrives, with no hint: one tap': async (p) => { await p.msb(300000, 800000, 'chuyen tien'); await p.press('My own transfer'); await isTransfer(p, 'Your account to MSB'); },
  'The other side comes 3 hours later: asked, then one tap': async (p) => { await p.tcb(-300000, 700000, 'chuyen tien'); p.age('3 hours'); await p.msb(300000, 800000, 'chuyen tien'); assert.match(texts(p.read()), /same amount the other way/); assert.equal(p.spending(), '300000 chuyen tien'); await p.press('My own transfer'); await isTransfer(p); },
  'Not a transfer after all: one tap brings both back': async (p) => { await p.tcb(-300000, 700000, 'tien nha'); await p.msb(300000, 800000, 'luong'); await p.press('Not a transfer'); await p.press('Not a transfer'); assert.equal(p.spending(), '300000 tien nha'); const m = await p.money(); assert.deepEqual([m.in, m.out], [300000, 300000]); },
  'Two transfers of the same amount': async (p) => { await p.tcb(-300000, 700000, 'a'); await p.msb(300000, 800000, 'a'); await p.tcb(-300000, 400000, 'b'); await p.msb(300000, 1100000, 'b'); assert.equal(p.spending(), ''); assert.equal((await p.money()).rows.length, 2); },
  'Between two accounts at one bank': async (p) => { await p.tcb(-300000, 700000, 'a'); await p.tcb(300000, 900000, 'a', '19000000005678'); await isTransfer(p, 'Techcombank to Techcombank'); },
  'What you have is the sum of the newest balances': async (p) => { await p.tcb(-300000, 700000, 'a'); await p.msb(300000, 800000, 'a'); await p.tcb(-50000, 650000, 'an'); const b = balancesOf((await p.get('balances'))[1]); assert.deepEqual([b.total, b.accounts.length], [1450000, 2]); },
  'Nobody can mark another person’s payment': async (p) => { const other = person(); await p.tcb(-300000, 700000, 'a'); const id = sql(`select id from payments where user_id = '${p.id}'`); await fetch('http://127.0.0.1:3001/rpc/mark_transfer', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${sign({ role: 'authenticated', sub: other.id })}` }, body: JSON.stringify({ p_id: id, p_on: true, p_user: p.id }) }); assert.equal(p.spending(), '300000 a'); assert.equal((await other.get('balances'))[1].length, 0); },
});

group('Missed, late and repeated notifications', {
  'A missed payment is noticed, and one tap saves it once': async (p) => {
    await p.tcb(-10000, 990000, 'a'); await p.tcb(-10000, 948000, 'b'); await wait(GAP_WAIT + 300); assert.match(texts(p.read()), /32\.000đ left Techcombank without/);
    assert.deepEqual((await p.money()).check, ['Missing 32000']); await p.press('Save it as spending'); await p.press('Save it as spending').catch(() => {}); const m = await p.money(); assert.deepEqual([m.out, m.check], [52000, []]); assert.match(p.spending(), /32000/);
  },
  'Missed money in is noticed': async (p) => { await p.tcb(-10000, 990000, 'a'); await p.tcb(-10000, 1080000, 'b'); await wait(GAP_WAIT + 300); assert.match(texts(p.read()), /100\.000đ came into/); assert.deepEqual((await p.money()).check, ['Missing 100000']); },
  'Late by minutes: the warning is withdrawn': async (p) => { await p.tcb(-10000, 990000, 'a'); await p.tcb(-10000, 948000, 'b'); await wait(GAP_WAIT + 300); await p.tcb(-32000, 958000, 'c'); assert.match(texts(p.read()), /arrived after all/); assert.deepEqual((await p.money()).check, []); },
  'Late, after it was saved by hand: one tap removes the extra one': async (p) => { await p.tcb(-10000, 990000, 'a'); await p.tcb(-10000, 948000, 'b'); await wait(GAP_WAIT + 300); await p.press('Save it as spending'); await p.tcb(-32000, 958000, 'c'); await p.press('Remove the extra one'); const m = await p.money(); assert.deepEqual([m.out, m.check], [52000, []]); },
  'Two missing and saved as one, then one arrives: only the rest stays': async (p) => { await p.tcb(-10000, 990000, 'a'); await p.tcb(-10000, 938000, 'd'); await wait(GAP_WAIT + 300); await p.press('Save it as spending'); await p.tcb(-32000, 958000, 'b'); assert.equal((await p.money()).check.length, 1); await p.press('Keep only the rest'); const m = await p.money(); assert.deepEqual([m.out, m.check], [62000, []]); },
  'Arriving in the wrong order: no warning': async (p) => { await p.tcb(-10000, 990000, 'a'); await p.tcb(-3000, 984000, 'd'); await p.tcb(-1000, 989000, 'b'); await p.tcb(-2000, 987000, 'c'); await wait(GAP_WAIT + 300); assert.doesNotMatch(texts(p.read()), /without a notification/); assert.deepEqual((await p.money()).check, []); },
  'Five at the same moment: all saved, no warning': async (p) => { await p.tcb(-1000, 999000, 'z'); await Promise.all([1, 2, 3, 4, 5].map((i) => p.tcb(-1000, 999000 - i * 1000, `n${i}`))); await wait(GAP_WAIT + 300); assert.equal((await p.money()).out, 6000); assert.doesNotMatch(texts(p.read()), /without a notification/); },
  'Every order that five notifications can arrive in, with a refund among them': async (p) => {
    const moves = [[-1000, 999000], [-7000, 992000], [7000, 999000], [-2000, 997000], [-3000, 994000]];
    const orders = (list) => (list.length < 2 ? [list] : list.flatMap((x, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest])));
    const wrong = sql(`create temp table bad (o text); do $$ declare o int[]; m bigint[] := '{${moves.map((m) => m[0])}}'; b bigint[] := '{${moves.map((m) => m[1])}}'; i int; begin
      foreach o slice 1 in array array[${orders([1, 2, 3, 4, 5]).map((o) => `[${o}]`)}] loop
        delete from public.payments where user_id = '${p.id}'; delete from public.spendings where user_id = '${p.id}';
        perform public.log_payment('${p.id}', 'techcombank', false, 500, 'f0', '{}', false, false, 'z', null, null, current_date, 1000000, '1234', true);
        foreach i in array o loop perform public.log_payment('${p.id}', 'techcombank', m[i] > 0, abs(m[i]), 'f' || i, '{}', false, false, 'n', null, null, current_date, b[i], '1234', true); end loop;
        if exists (select from public.payments where user_id = '${p.id}' and gap <> 0) or (select balance from public.payments where user_id = '${p.id}' order by placed_at desc limit 1) <> 994000 then insert into bad values (o::text); end if;
      end loop; end $$; select count(*) || ' ' || coalesce(min(o), '') from bad`);
    assert.equal(wrong, '0');
  },
  'The same notification sent twice: counted once': async (p) => { await p.tcb(-45000, 955000, 'a'); await p.tcb(-45000, 955000, 'a'); await p.grab(20000); await p.grab(20000); assert.equal((await p.money()).out, 65000); },
  'Two real payments with the same text: counted twice': async (p) => { await p.tcb(-5000, 995000, 'gui xe'); await p.tcb(-5000, 990000, 'gui xe'); assert.equal((await p.money()).out, 10000); },
  'Two accounts at one bank don’t disturb each other': async (p) => { await p.tcb(-5000, 995000, 'a'); await p.tcb(-5000, 95000, 'b', '19000000005678'); await p.tcb(-5000, 990000, 'c'); await wait(GAP_WAIT + 300); assert.doesNotMatch(texts(p.read()), /without/); },
  'Answered the next day: dated on the day it was paid': async (p) => { await p.tcb(-300000, 700000, 'NAP TIEN VAO VI MOMO'); p.age('1 day'); await p.press('Yes, save it'); assert.equal(sql(`select spent_on from spendings where user_id='${p.id}'`), vietnamDay(new Date(Date.now() - 864e5))); },
});

group('Notifications that are not payments', {
  'A login code is never shown or saved': async (p) => { await p.notify('Techcombank', 'Mã OTP', 'Mã OTP của bạn là 135790. Giao dịch - VND 45,000'); const t = texts(p.read()); assert.doesNotMatch(t, /135790/); assert.match(t, /hidden/); assert.equal(p.spending(), ''); },
  'A failed payment, a hold and an offer are shown, not saved': async (p) => { await p.notify('Techcombank', 'Techcombank', 'Giao dịch - VND 45,000 không thành công'); await p.notify('Grab', '₫70000.00 is currently on hold', 'You will only be charged the final amount'); await p.notify('Grab', 'Giảm ngay 50.000đ', 'Đặt GrabFood hôm nay'); assert.equal(p.read().length, 3); assert.equal(p.spending(), ''); },
  'A hold, then a different final price: only the final price': async (p) => { await p.notify('Grab', '₫70000.00 is currently on hold', 'You will only be charged the final amount'); await p.grab(74000); assert.equal(p.spending(), '74000 GrabFood'); },
  'An empty notification explains what to check': async (p) => { await p.notify('Techcombank', '', ''); assert.match(texts(p.read()), /without its text/); },
  'Odd characters are shown as plain text': async (p) => { await p.tcb(-45000, 955000, '<img src=x onerror=alert(1)> "\'; drop table x'); assert.match(p.spending(), /<img/); },
  'A full account number never reaches Telegram': async (p) => { await p.tcb(-45000, 955000, 'an trua'); assert.doesNotMatch(texts(p.read()), /19000000001234/); },
});

group('When something is broken', {
  'Telegram is busy: tried again, nothing lost': async (p) => { telegramFails = 1; await p.tcb(-45000, 955000, 'an trua'); assert.match(texts(p.read()), /45\.000đ/); assert.equal(p.spending(), '45000 an trua'); },
  'Telegram is down: still saved, and on the Money page': async (p) => { telegramFails = 3; await p.tcb(-45000, 955000, 'an trua'); telegramFails = 0; assert.equal((await p.money()).out, 45000); },
  'The database is down: the bot says it was not saved': async (p) => { databaseFails = true; const status = await p.tcb(-45000, 955000, 'an trua'); databaseFails = false; assert.equal(status, 500); assert.match(texts(p.read()), /could not save/); },
  'The database missed one: the next notification reveals it': async (p) => { await p.tcb(-1000, 1000000, 'a'); databaseFails = true; await p.tcb(-45000, 955000, 'b'); databaseFails = false; await p.tcb(-5000, 950000, 'c'); await wait(GAP_WAIT + 300); assert.match(texts(p.read()), /45\.000đ left/); },
  'A wrong key is refused': async (p) => { p.setKey('0'.repeat(48)); assert.equal(await p.tcb(-45000, 955000, 'a'), 401); assert.equal(p.read().length, 0); },
  '/auto_off stops it, and a new key from /auto replaces the old one': async (p) => {
    await p.say('/auto_off'); assert.equal(await p.tcb(-45000, 955000, 'a'), 401); await p.say('/auto');
    const fresh = p.read().at(-1).reply_markup.inline_keyboard[1][0].copy_text.text; assert.equal(await p.tcb(-45000, 955000, 'a'), 401); p.setKey(fresh); assert.equal(await p.tcb(-45000, 955000, 'a'), 200); assert.match(texts(p.read()), /iPhone is connected/);
  },
  'Broken data from the phone is refused': async () => { const r = await fetch(`${BOT}/payment`, { method: 'POST', body: '{oops' }); assert.equal(r.status, 401); },
});

group('Privacy and totals', {
  'Two people with the same payment never mix': async (p) => { const other = person(); await p.tcb(-45000, 955000, 'THANH TOAN QUA MOCA'); await other.grab(45000); assert.equal(p.spending(), '45000 Grab'); assert.equal(other.spending(), '45000 GrabFood'); assert.equal((await p.get('movements?select=id'))[1].length, 1); },
  'The app can’t read keys or change bank records': async (p) => { await p.tcb(-45000, 955000, 'a'); assert.equal((await p.get('payment_keys'))[0], 403); assert.equal((await p.get('payments?select=fingerprint'))[0], 403); const r = await fetch(`http://127.0.0.1:3001/payments?user_id=eq.${p.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${sign({ role: 'authenticated', sub: p.id })}` } }); assert.equal(r.status, 403); },
  'Today’s total, the /money list and the Money page agree': async (p) => { await p.tcb(500000, 1500000, 'luong'); await p.tcb(-45000, 1455000, 'THANH TOAN QUA MOCA'); await p.grab(45000); await p.say('20k banh mi'); p.read(); await p.say('/today'); assert.match(texts(p.read()), /65\.000đ/); await p.say('/money'); const t = texts(p.read()); assert.match(t, /In: 500\.000đ\nOut: 65\.000đ/); const m = await p.money(); assert.deepEqual([m.in, m.out], [500000, 65000]); },
  'A limit crossed by a notification warns at once': async (p) => { sql(`update labels set monthly_limit = 100000 where user_id='${p.id}' and name = 'Eating out'`); await p.say('10k lunch'); await p.tcb(-95000, 905000, 'lunch'); assert.match(texts(p.read()), /over its limit/); },
  'The full text is not in the database or the logs': async (p) => { await p.tcb(-45000, 955000, 'an trua APPCODE 424242'); assert.equal(sql(`select count(*) from payments t where t::text ~ '424242|19000000001234|Tài khoản'`), '0'); assert.doesNotMatch(logs, /424242|19000000001234/); },
});

// The suggested wallets with a December budget, for the types and the reminder.
function planned(p) {
  sql(`update objectives set monthly_amount = 15000000 where user_id = '${p.id}' and kind = 'personal';
    update wallets set monthly_amount = 9000000 where user_id = '${p.id}' and name = 'Essentials';
    insert into wallets (user_id, objective_id, name, kind, giving, monthly_amount, position) select '${p.id}', o.id, w.name, w.kind, w.giving, w.amount, w.pos from objectives o,
      (values ('Food', 'spend', false, 3000000, 1), ('Wellbeing', 'spend', false, 500000, 2), ('Joy', 'spend', false, 500000, 3), ('Giving', 'spend', true, 500000, 4), ('Safety', 'save', false, 1500000, 5)) w (name, kind, giving, amount, pos) where o.user_id = '${p.id}' and o.kind = 'personal';
    update labels set wallet_id = (select id from wallets where user_id = '${p.id}' and name = 'Food') where user_id = '${p.id}' and name = 'Eating out';
    insert into labels (user_id, wallet_id, name, position) select '${p.id}', w.id, l.name, l.pos from wallets w join (values ('Food', 'Groceries', 1), ('Food', 'Cafés & bars', 2), ('Wellbeing', 'Self-care', 3), ('Joy', 'Shopping', 4), ('Joy', 'Fun', 5), ('Giving', 'Gifts', 6), ('Safety', 'Emergency fund', 7)) l (wallet, name, pos) on l.wallet = w.name where w.user_id = '${p.id}';
    insert into month_budgets (user_id, objective_id, month, monthly_amount, wallets) select '${p.id}', o.id, '2026-12-01', o.monthly_amount, (select jsonb_object_agg(id, monthly_amount) from wallets w where w.objective_id = o.id) from objectives o where o.user_id = '${p.id}' and kind = 'personal'`);
}
// Personal and Family as the setup makes them, with amounts for wallets only.
function suggested(p) {
  sql(`delete from objectives where user_id = '${p.id}'; delete from labels where user_id = '${p.id}'`);
  for (const [position, [kind, total]] of [['personal', 15000000], ['family', 20000000]].entries()) {
    const o = crypto.randomUUID(); sql(`insert into objectives (id, user_id, kind, position, monthly_amount) values ('${o}', '${p.id}', '${kind}', ${position}, ${total})`);
    for (const [i, w] of TEMPLATES[kind].entries()) {
      const wallet = crypto.randomUUID(); const on = w.labels.filter((l) => l.on); sql(`insert into wallets (id, user_id, objective_id, name, kind, giving, monthly_amount, position) values ('${wallet}', '${p.id}', '${o}', '${w.name}', '${w.kind}', ${w.giving}, ${(total * (w.share + (kind === 'personal' && w.name === 'Essentials' ? 20 : w.name === 'Food' && kind === 'personal' ? -20 : 0))) / 100 || 'null'}, ${i});
        insert into labels (user_id, wallet_id, name, fixed, position) values ${on.map((l, j) => `('${p.id}', '${wallet}', '${l.name}', ${l.fixed}, ${i * 20 + j})`).join()}`);
    }
    sql(`insert into month_budgets (user_id, objective_id, month, monthly_amount, wallets) select '${p.id}', '${o}', '2026-12-01', ${total}, jsonb_object_agg(id, monthly_amount) from wallets where objective_id = '${o}'`);
  }
}
const spent = (p, amount, label, kind, day, note = label) => sql(`insert into spendings (user_id, amount, note, spent_on, label_id, objective_id) select '${p.id}', ${amount}, '${note}', '${day}', l.id, o.id from labels l join wallets w on w.id = l.wallet_id join objectives o on o.id = w.objective_id where l.user_id = '${p.id}' and l.name = '${label}' and o.kind = '${kind}'`);
const cron = async (route) => { const secret = sql("select value from private.config where key = 'cron_secret'"); const r = await fetch(`${BOT}/${route}`, { method: 'POST', headers: { 'x-cron-secret': secret }, body: '{}' }); return r.status; };
const january = (p) => sql(`select monthly_amount || ' ' || (wallets ->> (select id::text from wallets where user_id = '${p.id}' and name = 'Essentials')) from month_budgets where user_id = '${p.id}' and month = '2027-01-01'`);

group('Types, giving and the budget of a month', {
  'A treat counts in Giving, and one tap takes it back': async (p) => {
    planned(p); await p.say('480k lẩu cho bạn'); assert.match(texts(p.read()), /Personal · Giving · Eating out/);
    await p.press('It was for me'); assert.match(texts(p.read()), /Personal · Food · Eating out/); await p.press('For someone else'); assert.match(texts(p.read()), /Personal · Giving · Eating out/);
    assert.equal(sql(`select given from spendings where user_id = '${p.id}'`), 't');
  },
  'A gift has no such button, and neither has Business': async (p) => { planned(p); await p.say('200k quà cho mẹ'); await p.say('200k lunch for business'); assert.doesNotMatch(JSON.stringify(p.read()), /For someone else|It was for me/); },
  'A bank payment for a friend: one tap': async (p) => { planned(p); await p.tcb(-300000, 700000, 'QR NHA HANG'); await p.press('For someone else'); assert.match(texts(p.read()), /Giving · Eating out/); await p.press('My own transfer'); await isTransfer(p, 'Techcombank to your account'); },
  'Asked on the last day at 22:00, once, then kept with a tap': async (p) => {
    planned(p); spent(p, 200000, 'Self-care', 'personal', '2026-12-28');
    try {
      botClock('2026-12-30T22:00:00+07:00'); assert.equal(await cron('budget'), 200); assert.equal(p.read().length, 0);
      botClock('2026-12-31T22:00:00+07:00'); await cron('budget'); await cron('budget'); const asked = p.read(); assert.equal(asked.length, 1); assert.match(asked[0].text, /January starts tomorrow[\s\S]*200\.000đ spent in December of 13\.500\.000đ/);
      botClock('2027-01-01T22:00:00+07:00'); await cron('budget'); assert.match(texts(p.read()), /January has started/);
      await p.press('Keep the same budget'); assert.match(texts(p.read()), /January has the same budget as December/); assert.equal(january(p), '15000000 9000000');
      await p.press('Keep the same budget').catch(() => {}); assert.equal(january(p), '15000000 9000000');
      botClock('2027-01-02T22:00:00+07:00'); await cron('budget'); assert.doesNotMatch(texts(p.read()), /budget\?/);
    } finally { botClock(); }
  },
  'Quiet on the fourth day, and when it is turned off': async (p) => {
    planned(p);
    try { botClock('2027-01-04T22:00:00+07:00'); await cron('budget'); sql(`update settings set alert_budget = false where user_id = '${p.id}'`); botClock('2027-01-31T22:00:00+07:00'); await cron('budget'); assert.equal(p.read().length, 0); } finally { botClock(); }
  },
  'Only the schedule can ask, and nobody reads another person’s budget': async (p) => { planned(p); assert.equal((await fetch(`${BOT}/budget`, { method: 'POST', body: '{}' })).status, 403); assert.equal((await person().get('month_budgets'))[1].length, 0); assert.equal((await p.get('month_budgets'))[1].length, 1); },
});

// Opens the app as this person, at a chosen moment.
async function openApp(browser, p, { width = 360, dark = false, at, path = '' } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 780 }, timezoneId: 'Asia/Ho_Chi_Minh', deviceScaleFactor: 2 });
  await context.addInitScript(([token, id, theme]) => { localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: token, refresh_token: 'r', token_type: 'bearer', expires_in: 99999999, expires_at: 9999999999, user: { id, email: 'a@example.com' } })); localStorage.setItem('theme', localStorage.getItem('theme') ?? theme); }, [sign({ role: 'authenticated', sub: p.id, exp: 9999999999 }), p.id, dark ? 'dark' : 'light']);
  const page = await context.newPage(); const errors = [];
  if (at) await page.clock.setFixedTime(new Date(at));
  page.setDefaultTimeout(8000);
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text())); page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://localhost:4173/${path}`);
  return {
    page, errors, close: () => context.close(),
    tap: (name) => page.getByRole('button', { name, exact: true }).first().click(),
    // The names of what is wider than the page.
    fits: async () => assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('main *, #tabs *')].filter((e) => !e.closest('.sr, .hero + .chips') && e.getBoundingClientRect().right > innerWidth).map((e) => `${e.className || e.tagName} ${e.textContent.slice(0, 30)}`)), []),
    shot: async (name, selector) => { await page.evaluate(() => { document.querySelector('#tabs').style.position = 'static'; const t = document.querySelector('#toast'); if (t.matches(':popover-open')) t.hidePopover(); }); const path = `${LAB}/${name}-${dark ? 'dark' : 'light'}.png`; if (selector) await page.screenshot({ path }); else await page.screenshot({ path, fullPage: true }); await page.evaluate(() => { document.querySelector('#tabs').style.position = ''; }); },
  };
}
const tapAgain = (page) => page.getByRole('button', { name: 'Try again' }).click();
const inBrowser = async (work) => { const browser = await createRequire('/')('playwright').chromium.launch(); try { await work(browser); } finally { await browser.close(); } };

// One value from this person's newest spending.
const newest = (p, what) => sql(`select ${what} from spendings s left join labels l on l.id = s.label_id left join objectives o on o.id = s.objective_id where s.user_id = '${p.id}' order by s.created_at desc limit 1`);
const owes = (p) => sql(`select string_agg(amount || '+' || owed, ', ' order by created_at) from spendings where user_id = '${p.id}'`);
const back = (p) => sql(`select string_agg(name || ' ' || remaining, ', ') from debts where user_id = '${p.id}' and remaining > 0`);
const services = (p) => { planned(p); sql(`insert into labels (user_id, wallet_id, name, fixed, position) select '${p.id}', id, l, true, 9 from wallets, unnest(array['Subscriptions', 'Home bills', 'Phone']) l where user_id = '${p.id}' and name = 'Essentials'`); };

group('Shops, bills and subscriptions', {
  'Shopee, TikTok, Green SM and Be are named from the bank text': async (p) => {
    services(p);
    for (const [i, [text, note, label]] of [['SHOPEE 2612ABC', 'Shopee', 'Shopping'], ['TIKTOK SHOP 99', 'TikTok Shop', 'Shopping'], ['XANH SM 1122', 'Green SM', 'Transport'], ['BE GROUP 1122', 'Be', 'Transport'], ['OPENAI *CHATGPT SUBSCR', 'ChatGPT', 'Subscriptions'], ['ANTHROPIC* CLAUDE SUB', 'Claude', 'Subscriptions'], ['Viettel nap dien thoai', 'Viettel nap dien thoai', 'Phone']].entries()) { await p.tcb(-10000 - i, 5000000 - (i + 1) * 10000, text); assert.equal(newest(p, "s.note || ' / ' || l.name"), `${note} / ${label}`); }
  },
  'A water bill goes to Family': async (p) => {
    services(p); sql(`insert into objectives (user_id, kind, position) values ('${p.id}', 'family', 2); insert into wallets (user_id, objective_id, name) select '${p.id}', id, 'Home' from objectives where user_id = '${p.id}' and kind = 'family'; insert into labels (user_id, wallet_id, name) select '${p.id}', id, 'Home bills' from wallets where user_id = '${p.id}' and name = 'Home'`);
    await p.tcb(-210000, 700000, 'TIEN NUOC KH PB1234567'); assert.equal(newest(p, "o.kind || ' ' || l.name"), 'family Home bills'); await p.tcb(-510000, 190000, 'TIEN DIEN PB1234567'); assert.equal(newest(p, "o.kind || ' ' || l.name"), 'personal Home bills');
  },
  'Shopee’s own notification and the bank: counted once': async (p) => { await p.tcb(-99000, 900000, 'SHOPEE 2612ABC'); await p.notify('Shopee', 'Thanh toán thành công', 'Đã thanh toán 99.000đ'); assert.equal(p.spending(), '99000 Shopee'); },
  'An Apple charge is named once, and known the next month': async (p) => {
    services(p); await p.tcb(-79000, 900000, 'APPLE.COM/BILL'); assert.match(texts(p.read()), /What was this Apple charge for/); await p.press('iCloud'); assert.equal(newest(p, "s.note || ' / ' || l.name || ' ' || s.guessed"), 'iCloud / Subscriptions false');
    await p.tcb(-499000, 401000, 'APPLE.COM/BILL'); await p.press('ChatGPT'); p.age('31 days'); sql(`update spendings set spent_on = spent_on - 31 where user_id = '${p.id}'; update monthly_payments set last_on = last_on - 31 where user_id = '${p.id}'`); p.read();
    await p.tcb(-80000, 321000, 'APPLE.COM/BILL'); const t = texts(p.read()); assert.match(t, /iCloud/); assert.doesNotMatch(t, /What was this|went up/); await p.tcb(-550000, 100000, 'APPLE.COM/BILL'); assert.match(texts(p.read()), /ChatGPT went up from 499\.000đ to 550\.000đ/);
  },
  'A second payment a month later: asked once, then known': async (p) => {
    services(p); await p.tcb(-210000, 900000, 'INTERNET NHA'); p.age('30 days'); sql(`update spendings set spent_on = spent_on - 30 where user_id = '${p.id}'`); p.read(); await p.tcb(-210000, 690000, 'INTERNET NHA'); assert.match(texts(p.read()), /Is it a monthly payment/); await p.press('Yes, monthly'); await p.press('Yes, monthly').catch(() => {}); assert.equal(sql(`select count(*) from monthly_payments where user_id = '${p.id}' and active`), '1');
  },
  'A monthly payment that doesn’t come is told once': async (p) => {
    sql(`insert into monthly_payments (user_id, name, match, amount, day, last_on) values ('${p.id}', 'iCloud', 'apple', 79000, 25, '2026-12-25')`);
    try { for (const [at, seen] of [['2027-01-27', 0], ['2027-01-28', 1], ['2027-01-29', 0]]) { botClock(`${at}T22:00:00+07:00`); await cron('night'); assert.equal((texts(p.read()).match(/iCloud usually comes around day 25/g) ?? []).length, seen, at); } } finally { botClock(); }
  },
});

group('Refunds and cashback', {
  'Grab charges, refunds and charges the new price: only the last one counts': async (p) => {
    const moca = 'THANH TOAN QUA MOCA'; await p.tcb(-11000, 989000, moca); await p.tcb(11000, 1000000, 'HOAN TRA GD THANH TOAN QUA MOCA'); assert.match(texts(p.read()), /11\.000đ refunded, and taken off “Grab”/); await p.tcb(-19000, 981000, moca);
    const m = await p.money(); assert.deepEqual([m.in, m.out, m.check], [0, 19000, []]);
  },
  'Undo of a refund brings the spending back, and asks again': async (p) => { await p.tcb(-11000, 989000, 'THANH TOAN QUA MOCA'); await p.tcb(11000, 1000000, 'HOAN TRA GD QUA MOCA'); await p.press('Undo'); let m = await p.money(); assert.deepEqual([m.in, m.out, m.check.length], [0, 11000, 1]); await p.press('It is money in'); m = await p.money(); assert.deepEqual([m.in, m.out, m.check], [11000, 11000, []]); },
  'A part comes back after 10 days: chosen from the list': async (p) => {
    await p.tcb(-150000, 850000, 'TIKTOK SHOP'); p.age('10 days'); await p.tcb(50000, 900000, 'HOAN TIEN TIKTOK'); await p.press('Choose the spending'); await p.press(p.read().at(-1).reply_markup.inline_keyboard[0][0].text); assert.match(texts(p.read()), /50\.000đ refunded, and taken off “TikTok Shop”/);
    assert.equal(sql(`select amount || '+' || refunded from spendings where user_id = '${p.id}'`), '100000+50000'); const m = await p.money(); assert.deepEqual([m.in, m.out, m.check], [0, 100000, []]);
  },
  'All of it after 10 days: linked by itself': async (p) => { await p.tcb(-150000, 850000, 'TIKTOK SHOP'); p.age('10 days'); await p.tcb(150000, 1000000, 'HOAN TIEN TIKTOK'); const m = await p.money(); assert.deepEqual([m.in, m.out], [0, 0]); },
  'Two different spendings of the same amount: the bot asks': async (p) => { await p.tcb(-45000, 955000, 'QR COM TAM'); await p.tcb(-45000, 910000, 'QR PHO'); await p.tcb(45000, 955000, 'HOAN TIEN'); assert.match(texts(p.read()), /Which spending was it for/); const m = await p.money(); assert.deepEqual([m.in, m.out, m.check.length], [0, 90000, 1]); },
  'Grab and the bank tell the same refund, in either order: once': async (p) => {
    const other = person(); const told = (x) => x.notify('Grab', 'Grab', 'Your payment of 11.000 VND has been refunded');
    for (const x of [p, other]) { await x.tcb(-11000, 989000, 'THANH TOAN QUA MOCA'); if (x === p) await told(x); await x.tcb(11000, 1000000, 'HOAN TRA GD QUA MOCA'); if (x !== p) await told(x); const m = await x.money(); assert.deepEqual([m.in, m.out, m.check, m.rows.length], [0, 0, [], 2]); }
  },
  'Cashback is listed, not counted, and can be money in': async (p) => { await p.tcb(100000, 1100000, 'SHOPBACK VIETNAM hoan tien theo yeu cau'); assert.match(texts(p.read()), /of cashback/); let m = await p.money(); assert.deepEqual([m.in, m.check, m.rows.length], [0, [], 1]); await p.press('It is money in'); assert.equal((await p.money()).in, 100000); },
  'A refund of a shared bill: the own share first, then what is owed': async (p) => { planned(p); await p.tcb(-600000, 1000000, 'nha hang'); await p.press('They’ll pay me back'); await p.press('Half, 300.000đ'); await p.tcb(400000, 1400000, 'HOAN TIEN BAN'); await p.press('Choose the spending'); await p.press(p.read().at(-1).reply_markup.inline_keyboard[0][0].text); assert.equal(owes(p), '0+200000'); await p.press('Undo'); assert.equal(owes(p), '300000+300000'); },
  'A refund marked as an own transfer, and a removed spending': async (p) => { await p.tcb(-45000, 955000, 'QR'); await p.tcb(45000, 1000000, 'HOAN TIEN'); sql(`select mark_transfer(id, true, '${p.id}') from payments where user_id = '${p.id}' and incoming`); assert.equal((await p.money()).out, 45000); const q = person(); await q.tcb(-45000, 955000, 'QR'); await q.tcb(45000, 1000000, 'HOAN TIEN'); sql(`delete from spendings where user_id = '${q.id}'`); assert.equal((await q.money()).in, 0); },
  'Nobody can refund another person’s spending': async (p) => {
    const other = person(); await p.say('600k dinner'); await other.tcb(600000, 900000, 'x'); await p.tcb(500000, 900000, 'y'); const id = newest(p, 's.id'); const theirs = sql(`select id from payments where user_id = '${other.id}'`); const mine = sql(`select id from payments where user_id = '${p.id}'`);
    const call = (name, body) => fetch(`http://127.0.0.1:3001/rpc/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${sign({ role: 'authenticated', sub: other.id })}` }, body: JSON.stringify(body) });
    await call('refund_spending', { p_spending: id, p_payment: theirs, p_user: p.id }); await call('mark_returned', { p_id: mine, p_as: 'cashback', p_user: p.id }); assert.ok((await call('settle_returned', { p_id: mine, p_user: p.id, p_as: 'refund' })).status >= 400); assert.equal(owes(p), '600000+0'); assert.equal(sql(`select returned is null from payments where id = '${mine}'`), 't');
  },
});

group('Friends who pay back', {
  'Half is mine, and a friend pays the rest to the bank': async (p) => {
    planned(p); await p.tcb(-600000, 1000000, 'nha hang'); await p.press('They’ll pay me back'); await p.press('Half, 300.000đ'); assert.match(texts(p.read()), /Your share: 300\.000đ\. Friends pay back 300\.000đ/); assert.equal(owes(p), '300000+300000');
    await p.msb(300000, 1300000, 'LAN CHUYEN TIEN'); assert.match(texts(p.read()), /Is a friend paying you back/);
  },
  'Part, then more than the rest: the extra is money in, and Undo takes it back': async (p) => {
    planned(p); await p.tcb(-600000, 1000000, 'nha hang'); await p.press('They’ll pay me back'); await p.press('A third, 200.000đ');
    await p.tcb(150000, 1150000, 'LAN CK'); p.read(); await p.press('For nha hang, 400.000đ owed'); assert.match(texts(p.read()), /150\.000đ paid back for nha hang\. 250\.000đ is still owed/); assert.equal(back(p), 'nha hang 250000');
    await p.tcb(300000, 1450000, 'MAI CK'); p.read(); await p.press('For nha hang, 250.000đ owed'); assert.match(texts(p.read()), /Nothing is owed any more\. The other 50\.000đ is money in/);
    let m = await p.money(); assert.deepEqual([m.in, m.out, m.check], [50000, 200000, []]); await p.press('Undo'); m = await p.money(); assert.deepEqual([m.in, m.out], [300000, 200000]); assert.equal(back(p), 'nha hang 250000');
  },
  'Not marked before: chosen when the money comes': async (p) => {
    planned(p); await p.tcb(-600000, 1000000, 'nha hang'); await p.tcb(400000, 1400000, 'LAN CK'); await p.press('A friend paid me back'); const shown = p.read().at(-1).reply_markup.inline_keyboard.flat(); assert.match(shown[0].text, /^nha hang, 600\.000đ/); await p.press(shown[0].text);
    assert.equal(owes(p), '200000+400000'); const m = await p.money(); assert.deepEqual([m.in, m.out], [0, 200000]); await p.press('Undo'); assert.equal(owes(p), '600000+0');
  },
  'In cash, or never': async (p) => {
    planned(p); await p.say('600k dinner'); await p.press('They’ll pay me back'); await p.press('Nothing, they pay it all'); await p.say('300k taxi'); await p.press('They’ll pay me back'); await p.press('Half, 150.000đ'); p.read(); await p.say('/owed'); assert.match(texts(p.read()), /Owed to you: 750\.000đ/);
    await p.press('Won’t be paid back'); const after = owes(p); assert.ok(['600000+0, 150000+150000', '0+600000, 300000+0'].includes(after), after); await p.say('/owed'); await p.press('Paid in cash'); assert.equal(back(p), ''); await p.say('/owed'); assert.match(texts(p.read()), /Nobody owes you/);
  },
  'A shared bill that was typed first is still found by its notification': async (p) => { planned(p); await p.say('600k dinner'); await p.press('They’ll pay me back'); await p.press('Half, 300.000đ'); await p.tcb(-600000, 400000, 'QR NHA HANG'); assert.match(texts(p.read()), /logged the same amount/); await p.press('No'); assert.equal((await p.money()).out, 300000); },
  'Money marked as an own transfer pays nothing back': async (p) => { planned(p); await p.tcb(-600000, 1000000, 'nha hang'); await p.tcb(400000, 1400000, 'LAN CK'); await p.press('A friend paid me back'); await p.press(p.read().at(-1).reply_markup.inline_keyboard[0][0].text); sql(`select mark_transfer(id, true, '${p.id}') from payments where user_id = '${p.id}' and incoming`); assert.equal(owes(p), '600000+0'); },
  'Removing the bill leaves the money as money in': async (p) => { planned(p); await p.say('600k dinner'); await p.press('They’ll pay me back'); await p.press('Half, 300.000đ'); await p.tcb(300000, 900000, 'LAN CK'); await p.press('For dinner, 300.000đ owed'); sql(`delete from spendings where user_id = '${p.id}'`); const m = await p.money(); assert.deepEqual([m.in, m.out], [300000, 0]); },
  'Nobody can touch another person’s bill': async (p) => {
    const other = person(); await p.say('600k dinner'); const id = newest(p, 's.id'); const call = (name, body) => fetch(`http://127.0.0.1:3001/rpc/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${sign({ role: 'authenticated', sub: other.id })}` }, body: JSON.stringify(body) });
    await call('set_owed', { p_id: id, p_owed: 300000, p_user: p.id }); await call('pay_back', { p_spending: id, p_amount: 5, p_user: p.id }); assert.equal(owes(p), '600000+0'); assert.ok((await call('mark_cash', { p_id: id, p_user: p.id })).status >= 400); await p.press('They’ll pay me back'); await p.press('Half, 300.000đ'); assert.equal((await other.get('debts'))[1].length, 0); assert.equal((await p.get('debts'))[1].length, 1);
  },
});

group('To check, and the message at 22:00', {
  'A guess for a new shop is counted until it is confirmed': async (p) => {
    planned(p); await p.tcb(-55000, 900000, 'highlands'); await p.tcb(-60000, 840000, 'highlands'); await p.tcb(-70000, 770000, 'qwerty'); p.read(); await cron('night'); const asked = p.read(); assert.match(texts(asked), /3 to check/); await cron('night'); assert.equal(p.read().length, 0);
    await p.press('Check them now'); assert.match(texts(p.read()), /3 to check[\s\S]*Needs a label[\s\S]*Is this label right\? Cafés & bars/); await p.press('It’s right'); await p.say('/check'); assert.match(texts(p.read()), /1 to check/); await p.press('No label'); await p.say('/check'); assert.match(texts(p.read()), /Nothing to check/);
    await p.tcb(-55000, 715000, 'highlands'); assert.equal(newest(p, 's.guessed'), 'f');
  },
  'Choosing another label is an answer too': async (p) => { planned(p); await p.tcb(-55000, 900000, 'highlands'); await p.press('Change label'); await p.press('Eating out'); await p.say('/check'); assert.match(texts(p.read()), /Nothing to check/); },
  'An open question and missing money can be answered from the list': async (p) => {
    planned(p); await p.tcb(-300000, 700000, 'NAP TIEN VAO VI MOMO'); p.read(); await p.say('/check'); assert.match(texts(p.read()), /1 to check/); await p.press('No'); await p.tcb(-10000, 658000, 'highlands'); await p.press('Change label'); await p.press('Eating out'); await wait(GAP_WAIT + 300); p.read(); await p.say('/check'); assert.match(texts(p.read()), /32\.000đ · Missing/); await p.press('Leave it out'); await p.say('/check'); assert.match(texts(p.read()), /Nothing to check/);
  },
  'Quiet when nothing is open, and when it is turned off': async (p) => { try { botClock('2026-12-28T22:00:00+07:00'); await cron('night'); assert.equal(p.read().length, 0); planned(p); await p.tcb(-70000, 770000, 'qwerty'); p.read(); sql(`update settings set alert_check = false where user_id = '${p.id}'`); botClock('2026-12-29T22:00:00+07:00'); await cron('night'); assert.equal(p.read().length, 0); } finally { botClock(); } },
  'On the last day, what is left to check comes before the budget': async (p) => { planned(p); await p.tcb(-70000, 770000, 'qwerty'); p.read(); try { botClock('2026-12-31T22:00:00+07:00'); await cron('night'); const t = texts(p.read()); assert.ok(t.indexOf('1 to check') >= 0 && t.indexOf('1 to check') < t.indexOf('January starts tomorrow'), t); } finally { botClock(); } },
});

group('Cash', {
  'On Sunday the bot asks for the cash and lists what is owed': async (p) => {
    planned(p); await p.say('600k dinner'); await p.press('They’ll pay me back'); await p.press('Half, 300.000đ'); p.read();
    try { botClock('2027-01-02T22:00:00+07:00'); await cron('night'); assert.doesNotMatch(texts(p.read()), /cash/); botClock('2027-01-03T22:00:00+07:00'); await cron('night'); const t = texts(p.read()); assert.match(t, /Owed to you: 300\.000đ/); assert.match(t, /how much cash do you have now/); } finally { botClock(); }
  },
  'What went out without being logged can be saved, once': async (p) => {
    planned(p); await p.say('cash 500k'); assert.match(texts(p.read()), /You have 500\.000đ in cash\.$/); await p.say('50k banh mi'); await p.tcb(-90000, 900000, 'highlands'); await p.tcb(-200000, 700000, 'RUT TIEN ATM'); assert.match(texts(p.read()), /200\.000đ taken out as cash/);
    await p.say('cash 400k'); assert.match(texts(p.read()), /250\.000đ went out without being logged/); await p.press('Save it as spending'); await p.press('Save it as spending').catch(() => {}); const m = await p.money(); assert.equal(m.out, 390000); await p.say('tiền mặt 400k'); assert.match(texts(p.read()), /You have 400\.000đ in cash\.$/);
  },
  'A withdrawal is not spending, never pairs with other money, and can be corrected': async (p) => {
    await p.tcb(-300000, 700000, 'RUT TIEN ATM'); assert.equal(p.spending(), ''); let m = await p.money(); assert.deepEqual([m.in, m.out, m.rows[0].name], [0, 0, 'Cash withdrawal']); await p.msb(300000, 800000, 'LAN CK'); m = await p.money(); assert.equal(m.in, 300000); await p.press('It wasn’t cash'); assert.equal(p.spending(), '300000 Cash withdrawal'); assert.equal((await p.money()).out, 300000);
  },
  'The cash follows withdrawals, deposits and what is spent': async (p) => {
    const cash = async () => { const [row] = (await p.get('cash_now'))[1]; return row && `${row.amount} ${row.counted}`; };
    assert.equal(await cash(), undefined); await p.tcb(-2000000, 700000, 'RUT TIEN ATM'); assert.equal(await cash(), '2000000 false'); await p.say('50k banh mi'); await p.say('89k grab bang momo'); await p.tcb(-90000, 610000, 'highlands'); assert.equal(await cash(), '1950000 false');
    await p.tcb(500000, 1110000, 'NOP TIEN MAT TAI CDM'); assert.match(texts(p.read()), /cash put into the bank/); assert.equal(await cash(), '1450000 false'); assert.equal((await p.money()).in, 0);
    await p.say('cash 1tr'); assert.equal(await cash(), '1000000 true'); await p.say('20k tea'); assert.equal(await cash(), '980000 true'); await p.say('cash 900k'); await p.press('Save it as spending'); assert.equal(await cash(), '900000 true');
    sql(`insert into spendings (user_id, amount, note, spent_on) values ('${p.id}', 70000, 'late', '${vietnamDay(new Date(Date.now() - 864e5))}')`); assert.equal(await cash(), '900000 true'); assert.equal((await person().get('cash_now'))[1].length, 0);
  },
  'A balance entered by hand counts until the next notification, and only for its owner': async (p) => {
    await p.tcb(-10000, 990000, 'a'); const has = async () => { const [, rows] = await p.get('balances'); return balancesOf(rows).total; }; sql(`insert into balance_entries (user_id, app, account, amount) values ('${p.id}', 'techcombank', '1234', 800000)`); sql(`insert into balance_entries (user_id, name, amount) values ('${p.id}', 'MoMo', 50000)`); assert.equal(await has(), 850000);
    assert.equal((await person().get('balances'))[1].length, 0); await p.tcb(-10000, 790000, 'b'); assert.equal(await has(), 840000); await wait(GAP_WAIT + 300); assert.match(texts(p.read()), /190\.000đ left Techcombank without a notification/);
  },
  'Typed first, then the bank tells it: not cash after all': async (p) => { await p.say('cash 500k'); await p.say('45k lunch'); await p.tcb(-45000, 955000, 'QR COM TAM'); await p.press('No'); assert.equal((await p.get('cash_now'))[1][0].amount, 500000); },
});

group('Paybacks and checks in a browser', {
  'Share a bill, get it back, clear the checks, at 360 px, light and dark': (p) => inBrowser(async (browser) => {
    planned(p); await p.tcb(-600000, 5000000, 'nha hang voi ban'); await p.tcb(-55000, 4945000, 'highlands'); await p.tcb(-70000, 4875000, 'qwerty'); await p.tcb(250000, 5125000, 'LAN CK'); await p.say('cash 200k');
    const { page, errors, tap, fits, shot } = await openApp(browser, p); const sheet = page.locator('#sheet');
    await page.getByRole('button', { name: 'To check (3)' }).click(); await fits(); await shot('check'); assert.equal(await page.locator('#tabs .count').textContent(), '3');
    assert.ok(await page.evaluate(() => { const t = document.querySelector('#tabs'), c = t.querySelector('.count'); c.textContent = '38'; const right = t.lastElementChild.getBoundingClientRect().right, edge = t.getBoundingClientRect().right; c.textContent = '3'; return right <= edge; }), 'the tabs hold a count of two digits');
    assert.equal(await page.getByRole('button', { name: /^Yes, / }).count(), 2); await tap('Yes, Cafés & bars'); await page.getByText('Kept as Cafés & bars.').waitFor(); await page.getByRole('button', { name: 'To check (2)' }).waitFor(); assert.equal(sql(`select guessed or not checked from spendings where user_id = '${p.id}' and note = 'highlands'`), 'f'); await tap('All');
    await page.getByRole('button', { name: /nha hang/ }).click(); await sheet.getByText('They’ll pay me back').click(); await tap('Save'); await page.getByText('Enter your own share').waitFor(); await sheet.getByLabel('Your own share').fill('200k'); await fits(); await sheet.getByText('Who was it for?').evaluate((e) => { e.closest('dialog').scrollTop += e.getBoundingClientRect().top - 220; }); await shot('share', '#sheet'); await tap('Save'); await page.getByText('Your share of 600.000đ').waitFor(); assert.equal(owes(p).split(', ')[0], '200000+400000'); await shot('shared');
    await tap('Money in'); await page.getByRole('heading', { name: 'Owed to you' }).waitFor(); await fits(); await shot('owed'); assert.equal(await page.locator('main .big').textContent(), '5.325.000đ');
    await page.getByRole('button', { name: /LAN CK/ }).click(); await shot('friend', '#sheet'); await tap('A friend paid me back'); await page.getByText(/250\.000đ paid back for nha hang voi ban/).first().waitFor(); assert.equal(back(p), 'nha hang voi ban 150000');
    await page.getByRole('button', { name: /LAN CK/ }).click(); await tap('This wasn’t from a friend'); await page.getByText('It counts as money in again.').waitFor(); assert.equal(back(p), 'nha hang voi ban 400000');
    await page.locator('main .list button').filter({ hasText: 'nha hang' }).click(); await shot('debt', '#sheet'); await tap('It won’t be paid back'); await page.getByText('It now counts as your own spending.').waitFor(); assert.equal(back(p), '');
    assert.deepEqual(errors.filter((e) => !e.includes('Enter your own share')), []);
    sql(`update spendings set amount = 200000, owed = 400000 where user_id = '${p.id}' and note like 'nha hang%'`); const night = await openApp(browser, p, { dark: true }); await night.page.getByText('Your share of').waitFor(); await night.fits(); await night.shot('shared'); await night.tap('Money in'); await night.page.getByRole('heading', { name: 'Owed to you' }).waitFor(); await night.fits(); await night.shot('owed');
  }),
});

group('Refunds and cash in a browser', {
  'Settle a refund and count the cash, at 360 px, light and dark': (p) => inBrowser(async (browser) => {
    planned(p); await p.tcb(-150000, 850000, 'QR AO KHOAC'); await p.tcb(-300000, 550000, 'RUT TIEN ATM'); await p.tcb(50000, 600000, 'HOAN TIEN AO'); await p.tcb(90000, 690000, 'SHOPBACK VIETNAM');
    const { page, errors, tap, fits, shot } = await openApp(browser, p); const sheet = page.locator('#sheet');
    await page.getByRole('button', { name: /^To check/ }).click(); await page.getByRole('button', { name: /HOAN TIEN AO/ }).click(); await fits(); await shot('refund', '#sheet'); await sheet.getByRole('button', { name: 'The shop refunded it' }).click(); await page.getByText('50.000đ taken off QR AO KHOAC.').waitFor();
    assert.equal(sql(`select amount || '+' || refunded from spendings where user_id = '${p.id}'`), '100000+50000'); await tap('All'); await page.getByText('50.000đ of 150.000đ refunded').waitFor();
    await page.getByRole('button', { name: /QR AO KHOAC/ }).click(); await sheet.getByText('so 100.000đ is left').waitFor(); await fits(); await tap('Save'); await page.getByText('Changes saved.').waitFor(); assert.equal(sql(`select amount || '+' || refunded from spendings where user_id = '${p.id}'`), '100000+50000');
    await tap('Money in'); assert.equal(await page.locator('main .big').textContent(), '690.000đ'); await page.getByText('Cashback, not counted').waitFor(); await fits(); await shot('returned');
    await page.getByRole('button', { name: /^Cash Not counted/ }).click(); await sheet.getByRole('textbox').fill('200k'); await fits(); await shot('cash', '#sheet'); await tap('Save'); await page.getByText('You have 200.000đ in cash.').waitFor(); assert.equal(await page.locator('main .big').textContent(), '890.000đ');
    await page.getByRole('button', { name: /^Techcombank …1234/ }).click(); await sheet.getByRole('textbox').fill('650k'); await fits(); await shot('balance', '#sheet'); await tap('Save'); await page.getByText('Techcombank …1234 has 650.000đ.').waitFor(); assert.equal(await page.locator('main .big').textContent(), '850.000đ');
    await tap('Add an account'); await sheet.getByLabel('Name').fill('MoMo'); await sheet.getByLabel('How much is in it?').fill('50k'); await tap('Save'); await page.getByText('MoMo has 50.000đ.').waitFor(); assert.equal(await page.locator('main .big').textContent(), '900.000đ'); await fits(); await shot('accounts');
    await tap('Report'); assert.equal(await page.locator('main .big').first().textContent(), '900.000đ'); await fits(); assert.deepEqual(errors, []);
    const night = await openApp(browser, p, { dark: true }); await night.tap('Money in'); await night.page.getByText('Cashback, not counted').waitFor(); await night.fits(); await night.shot('returned');
  }),
});

group('The types and budgets in a browser', {
  'Details: type, who it was for and objective': (p) => inBrowser(async (browser) => {
    planned(p); await p.tcb(-480000, 700000, 'lau voi Lan');
    const { page, errors, tap, fits, shot } = await openApp(browser, p);
    await page.getByRole('button', { name: /lau voi Lan/ }).click(); await page.getByText('Someone else').click(); await page.getByText(/Counts in Giving, not in Food/).waitFor(); await fits(); await shot('details', '#sheet');
    await tap('Save'); await page.getByText('Changes saved.').waitFor(); await page.getByText('Giving, Eating out').waitFor(); assert.equal(sql(`select given from spendings where user_id = '${p.id}'`), 't');
    await page.getByRole('button', { name: /lau voi Lan/ }).click(); await page.locator('#sheet').getByText('Business', { exact: true }).click(); assert.equal(await page.getByText('Someone else').count(), 0); assert.equal(await page.locator('.types [aria-pressed=true]').textContent(), 'Meals'); await tap('Save'); await page.locator('#sheet').waitFor({ state: 'hidden' });
    assert.equal(sql(`select o.kind || ' ' || s.given || ' ' || l.name from spendings s join objectives o on o.id = s.objective_id join labels l on l.id = s.label_id where s.user_id = '${p.id}'`), 'business false Meals');
    await page.getByRole('textbox').first().fill('300k dinner for friends'); await tap('Add'); await page.getByText(/It counts in Giving/).waitFor();
    await page.getByRole('textbox').first().click(); await tap('Enter details'); await page.getByLabel('Amount').fill('50k'); await page.getByLabel('Note').fill('gội đầu'); assert.equal(await page.locator('.types [aria-pressed=true]').textContent(), 'Self-care'); await tap('Save'); await page.getByText('Saved 50.000đ.').waitFor();
    assert.deepEqual(errors, []);
  }),
  'A scanned receipt goes to the chosen objective, and the report shows all together': (p) => inBrowser(async (browser) => {
    planned(p); await p.say('200k ads for business');
    const { page, errors, tap, fits, shot } = await openApp(browser, p);
    const image = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 900; c.height = 620; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 620); g.fillStyle = '#000'; g.font = '40px sans-serif';
      [['QUÁN MẪU', ''], ['Cơm gà', '65.000'], ['Trà đá', '10.000'], ['Tổng cộng', '75.000']].forEach(([l, r], i) => { g.fillText(l, 60, 120 + i * 110); g.fillText(r, 640, 120 + i * 110); });
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.locator('input[type=file]').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') });
    await page.getByRole('button', { name: 'Confirm' }).waitFor({ timeout: 25000 }); await fits(); await shot('scan', '#sheet');
    assert.equal(await page.getByLabel('Total').inputValue(), '75.000'); await page.locator('#sheet').getByText('Someone else').click(); await page.locator('#sheet').getByText('Business', { exact: true }).click(); assert.equal(await page.locator('#sheet').getByText('Someone else').isVisible(), false); await tap('Confirm'); await page.getByText('Saved 75.000đ in Business.').waitFor();
    await tap('Report'); await page.getByText('Where it went').waitFor(); await fits(); await shot('report-month'); await tap('Week'); await tap('All'); await page.getByText('By objective').waitFor(); assert.equal(await page.locator('main .big').textContent(), '275.000đ'); await fits(); await shot('report-together');
    await page.getByRole('button', { name: /^Personal ?0đ/ }).click(); assert.equal(await page.getByText('By objective').count(), 0);
    assert.equal(sql(`select given from spendings where user_id = '${p.id}' and source = 'image'`), 'f');
    // The same receipt, paid for friends.
    await tap('Money out'); await tap('All'); await page.locator('input[type=file]').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') }); await page.getByRole('button', { name: 'Confirm' }).waitFor({ timeout: 25000 });
    await page.locator('#sheet').getByText('Personal', { exact: true }).click(); await page.locator('#sheet').getByText('Someone else').click(); await tap('Confirm'); await page.getByText(/It counts in Giving/).waitFor(); await page.getByText('Giving, Eating out').first().waitFor();
    // The reader writes notes about its settings and the image as errors.
    assert.deepEqual(errors.filter((e) => !/^(Warning: Parameter not found|Estimating resolution|Detected \d+ diacritics|Image too small|Line cannot)/.test(e)), []);
  }),
  'The new month: opened from Telegram, set, and December unchanged': (p) => inBrowser(async (browser) => {
    planned(p); spent(p, 3200000, 'Eating out', 'personal', '2026-12-28'); spent(p, 200000, 'Self-care', 'personal', '2026-12-28');
    const { page, errors, tap, fits, shot } = await openApp(browser, p, { at: '2026-12-31T22:05:00+07:00', path: '#budget' });
    await page.getByRole('heading', { name: /January budget/ }).waitFor(); assert.equal(await page.getByLabel('To use in January').inputValue(), '15.000.000'); await page.getByText('Over', { exact: true }).waitFor(); await fits(); await shot('january');
    await page.getByLabel('Not split in Food, in January').fill('3tr1'); await tap('Use this for January'); await page.getByText(/off your labels/).waitFor();
    await page.getByLabel('Not split in Essentials, in January').fill('8tr9'); await tap('Use this for January'); await page.getByText(/January’s budget is set/).waitFor(); assert.equal(january(p), '15000000 8900000');
    assert.match(await page.locator('main').textContent(), /Essentials9\.000\.000đ/); await tap('Change January’s budget'); assert.equal(await page.getByLabel('Not split in Food, in January').inputValue(), '3.100.000');
    assert.deepEqual(errors.filter((e) => !e.includes('off your labels')), []);
    const next = await openApp(browser, p, { at: '2027-01-05T09:00:00+07:00' }); await next.tap('Budget'); assert.match(await next.page.locator('main').textContent(), /Essentials8\.900\.000đ/); assert.equal(await next.page.getByText('has no budget yet').count(), 0);
  }),
  'Each label gets an amount, for Personal then Family, and Money out follows it': (p) => inBrowser(async (browser) => {
    suggested(p); for (const [amount, label, kind] of [[1650000, 'Eating out', 'personal'], [420000, 'Cafés & bars', 'personal'], [900000, 'Shopping', 'personal'], [3000000, 'Groceries', 'family']]) spent(p, amount, label, kind, '2026-12-20');
    const at = '2027-01-01T09:00:00+07:00'; const { page, errors, tap, fits, shot } = await openApp(browser, p, { at }); await page.getByText('January has no budget yet').waitFor(); await tap('Set budget');
    await page.getByRole('heading', { name: 'January budget, Personal' }).waitFor(); const rest = () => page.locator('.settle p').textContent();
    const put = async (label, text) => { const box = page.getByLabel(`${label}, in January`, { exact: true }); await box.fill(text); await box.blur(); };
    assert.match(await rest(), /Left to give out0đ/); await put('Transport', '800k'); await put('Subscriptions', '450k'); await put('Home bills', '1tr2');
    assert.equal(await page.getByLabel('Not split in Essentials, in January').inputValue(), '5.050.000'); assert.match(await rest(), /Left to give out0đ/);
    await put('Not split in Essentials', '4tr'); assert.match(await rest(), /Left to give out1\.050\.000đ/); await put('Eating out', '1tr5'); assert.match(await rest(), /Too much by450\.000đ/);
    await put('Not split in Essentials', '2tr'); await put('Cafés & bars', '400k'); await put('Fashion', '500k'); await put('Investment', '1tr'); await fits(); await shot('plan-personal'); await page.screenshot({ path: `${LAB}/plan-view.png` });
    await page.getByRole('button', { name: 'Add a label to Wellbeing' }).click(); await page.locator('#sheet').getByLabel('Name').fill('Skincare'); await page.locator('#sheet').getByLabel('Monthly amount').fill('200k'); await tap('Save'); await page.getByLabel('Skincare, in January').waitFor(); assert.equal(await page.getByLabel('Eating out, in January').inputValue(), '1.500.000');
    await tap('Save, then Family'); await page.getByRole('heading', { name: 'January budget, Family' }).waitFor(); await put('Groceries', '3tr5'); await put('Eating out', '1tr'); await put('Fashion', '500k'); await put('Investment', '1tr'); await fits(); await shot('plan-family'); await tap('Use this for January'); await page.getByText('January’s budget is set for Family.').waitFor();
    const amounts = (month) => sql(`select string_agg(o.kind || ' ' || l.name || ' ' || (b.labels ->> l.id::text), ', ' order by o.position, l.name) from month_budgets b join objectives o on o.id = b.objective_id join labels l on b.labels ? l.id::text where b.user_id = '${p.id}' and b.month = '${month}' and b.labels ->> l.id::text is not null`);
    assert.equal(amounts('2027-01-01'), 'personal Cafés & bars 400000, personal Eating out 1500000, personal Fashion 500000, personal Home bills 1200000, personal Investment 1000000, personal Skincare 200000, personal Subscriptions 450000, personal Transport 800000, family Eating out 1000000, family Fashion 500000, family Groceries 3500000, family Investment 1000000'); assert.equal(amounts('2026-12-01'), '');
    for (const [amount, label, kind, note] of [[380000, 'Eating out', 'personal', 'com tam'], [430000, 'Cafés & bars', 'personal', 'wine bar'], [120000, 'Transport', 'personal', 'grab'], [450000, 'Subscriptions', 'personal', 'netflix'], [320000, 'Fashion', 'personal', 'ao moi'], [1250000, 'Groceries', 'family', 'sieu thi'], [1000000, 'Investment', 'personal', 'chung chi quy'], [90000, 'Shopping', 'personal', 'shopee']]) spent(p, amount, label, kind, '2027-01-01', note);
    for (const dark of [false, true]) {
      const next = await openApp(browser, p, { at, dark }); await next.page.getByRole('heading', { name: 'Budget', exact: true }).waitFor(); await next.fits(); await next.shot('out-all'); await next.page.locator('main .list button').filter({ hasText: 'Personal' }).first().click();
      await next.page.getByText('Over by 30.000đ').waitFor(); await next.fits(); await next.shot('out-personal'); await next.page.locator('main .list button').filter({ hasText: /^Eating out/ }).first().click(); await next.page.locator('.picked').getByText('Eating out').waitFor(); const text = await next.page.locator('main').textContent(); assert.match(text, /com tam/); assert.doesNotMatch(text, /wine bar/); await next.shot('out-line');
      await next.tap('Show all spending'); await next.page.getByText('wine bar').waitFor(); await next.page.getByRole('button', { name: /^Show all \d+$/ }).click(); await next.page.getByText('Done', { exact: true }).first().waitFor(); await next.fits(); await next.shot('out-lines');
      if (!dark) { await next.page.getByRole('textbox').first().fill('120k bun cha'); await next.tap('Add'); await next.page.getByText('Eating out: 1.000.000đ left of 1.500.000đ.').waitFor(); await next.tap('Undo'); await next.page.getByText('Removed.').waitFor(); }
      await next.tap('Budget'); await next.fits(); await next.shot('budget-after'); await next.tap('Change January’s budget'); assert.equal(await next.page.getByLabel('Fashion, in January').inputValue(), '500.000'); await next.fits(); await next.shot('plan-again'); await next.tap('Budget'); assert.deepEqual(next.errors, []);
      await next.tap('Money out'); await next.tap('Previous month'); await next.page.getByText('December 2026').waitFor(); assert.doesNotMatch(await next.page.locator('main').textContent(), /Over by 30/); await next.close();
    }
    assert.deepEqual(errors, []);
  }),
  'A suggested split puts the emergency fund first, keeps what is typed, and can be undone': (p) => inBrowser(async (browser) => {
    suggested(p); spent(p, 1234000, 'Home bills', 'family', '2026-12-20'); const at = '2027-01-01T09:00:00+07:00'; const { page, errors, tap, fits, shot } = await openApp(browser, p, { at }); await tap('Budget'); await page.getByRole('button', { name: 'Family', exact: true }).click(); await tap('Change January’s budget');
    const value = (label) => page.getByLabel(`${label}, in January`, { exact: true }).inputValue(); const put = async (label, text) => { const box = page.getByLabel(label, { exact: true }); await box.fill(text); await box.blur(); };
    await page.getByRole('heading', { name: 'January budget, Family' }).waitFor(); assert.equal(await page.locator('.plan .section h2').first().textContent(), 'Safety'); await fits(); await shot('suggest-before');
    await tap('Suggest a split'); await page.getByText('20.000.000đ is split').waitFor(); assert.deepEqual([await value('Emergency fund'), await value('Home bills'), await value('Rent')], ['4.000.000', '1.240.000', '']); assert.match(await page.locator('.settle p').textContent(), /Left to give out0đ/); await fits(); await shot('suggest-family');
    await put('Rent, in January', '5tr'); await put('Childcare, in January', ''); await tap('Fit the rest again'); assert.deepEqual([await value('Emergency fund'), await value('Rent'), await value('Childcare')], ['4.000.000', '5.000.000', '']); assert.match(await page.locator('.settle p').textContent(), /Left to give out0đ/);
    await put('To use in January', '25tr'); assert.equal(await value('Emergency fund'), '5.000.000'); assert.equal(await value('Rent'), '5.000.000'); assert.match(await page.locator('.settle p').textContent(), /Left to give out0đ/);
    await tap('Fit the rest again'); await tap('Undo'); assert.equal(await value('Emergency fund'), '5.000.000'); await tap('Use this for January').catch(() => {}); if (await page.getByText('January’s budget is set for Family.').count() === 0) await tap('Save, then Personal'); await page.getByText('January’s budget is set for Family.').waitFor();
    assert.equal(sql(`select b.monthly_amount || ' ' || (b.labels ->> l.id::text) || ' ' || (b.wallets ->> w.id::text) from month_budgets b join labels l on b.labels ? l.id::text join wallets w on w.id = l.wallet_id where b.user_id = '${p.id}' and b.month = '2027-01-01' and l.name = 'Emergency fund'`), '25000000 5000000 5000000');
    const night = await openApp(browser, p, { at, dark: true }); await night.page.locator('main .list button').filter({ hasText: 'Family' }).first().click(); assert.match(await night.page.locator('main .list button').first().textContent(), /Emergency fund/); await night.fits(); await night.shot('suggest-out'); await night.tap('Budget'); await night.tap('Change January’s budget'); await night.tap('Suggest a split'); await night.fits(); await night.shot('suggest-family'); assert.deepEqual([...errors, ...night.errors], []);
  }),
  'The month-end report compares shares, and the next month learns from them': (p) => inBrowser(async (browser) => {
    suggested(p); const plan = { 'Emergency fund': 4000000, 'Home bills': 2000000, Groceries: 6000000, 'Eating out': 3000000, Childcare: 3000000, Transport: 2000000 };
    sql(`insert into month_budgets (user_id, objective_id, month, monthly_amount, wallets, labels) select '${p.id}', o.id, '2027-01-01', 20000000, (select jsonb_object_agg(w.id, (select sum(x.value::bigint) from labels l join jsonb_each_text('${JSON.stringify(plan)}') x on x.key = l.name where l.wallet_id = w.id)) from wallets w where w.objective_id = o.id), (select jsonb_object_agg(l.id, x.value::bigint) from labels l join wallets w on w.id = l.wallet_id join jsonb_each_text('${JSON.stringify(plan)}') x on x.key = l.name where w.objective_id = o.id) from objectives o where o.user_id = '${p.id}' and o.kind = 'family'`);
    for (let d = 1; d <= 20; d++) spent(p, 260000, 'Groceries', 'family', `2027-01-${String(d).padStart(2, '0')}`);
    for (const [amount, label] of [[4000000, 'Emergency fund'], [1800000, 'Home bills'], [4600000, 'Eating out'], [3000000, 'Childcare'], [600000, 'Transport']]) spent(p, amount, label, 'family', '2027-01-20');
    for (const dark of [false, true]) {
      const { page, errors, tap, fits, shot, close } = await openApp(browser, p, { at: '2027-01-31T21:00:00+07:00', dark }); await tap('Report'); await page.getByRole('button', { name: 'Family' }).first().click(); await page.getByText('Planned and actual').waitFor();
      const text = await page.locator('main').textContent(); assert.match(text, /800\.000đ left, 4%/); assert.match(text, /Eating out23%Planned 15%, 1\.600\.000đ more/); assert.match(text, /Transport3%Planned 10%, 1\.400\.000đ less/); await fits(); await shot('shares');
      await tap('Plan February from this'); await page.getByRole('heading', { name: /February budget/ }).waitFor(); await close(); assert.deepEqual(errors, []);
    }
    const early = await openApp(browser, p, { at: '2027-01-20T09:00:00+07:00' }); await early.tap('Report'); await early.page.getByText('Where it went').waitFor(); assert.equal(await early.page.getByText('Planned and actual').count(), 0); await early.close();
    const { page, errors, tap, fits, shot } = await openApp(browser, p, { at: '2027-02-02T09:00:00+07:00' }); await tap('Report'); await tap('See how January ended'); await page.getByText('Planned and actual').waitFor();
    await tap('Budget'); await page.getByRole('button', { name: 'Family', exact: true }).click(); await tap('Set budget'); await page.getByRole('heading', { name: /February budget/ }).waitFor(); await tap('Save, then Family'); await page.getByRole('heading', { name: 'February budget, Family' }).waitFor();
    await page.getByText(/Get a suggestion from January/).waitFor(); await tap('Suggest a split'); await page.getByText('20.000.000đ is split').waitFor(); const value = (label) => page.getByLabel(`${label}, in February`, { exact: true }).inputValue();
    assert.deepEqual([await value('Groceries'), await value('Eating out'), await value('Transport'), await value('Home bills')], ['5.600.000', '3.800.000', '1.300.000', '1.800.000']); assert.equal(await value('Emergency fund'), '4.500.000'); assert.match(await page.locator('.settle p').textContent(), /Left to give out0đ/); await fits(); await shot('learned'); assert.deepEqual(errors, []);
  }),
  'Changing a label’s amount keeps the months before, and Telegram says what is left': (p) => inBrowser(async (browser) => {
    planned(p); const { page, tap } = await openApp(browser, p); await tap('Budget'); await page.getByRole('button', { name: /^Food/ }).click(); await page.getByRole('button', { name: /^Eating out/ }).click(); await page.getByLabel('Monthly amount').fill('1tr'); await tap('Save'); await page.getByText('Saved.').waitFor();
    assert.equal(sql(`select monthly_limit is null from labels where user_id = '${p.id}' and name = 'Eating out' and wallet_id in (select id from wallets where name = 'Food')`), 't'); await p.say('45k lunch'); assert.match(texts(p.read()), /Eating out: 955\.000đ left of 1\.000\.000đ/);
  }),
  'The card in the app keeps the same budget with one tap': (p) => inBrowser(async (browser) => {
    planned(p); const { page, tap, shot } = await openApp(browser, p, { at: '2026-12-31T09:00:00+07:00' }); await page.getByText('January starts tomorrow').waitFor(); await shot('due'); await tap('Keep the same'); await page.getByText(/January has the same budget/).waitFor(); assert.equal(january(p), '15000000 9000000'); assert.equal(await page.getByText('January starts tomorrow').count(), 0);
  }),
  'Changing amounts in Budget keeps them for this month on': (p) => inBrowser(async (browser) => {
    planned(p); const { page, tap } = await openApp(browser, p); await tap('Budget'); await page.getByRole('button', { name: /^Essentials/ }).click(); await tap('Edit wallet'); await page.getByLabel('Monthly amount').fill('8tr'); await tap('Save'); await page.getByText('Saved.').waitFor();
    assert.match(await page.locator('main').textContent(), /of 8\.000\.000đ/); assert.match(sql(`select wallets::text from month_budgets where user_id = '${p.id}'`), /8000000/);
  }),
  'First-time setup, every screen in both colours': (p) => inBrowser(async (browser) => {
    for (const dark of [false, true]) {
      sql(`delete from objectives where user_id = '${p.id}'; delete from labels where user_id = '${p.id}'; delete from settings where user_id = '${p.id}'`);
      const { page, errors, tap, fits, shot, close } = await openApp(browser, p, { dark });
      await page.getByText('Start setup').waitFor(); await fits(); await shot('setup-1'); await tap('Start setup'); await page.getByText('What are you planning for?').waitFor(); await fits(); await shot('setup-2'); await tap('Continue'); await page.getByLabel('Monthly amount').fill('20tr'); await fits(); await shot('setup-3'); await tap('Continue');
      await page.getByText('Your 8 wallets').waitFor(); await fits(); await shot('setup-4'); await tap('Use 8 wallets'); await page.getByText('Split your 20.000.000đ').waitFor(); await fits(); await shot('setup-5'); await tap('Continue'); await page.getByText('Set your targets').waitFor(); await fits(); await shot('setup-6'); await tap('Continue');
      await page.getByText('Log your first spending').waitFor(); await page.getByRole('textbox').fill('300k dinner for friends'); await fits(); await shot('setup-7'); await tap('Save and finish'); await page.getByText('Your wallets are ready.').waitFor();
      assert.equal(sql(`select (select given from spendings where user_id = '${p.id}' order by created_at desc limit 1) || ' ' || (select monthly_amount from month_budgets where user_id = '${p.id}')`), 'true 20000000'); assert.deepEqual(errors, []); await close();
    }
  }),
  'Every other screen, in both colours': (p) => inBrowser(async (browser) => {
    planned(p); await p.tcb(-120000, 9000000, 'goi dau'); await p.say('480k lẩu cho bạn'); await p.say('300k ads for business'); await p.say('55k highlands'); await p.say('500k quỹ khẩn cấp'); await p.say('90k grab');
    for (const dark of [false, true]) {
      const { page, errors, tap, fits, shot, close } = await openApp(browser, p, { dark });
      await page.getByText('Giving, Eating out').waitFor(); await fits(); await shot('all-out'); await tap('Personal'); await fits(); await shot('all-personal');
      for (const tab of ['Budget', 'Report', 'Supplies']) { await tap(tab); await fits(); await shot(`all-${tab.toLowerCase()}`); }
      await tap('Budget'); await page.getByRole('button', { name: /^Giving/ }).click(); await page.getByText('Paid for other people').waitFor(); await fits(); await shot('all-giving');
      await tap('Money out'); await tap('Alerts'); await page.getByText('Set the next month’s budget').waitFor(); await shot('all-alerts', '#sheet'); await tap('Close'); await tap('Account'); await page.getByText(dark ? 'Light' : 'Dark', { exact: true }).click();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), dark ? 'light' : 'dark'); await shot('all-account', '#sheet'); assert.deepEqual(errors, []); await close();
    }
  }),
});

group('The app in a browser', {
  'Opens from the phone without a connection, and asks for each day once': (p) => inBrowser(async (browser) => {
    planned(p); await p.say('45k lunch');
    const { page, close } = await openApp(browser, p, { path: '' }); await page.getByText('Left to spend in').waitFor(); await page.waitForLoadState('networkidle'); const asked = [];
    page.on('request', (r) => r.url().includes('/rest/v1/') && r.method() === 'GET' && asked.push(new URL(r.url()).pathname.split('/').pop()));
    await page.goto('http://127.0.0.1:4173/'); await page.getByText('Left to spend in').waitFor();
    assert.equal(asked.filter((t) => t === 'spendings').length, 2, 'the days, and the latest choices'); assert.equal(asked.filter((t) => t === 'movements').length, 1);
    await page.evaluate(() => navigator.serviceWorker.ready); await page.context().setOffline(true); await page.reload();
    await page.getByText('No connection. Check your internet and try again.').first().waitFor(); await page.context().setOffline(false); await tapAgain(page); await page.getByText('Left to spend in').waitFor(); await close();
  }),
  'Money out and Money in, at 360 px, light and dark': async (p) => {
    await p.tcb(12000000, 15000000, 'CONG TY ABC <b>luong</b>'); await p.msb(-1000, 2000000, 'phi'); await p.press('Undo');
    await p.tcb(-3000000, 12000000, 'chuyen tien'); await p.msb(3000000, 5000000, 'chuyen tien');
    await p.tcb(-45000, 11955000, 'THANH TOAN QUA MOCA'); await p.grab(45000); await p.tcb(-10000, 11913000, 'gui xe'); await p.say('200k lunch for business'); await p.say('20k banh mi');
    const { chromium } = createRequire('/')('playwright');
    const browser = await chromium.launch();
    try {
      for (const colorScheme of ['light', 'dark']) {
        const context = await browser.newContext({ viewport: { width: 360, height: 780 }, timezoneId: 'Asia/Ho_Chi_Minh', deviceScaleFactor: 2 });
        await context.addInitScript(([token, id, theme]) => { localStorage.setItem('theme', theme); localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: token, refresh_token: 'r', token_type: 'bearer', expires_in: 99999999, expires_at: 9999999999, user: { id, email: 'a@example.com' } })); }, [sign({ role: 'authenticated', sub: p.id, exp: 9999999999 }), p.id, colorScheme]);
        const page = await context.newPage(); const errors = [];
        page.setDefaultTimeout(8000);
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text())); page.on('pageerror', (e) => errors.push(String(e)));
        const tap = (name) => page.getByRole('button', { name, exact: true }).click();
        const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        const rows = page.locator('main .list > li');
        const shot = async (name) => { await page.evaluate(() => { document.querySelector('#tabs').style.position = 'static'; const t = document.querySelector('#toast'); if (t.matches(':popover-open')) t.hidePopover(); }); await page.screenshot({ path: `${LAB}/${name}-${colorScheme}.png`, fullPage: true }); await page.evaluate(() => { document.querySelector('#tabs').style.position = ''; }); };
        await page.goto('http://localhost:4173'); await page.getByText('Techcombank and Grab').first().waitFor();
        await fits(); await shot('out');
        assert.equal(await page.locator('main .big').textContent(), '275.000đ'); await page.getByText('2 of 4 with a bank record').waitFor();
        assert.equal(await page.locator('.tile.business').count(), 1);
        await tap('Business'); assert.equal(await rows.count(), 1); await shot('out-business');
        await page.getByRole('button', { name: /^To check/ }).click(); assert.equal(await rows.count(), colorScheme === 'light' ? 3 : 2);
        await tap('Not counted'); assert.equal(await rows.count(), 2);
        await tap('All'); await page.getByRole('button', { name: /GrabFood/ }).click(); await page.locator('#sheet').getByText('Techcombank and Grab').first().waitFor(); await tap('Close');
        if (colorScheme === 'light') { // typed in the app, then a bank payment marked as a transfer and back
          await page.getByRole('textbox').first().fill('30k ads for business'); await tap('Add'); await page.getByText('Saved 30.000đ in Business.').waitFor(); assert.equal(await page.locator('.tile.business').count(), 2);
          await page.getByRole('button', { name: /gui xe/ }).click(); await tap('This was my own transfer'); await page.locator('#sheet').getByRole('button', { name: 'This was my own transfer' }).click(); await page.getByText('Marked as your own').waitFor();
          assert.equal(await page.getByRole('button', { name: /gui xe/ }).count(), 0);
          await tap('Money in'); await page.getByRole('button', { name: /Techcombank to your account/ }).click(); await tap('This wasn’t a transfer'); await page.getByText('No longer a transfer.').waitFor();
          sql(`delete from spendings where user_id = '${p.id}' and note like '%ads%'`);
        }
        await tap('Money in'); await page.getByText('CONG TY ABC <b>luong</b>').waitFor(); await fits(); await shot('in');
        assert.equal(await page.locator('main .big').textContent(), '16.913.000đ');
        await page.getByText('12.000.000đ', { exact: true }).first().waitFor();
        for (const tab of ['Budget', 'Report', 'Supplies']) { await tap(tab); await fits(); }
        await tap('Money in'); await tap('Previous month'); await page.getByText('No money in this month.').waitFor();
        assert.deepEqual(errors, []);
        await context.close();
      }
    } finally { await browser.close(); }
  },
});

// ---------- Run ----------
let failed = 0;
try {
  for (let i = 0; i < 80; i += 1) { try { await fetch(BOT); await fetch('http://127.0.0.1:3001/'); break; } catch { await wait(500); } }
  let title = '';
  const only = process.argv[3];
  for (const s of scenarios.filter((x) => !only || x.name.includes(only) || x.title.includes(only))) {
    if (s.title !== title) console.log(`\n${title = s.title}`);
    try { await s.test(person()); console.log(`  ok    ${s.name}`); } catch (error) { failed += 1; telegramFails = 0; databaseFails = false; console.log(`  FAIL  ${s.name}\n        ${String(error.message).split('\n').filter(Boolean).slice(0, 8).join('\n        ')}`); }
  }
  console.log(`\n${scenarios.length} scenarios, ${failed} failed`);
} finally {
  children.forEach((c) => c.kill()); server.close(); server.closeAllConnections();
}
process.exit(failed ? 1 : 0);
