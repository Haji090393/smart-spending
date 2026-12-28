// The rest of the app: signing in, adding and changing everything, and every
// figure of the reports. The expected amounts are worked out by hand in the
// comments, so that they don't repeat a mistake of the app.
import assert from 'node:assert/strict';

export function appScenarios({ group, sql, planned, openApp, inBrowser, botClock, texts, sha, sign, APP }) {
  const NOW = '2026-12-20T05:00:00Z'; // Sunday noon in Vietnam
  const count = (p, where = 'true') => Number(sql(`select count(*) from spendings where user_id = '${p.id}' and ${where}`));
  const big = (page) => page.locator('main .big').first().textContent();
  const toast = (page, text) => page.locator('#toast').getByText(text).waitFor();
  const label = (p, name, kind = 'personal') => `(select l.id from labels l join wallets w on w.id = l.wallet_id join objectives o on o.id = w.objective_id where l.user_id = '${p.id}' and l.name = '${name}' and o.kind = '${kind}')`;
  const spent = (p, rows) => sql(rows.map(([day, amount, name, kind = 'personal']) => `insert into spendings (user_id, label_id, objective_id, amount, note, spent_on, created_at) select '${p.id}', l.id, w.objective_id, ${amount}, '${name}', '${day}', '${day}T05:00:00Z' from labels l join wallets w on w.id = l.wallet_id where l.id = ${label(p, name, kind)};`).join('\n'));
  const twice = async (button) => { await button.click(); await button.click(); };
  const clean = (errors) => assert.deepEqual(errors, []);

  // Personal: 15.000.000 a month, 1.500.000 of it set aside, so 13.500.000 to spend. Business: 5.000.000.
  const history = (p) => {
    planned(p);
    sql(`update objectives set weekly_goal = 1000000 where user_id = '${p.id}' and kind = 'personal'; update month_budgets set weekly_goal = 1000000 where user_id = '${p.id}'; update objectives set monthly_amount = 5000000 where user_id = '${p.id}' and kind = 'business';
      insert into labels (user_id, wallet_id, name, fixed, monthly_limit, position) select '${p.id}', id, n, true, a, 20 from wallets, (values ('Rent', 4000000), ('Home bills', 500000)) v (n, a) where user_id = '${p.id}' and name = 'Essentials'`);
    for (const m of ['2026-09', '2026-10', '2026-11']) spent(p, [[`${m}-01`, 4000000, 'Rent'], ...['02', '05', '09', '13', '18'].map((d) => [`${m}-${d}`, 100000, 'Eating out']), [`${m}-25`, 200000, 'Eating out'], [`${m}-10`, 200000, 'Transport']]);
    spent(p, [['2026-12-05', 4000000, 'Rent'], ...['02', '04', '06', '08', '10', '12', '14', '15', '16', '17'].map((d) => [`2026-12-${d}`, 100000, 'Eating out']), ['2026-12-09', 2000000, 'Shopping'], ['2026-12-18', 200000, 'Transport'], ['2026-12-15', 500000, 'Emergency fund'], ['2026-12-10', 600000, 'Meals', 'business']]);
  };

  group('Every figure of the reports, in a browser', {
    'The month: speed, left over, how it is worked out, and what changed': (p) => inBrowser(async (browser) => {
      history(p); const { page, errors, tap, fits, shot } = await openApp(browser, p, { at: NOW });
      // Spent: 4.000 + 1.000 + 2.000 + 200 = 7.200 (thousand) in Personal and 600 in Business. Plans 13.500 + 5.000. Left 10.700.
      await page.getByText('Left to spend in December').waitFor(); assert.equal(await big(page), '10.700.000đ'); await page.getByText('Spent 7.800.000đ of 18.500.000đ').waitFor();
      await tap('Budget'); assert.equal(await big(page), '6.300.000đ'); await page.getByText('Spent 7.200.000đ of 13.500.000đ. 11 days to go.').waitFor();
      await tap('Report'); await page.getByRole('button', { name: /^Personal/ }).first().click();
      // Bills to pay 500. Everyday without the large purchase: 1.200 in 20 days = 60 a day. 13.500 - 7.200 - 500 - 11 x 60 = 5.140.
      assert.equal(await big(page), '5.140.000đ'); await page.getByText('Spend up to 527.000đ a day to end on plan.').waitFor(); // 5.800 / 11
      await page.getByText('60.000đ', { exact: true }).waitFor(); await page.getByText('a day, 166.000đ under plan').waitFor(); // (13.500 - 6.500) / 31 = 226
      const row = (name) => page.locator('main .change').filter({ hasText: name });
      assert.match(await row('Eating out').textContent(), /10 times, usually 5.*\+500k/); assert.match(await row('Shopping').textContent(), /Once, new this month.*\+2tr/);
      assert.equal(await page.locator('main .change').filter({ hasText: 'Rent' }).count(), 0); await page.getByText('1 about the same').click(); await row('Transport').waitFor(); await fits(); await shot('full-month');
      await tap('By 31 December, at this speed'); const sums = await page.locator('#sheet .sums').first().textContent();
      for (const text of ['13.500.000đ', '−7.200.000đ', '−500.000đ', '11 more days at about 60.000đ−660.000đ', 'Left over5.140.000đ']) assert.ok(sums.includes(text), `${text} in ${sums}`);
      await page.locator('#sheet').getByText('Large purchases of 2.000.000đ count once').waitFor(); await tap('Close');
      // All together: 5.140 + (5.000 - 600).
      await tap('All'); assert.equal(await big(page), '9.540.000đ');
      // November: 13.500 - 4.000 - 700 - 200 = 8.600. Rent counts in a finished month.
      await page.getByRole('button', { name: /^Personal/ }).first().click(); await tap('Previous month'); await page.getByText('November 2026').waitFor(); await page.getByText('Spent 4.900.000đ of 13.500.000đ').waitFor(); assert.equal(await big(page), '8.600.000đ'); clean(errors);
    }),
    'The week: total, goal, days, labels and tips, the same in the app and Telegram': async (p) => {
      history(p); botClock(NOW);
      try { p.read(); await p.say('/week'); const text = texts(p.read()); assert.match(text, /This week, Personal: 600\.000đ\n400\.000đ left of your 1\.000\.000đ goal/); assert.match(text, /Set aside: 500\.000đ/); } finally { botClock(); }
      await inBrowser(async (browser) => {
        const { page, errors, tap, fits, shot } = await openApp(browser, p, { at: NOW });
        await tap('Report'); await tap('Week'); await page.getByRole('button', { name: /^Personal/ }).first().click();
        // 14 to 20 December: 4 x 100 + 200. The week before: 3 x 100 + 2.000.
        assert.equal(await big(page), '600.000đ'); await page.getByText('400.000đ left of your 1.000.000đ goal').waitFor(); await page.getByText('1.700.000đ less than the same days last week.').waitFor(); await page.getByText('You also set aside 500.000đ.').waitFor();
        await page.getByRole('button', { name: /^Fri,? 18 Dec: 200\.000đ$/ }).click(); await page.getByText('67% of the week').waitFor(); await page.getByText('33% of the week').waitFor(); await fits(); await shot('full-week');
        await tap('Previous week'); await page.getByText('1.300.000đ over').first().waitFor(); assert.equal(await big(page), '2.300.000đ');
        // 30 November to 6 December: 3 x 100, and rent stays out.
        await tap('Previous week'); await page.getByText('Fixed costs of 4.000.000đ are not counted here.').waitFor(); assert.equal(await big(page), '300.000đ'); clean(errors);
      });
    },
    'All screens and the database agree on a random month': (p) => inBrowser(async (browser) => {
      history(p); let seed = 7; const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
      const names = ['Eating out', 'Transport', 'Groceries', 'Shopping', 'Emergency fund', 'Cafés & bars', 'Gifts'];
      spent(p, Array.from({ length: 150 }, () => [`2026-12-${String(1 + random(20)).padStart(2, '0')}`, 1000 * (1 + random(400)), names[random(names.length)]]));
      sql(`update spendings set given = true where user_id = '${p.id}' and spent_on >= '2026-12-01' and note = 'Eating out' and amount % 3000 = 0`);
      const total = (where) => Number(sql(`select coalesce(sum(s.amount), 0) from spendings s join labels l on l.id = s.label_id join wallets w on w.id = l.wallet_id join objectives o on o.id = w.objective_id where s.user_id = '${p.id}' and s.spent_on between '2026-12-01' and '2026-12-31' and ${where}`));
      const money = (n) => `${n.toLocaleString('vi-VN')}đ`; const personal = total(`o.kind = 'personal' and w.kind = 'spend'`);
      const { page, errors, tap } = await openApp(browser, p, { at: NOW }); await page.locator('main .big').waitFor();
      const left = 13500000 - personal; await tap('Budget'); assert.equal(await big(page), money(Math.abs(left)));
      const giving = total(`w.name = 'Giving'`) + total('s.given'); const food = total(`w.name = 'Food' and not s.given`); const wallet = (n) => page.locator('main .list li').filter({ hasText: n });
      assert.ok((await wallet('Giving').textContent()).includes(`${giving.toLocaleString('vi-VN')} of 500.000`)); assert.ok((await wallet('Food').textContent()).includes(`${food.toLocaleString('vi-VN')} of 3.000.000`));
      await tap('Money out'); const days = await page.locator('main .section span').allTextContents(); const all = days.filter((t) => /đ$/.test(t)).reduce((s, t) => s + Number(t.replace(/\D/g, '')), 0); assert.equal(all, personal + 600000, 'the days of the list add up to the month'); clean(errors);
    }),
    'The evening message on a Sunday has the week and the due supplies, once, as chosen': async (p) => {
      history(p); sql(`insert into supplies (user_id, name, every_days, last_bought) values ('${p.id}', 'Rice', 10, '2026-12-01')`); botClock('2026-12-20T13:00:00Z');
      const evening = () => fetch(`${APP}/evening`, { method: 'POST', headers: { 'x-cron-secret': sql(`select value from private.config where key = 'cron_secret'`) } });
      try {
        p.read(); await evening(); const text = texts(p.read()); assert.match(text, /600\.000đ/); assert.match(text, /Rice/); await evening(); assert.equal(p.read().length, 0);
        sql(`update telegram_accounts set last_evening = null where user_id = '${p.id}'; update settings set alert_evening = false, alert_supplies = false, alert_weekly = false where user_id = '${p.id}'`); await evening(); assert.equal(p.read().length, 0);
      } finally { botClock(); }
    },
    'Three thousand spendings: nothing is left out, and it opens quickly': (p) => inBrowser(async (browser) => {
      planned(p); sql(`insert into spendings (user_id, label_id, amount, note, spent_on) select '${p.id}', ${label(p, 'Eating out')}, 1000, 'n' || i, '2026-12-01'::date + (i % 20) from generate_series(1, 3000) i`);
      const from = Date.now(); const { page, tap } = await openApp(browser, p, { at: NOW }); await page.getByText('Spent 3.000.000đ of 13.500.000đ').waitFor(); const opened = Date.now() - from;
      const redraw = await page.evaluate(async () => { const t = performance.now(); [...document.querySelectorAll('#tabs button')].find((b) => b.textContent.startsWith('Money out')).click(); document.body.getBoundingClientRect(); return performance.now() - t; });
      console.log(`        3.000 spendings: opened in ${opened} ms, Money out drawn in ${Math.round(redraw)} ms, ${await page.locator('main *').count()} elements`);
      await tap('Report'); await page.getByText('December 2026').waitFor(); assert.ok(opened < 8000);
    }),
  });

  group('Adding and changing everything, in a browser', {
    'A spending: details, favourite, edit, move to Business, delete, undo': (p) => inBrowser(async (browser) => {
      planned(p); const { page, errors, tap, fits } = await openApp(browser, p); const sheet = page.locator('#sheet'); const quick = page.getByRole('textbox', { name: 'Add spending' });
      await quick.click(); await tap('Enter details'); await sheet.getByLabel('Amount').fill('1tr2'); await sheet.getByLabel('Shop or person').fill('Quán <b>Ngon</b>'); await sheet.getByLabel('Note').fill('com trua'); await sheet.getByText('Also save as a favourite').click(); await fits(); await sheet.getByRole('button', { name: 'Save', exact: true }).click(); await toast(page, 'Saved 1.200.000đ');
      await page.getByText('Quán <b>Ngon</b>').first().waitFor(); assert.equal(sql(`select l.name from spendings s join labels l on l.id = s.label_id where s.user_id = '${p.id}'`), 'Eating out');
      await quick.click(); await page.getByRole('button', { name: 'com trua 1.200.000đ' }).click(); await toast(page, 'Saved 1.200.000đ'); assert.equal(count(p), 2); await tap('Undo'); await toast(page, 'Removed.'); assert.equal(count(p), 1);
      await page.locator('main .list button').first().click(); await sheet.getByLabel('Amount').fill('900k'); await sheet.getByText('Business', { exact: true }).click(); await sheet.getByRole('button', { name: 'Save', exact: true }).click(); await toast(page, 'Changes saved.');
      assert.equal(sql(`select s.amount || ' ' || o.kind || ' ' || coalesce(l.name, '-') from spendings s left join labels l on l.id = s.label_id left join wallets w on w.id = l.wallet_id join objectives o on o.id = coalesce(w.objective_id, s.objective_id) where s.user_id = '${p.id}'`), '900000 business Meals');
      await quick.click(); await tap('Edit favourites'); await twice(sheet.locator('.danger')); await sheet.getByText('com trua').waitFor({ state: 'detached' }); await tap('Close'); assert.equal(sql(`select count(*) from favourites where user_id = '${p.id}'`), '0');
      await page.locator('main .list button').first().click(); await twice(sheet.locator('.danger')); await toast(page, 'Deleted.'); assert.equal(count(p), 0); clean(errors);
    }),
    'What can’t be right is refused, and what was typed stays': (p) => inBrowser(async (browser) => {
      planned(p); const { page, tap } = await openApp(browser, p); const quick = page.getByRole('textbox', { name: 'Add spending' });
      for (const [text, answer] of [['lunch', 'Add an amount'], ['45 lunch', 'Did you mean 45k?'], ['999999999tr car', 'too large']]) { await quick.fill(text); await tap('Add'); await toast(page, answer); assert.equal(await quick.inputValue(), text); }
      assert.equal(count(p), 0); await page.context().setOffline(true); await quick.fill('45k lunch'); await tap('Add'); await toast(page, 'No connection'); assert.equal(await quick.inputValue(), '45k lunch'); await page.context().setOffline(false);
      await page.getByRole('button', { name: 'Add', exact: true }).dblclick(); await toast(page, 'Saved 45.000đ'); await page.waitForTimeout(400); assert.equal(count(p), 1, 'a double tap saves once');
      await quick.fill(`50k ${'x'.repeat(700)}`); await tap('Add'); await toast(page, 'Saved 50.000đ'); assert.equal(count(p), 2);
    }),
    'Supplies: add, restock by buying or by a tap, edit, delete': (p) => inBrowser(async (browser) => {
      planned(p); sql(`insert into supplies (user_id, name, every_days, last_bought) values ('${p.id}', 'Rice', 10, current_date - 30)`); const { page, errors, tap, fits } = await openApp(browser, p); const sheet = page.locator('#sheet');
      await page.getByText('Time to restock: Rice').waitFor(); await tap('Supplies'); await page.getByText('20 days overdue').waitFor(); await tap('Bought'); await toast(page, 'Rice: due in 10 days.');
      await tap('Add item'); await sheet.getByLabel('Item').fill('Nước giặt'); await sheet.getByLabel(/I buy it every/).fill('7'); await tap('Save'); await page.getByText('Due in 7 days').waitFor(); await fits();
      sql(`update supplies set last_bought = current_date - 8 where user_id = '${p.id}' and name <> 'Rice'`); await page.reload(); await page.getByText('Time to restock: Nước giặt').waitFor(); await page.getByRole('textbox', { name: 'Add spending' }).fill('142k nước giặt'); await tap('Add'); await toast(page, 'Marked as bought: Nước giặt.');
      await tap('Supplies'); await page.locator('main .list button').filter({ hasText: 'Rice' }).click(); await sheet.getByLabel('Item').fill('Gạo'); await tap('Save'); await page.getByText('Gạo').waitFor(); await page.locator('main .list button').filter({ hasText: 'Gạo' }).click(); await twice(sheet.locator('.danger')); await page.getByText('Gạo').waitFor({ state: 'detached' }); assert.equal(sql(`select count(*) from supplies where user_id = '${p.id}'`), '1'); clean(errors);
    }),
    'Wallets and labels: add, over the limit, move, delete, and no spending is lost': (p) => inBrowser(async (browser) => {
      planned(p); const { page, errors, tap, fits, shot } = await openApp(browser, p); const sheet = page.locator('#sheet'); await tap('Budget');
      await tap('Add a wallet'); await sheet.getByLabel('Name').fill('Pets'); await sheet.getByLabel('Monthly amount').fill('300k'); await tap('Save'); await toast(page, 'Saved.');
      await page.locator('main .list button').filter({ hasText: 'Pets' }).click(); await tap('Add a label'); await sheet.getByLabel('Name').fill('Cat food'); await sheet.getByLabel('Monthly amount').fill('200k'); await tap('Save'); await page.locator('main .list').getByText('Cat food').waitFor();
      await tap('Money out'); await page.getByRole('textbox', { name: 'Add spending' }).fill('350k cat food'); await tap('Add'); await toast(page, 'Pets wallet is 50.000đ over its limit.');
      await tap('Budget'); await page.getByText('Over by 50.000đ').waitFor(); await fits(); await shot('over-limit'); await page.locator('main .list button').filter({ hasText: 'Pets' }).click(); await page.getByText('Over by 150.000đ').waitFor();
      await page.locator('main .list button').filter({ hasText: 'Cat food' }).click(); await sheet.getByLabel('Wallet').selectOption({ label: 'Business: Operations' }); await tap('Save'); await toast(page, 'Saved.'); await page.getByText('No labels in this wallet yet.').waitFor();
      await tap('Edit wallet'); await twice(sheet.locator('.danger')); await toast(page, 'Wallet deleted.'); await page.getByRole('button', { name: /^Business/ }).click(); assert.equal(await big(page), '350.000đ');
      await page.locator('main .list button').filter({ hasText: 'Operations' }).click(); await page.locator('main .list button').filter({ hasText: 'Cat food' }).click(); await twice(sheet.locator('.danger')); await toast(page, 'Label deleted.'); assert.equal(sql(`select amount || coalesce(label_id::text, ' none') from spendings where user_id = '${p.id}'`), '350000 none');
      clean(errors);
    }),
    // The label's wallet decided the objective, and the spending's own objective_id is still the first one.
    'Known problem: a label moved to Business and then deleted leaves its spending in Business': (p) => inBrowser(async (browser) => {
      planned(p); spent(p, [['2026-12-10', 350000, 'Shopping']]); sql(`update labels set wallet_id = (select id from wallets where user_id = '${p.id}' and name = 'Operations') where user_id = '${p.id}' and name = 'Shopping'`);
      const { page } = await openApp(browser, p, { at: NOW }); await page.locator('main .list').getByText('Business Shopping').waitFor(); sql(`delete from labels where user_id = '${p.id}' and name = 'Shopping'`); await page.reload(); assert.equal(await page.locator('main .list small').first().textContent(), 'Business No label');
    }),
    'A savings target: progress, the month it is reached, and never spending': (p) => inBrowser(async (browser) => {
      planned(p); sql(`update labels set target_amount = 30000000, target_start = 4000000 where user_id = '${p.id}' and name = 'Emergency fund'`); const { page, errors, tap, fits } = await openApp(browser, p, { at: NOW }); const sheet = page.locator('#sheet');
      await tap('Budget'); await page.locator('main .list button').filter({ hasText: 'Safety' }).click(); await tap('Add money set aside'); await sheet.getByLabel('Amount').fill('1tr5'); await tap('Save'); await toast(page, 'Set aside 1.500.000đ.');
      // 30.000 - 5.500 = 24.500, at 1.500 a month: 17 months after December 2026.
      assert.equal(await big(page), '5.500.000đ'); await page.getByText('At 1.500.000đ a month, you get there in May 2028.').waitFor(); await fits(); await tap('Money out'); assert.equal(await big(page), '13.500.000đ'); clean(errors);
    }),
    'Amounts, the main objective and the alerts are kept': (p) => inBrowser(async (browser) => {
      planned(p); const { page, errors, tap } = await openApp(browser, p); const sheet = page.locator('#sheet'); await tap('Budget'); await page.getByRole('button', { name: /^Business/ }).click(); await tap('Set a monthly amount'); await sheet.getByLabel('Monthly amount').fill('8tr'); await sheet.getByLabel('Weekly spending goal').fill('2tr'); await tap('Save'); await toast(page, 'Saved.'); assert.equal(await big(page), '8.000.000đ');
      await tap('Change amounts'); await tap('Make Business the main one'); await sheet.waitFor({ state: 'hidden' }); p.read(); await p.say('77k something'); assert.equal(sql(`select o.kind from spendings s join objectives o on o.id = s.objective_id where s.user_id = '${p.id}'`), 'business');
      await tap('Money out'); await tap('Alerts'); await sheet.getByText('Supplies are due').click(); await page.waitForTimeout(400); assert.equal(sql(`select alert_supplies from settings where user_id = '${p.id}'`), 'f'); await page.reload(); await tap('Alerts'); assert.equal(await sheet.getByLabel('Supplies are due').isChecked(), false); clean(errors);
    }),
    'Connecting Telegram from the app, and disconnecting': (p) => inBrowser(async (browser) => {
      planned(p); sql(`delete from telegram_accounts where user_id = '${p.id}'`); p.read(); await p.say('45k lunch'); assert.match(texts(p.read()), /isn't connected yet/); assert.equal(count(p), 0);
      const { page, tap } = await openApp(browser, p); const sheet = page.locator('#sheet'); await tap('Alerts'); const message = await sheet.getByLabel('Message to send').inputValue(); await p.say(message); assert.match(texts(p.read()), /Connected/); await toast(page, 'Telegram is connected.');
      await p.say('45k lunch'); assert.equal(count(p), 1); await tap('Disconnect'); await sheet.getByLabel('Message to send').waitFor(); p.read(); await p.say(message); assert.match(texts(p.read()), /expired/); await p.say('45k lunch'); assert.equal(count(p), 1);
    }),
  });

  group('Signing in and who can see what', {
    'Create an account, log in, a wrong password, a reset link, and log out': (p) => inBrowser(async (browser) => {
      planned(p); const context = await browser.newContext({ viewport: { width: 360, height: 780 } }); const page = await context.newPage(); page.setDefaultTimeout(8000); const asked = [];
      const user = { id: p.id, aud: 'authenticated', email: 'a@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
      const session = { access_token: sign({ role: 'authenticated', sub: p.id, exp: 9999999999 }), refresh_token: 'r', token_type: 'bearer', expires_in: 99999999, expires_at: 9999999999, user };
      await page.route('**/auth/v1/**', async (route) => {
        const request = route.request(); const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
        const what = new URL(request.url()).pathname.split('/').pop(); const body = request.postDataJSON() ?? {}; asked.push(what);
        if (what === 'token') return body.password === 'right-password' ? route.fulfill({ status: 200, headers, json: session }) : route.fulfill({ status: 400, headers, json: { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' } });
        return route.fulfill({ status: 200, headers, json: what === 'recover' || what === 'logout' ? {} : user });
      });
      const button = (name) => page.getByRole('button', { name, exact: true }).click(); await page.goto('http://localhost:4173/');
      await page.getByLabel('Email').fill('a@example.com'); await page.getByLabel('Password').fill('wrong'); await button('Log in'); await toast(page, 'Invalid login credentials');
      await page.getByLabel('Password').fill('right-password'); await button('Log in'); await page.getByText('Left to spend in').waitFor(); await button('Account'); await page.getByText('a@example.com').waitFor(); await button('Log out'); await page.getByLabel('Email').waitFor(); assert.equal(await page.getByText('Left to spend').count(), 0);
      await button('Create an account'); await page.getByLabel('Email').fill('a@example.com'); await page.getByLabel(/Password/).fill('short'); await button('Create account'); assert.ok(!asked.includes('signup'), 'a short password is refused'); await page.getByLabel(/Password/).fill('long-enough'); await button('Create account'); await page.getByText(/Check a@example\.com for a link/).waitFor();
      await button('Forgot password?'); await page.getByLabel('Email').fill('a@example.com'); await button('Send reset link'); await page.getByText(/a reset link is on its way/).waitFor();
      await page.goto('about:blank'); await page.goto(`http://localhost:4173/#access_token=${session.access_token}&refresh_token=r&expires_in=99999999&expires_at=9999999999&token_type=bearer&type=recovery`); await page.getByText('Choose a new password.').waitFor(); await page.getByLabel(/Password/).fill('another-one'); await button('Save password'); await page.getByText('Left to spend in').waitFor(); await context.close();
    }),
    'No table can be read or changed by another person, or without signing in': async (p) => {
      const other = '00000000-0000-4000-8000-000000000001'; planned(p); sql(`insert into auth.users values ('${other}') on conflict do nothing; insert into spendings (user_id, amount, spent_on, note) values ('${other}', 5000, '2026-12-01', 'theirs'); insert into supplies (user_id, name, every_days, last_bought) values ('${other}', 'x', 1, '2026-12-01'); insert into favourites (user_id, name, amount) values ('${other}', 'x', 5000)`);
      const tables = sql(`select string_agg(table_name, ' ') from information_schema.tables where table_schema = 'public'`).split(' '); assert.ok(tables.length > 15);
      const ask = (path, method, token, body) => fetch(`http://127.0.0.1:3001/${path}`, { method, headers: { 'content-type': 'application/json', prefer: 'return=representation', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) }); const me = sign({ role: 'authenticated', sub: p.id });
      const before = sql(`select md5(string_agg(s::text, '' order by id)) from spendings s where user_id = '${other}'`);
      for (const t of tables) {
        const none = await ask(t, 'GET'); assert.ok(none.status >= 400, `${t} without signing in: ${none.status}`);
        const mine = await ask(t, 'GET', me); if (mine.ok) assert.ok((await mine.json()).every((r) => r.user_id === p.id), `${t} shows only the person's rows`);
        for (const [method, body] of [['PATCH', { user_id: p.id }], ['DELETE']]) { const r = await ask(`${t}?user_id=eq.${other}`, method, me, body); if (r.ok) assert.deepEqual(await r.json().catch(() => []), [], `${method} ${t}`); }
        const planted = await ask(t, 'POST', me, { user_id: other }); assert.ok(planted.status >= 400, `POST ${t}: ${planted.status}`);
      }
      assert.equal((await ask('spendings', 'POST', me, { user_id: other, amount: 5000, spent_on: '2026-12-01' })).status, 403); assert.equal(sql(`select md5(string_agg(s::text, '' order by id)) from spendings s where user_id = '${other}'`), before);
    },
    'The bot refuses calls that don’t come from Telegram or the schedule': async () => {
      for (const route of ['', '/evening', '/night', '/budget', '/setup', '/status']) { const r = await fetch(`${APP}${route}`, { method: 'POST', body: '{}', headers: { 'x-cron-secret': 'wrong', 'x-telegram-bot-api-secret-token': sha('wrong') } }); assert.equal(r.status, 403, route); }
      assert.equal((await fetch(APP)).status, 404);
    },
  });
}
