// What the headers say when the account is out of reach: node tests/status.test.cjs [words of a name]
// Pictures go to the folder in SHOTS. The account is a stand-in that answers as the test says:
// signing in and syncing are the real ones. Needs Playwright, which only the tests use.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const ACCOUNT = 'https://accounts.invalid';
const WHO = { id: '00000000-0000-4000-8000-000000000001', email: 'a@b.c' };
const MINUTE = 60000;
const NOW = new Date(2026, 11, 15, 12).getTime();
const SECTIONS = ['journal', 'calendar', 'expenses', 'refinement', 'backtest'];

const server = http.createServer((request, response) => {
  const name = new URL(request.url, 'http://x').pathname;
  if (name === '/js/config.js' || name === '/blank') {
    response.writeHead(200, { 'content-type': name === '/blank' ? 'text/html' : 'text/javascript' });
    response.end(name === '/blank' ? '<title>blank</title>' : `export const SUPABASE = { url: '${ACCOUNT}', key: 'x' };`);
    return;
  }
  const file = path.join(ROOT, name === '/' ? 'index.html' : name);
  fs.readFile(file, (error, body) => {
    response.writeHead(error ? 404 : 200, { 'content-type': TYPES[path.extname(file)] ?? 'text/plain' });
    response.end(error ? '' : body);
  });
});

let browser;
let address;
let contexts = [];

const session = () => {
  const part = (what) => Buffer.from(JSON.stringify(what)).toString('base64url');
  const exp = NOW / 1000 + 86400;
  return {
    access_token: `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: WHO.id, exp })}.x`, refresh_token: 'r',
    token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { ...WHO, aud: 'authenticated' },
  };
};

/**
 * who: 'nobody', 'alive', or 'dead' for an account whose session is gone. The clock is the test's.
 * page.account.answer is 'ok', 'away' (as without a connection) or 'refuses' (whatever it is sent).
 */
async function open(hash, { who = 'alive', answer = 'ok', size = [1440, 900], unsent = false, wait = '.shell-main' } = {}) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce' });
  contexts.push(context);
  context.setDefaultTimeout(8000);
  const account = { answer: 'ok', asked: [] };
  let rev = 0;
  await context.route(`${ACCOUNT}/**`, async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    account.asked.push(pathname);
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const json = (body, status = 200) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'OPTIONS') return json({});
    if (account.answer === 'away') return route.abort();
    if (pathname === '/auth/v1/token') return json(session());
    if (pathname === '/rest/v1/records') return json([]);
    if (account.answer === 'refuses') return json({ message: 'no' }, 400);
    return json(request.postDataJSON().changes.map(({ store, id }) => ({ store, id, rev: rev += 1 })));
  });
  const page = await context.newPage();
  page.account = account;
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(String(error)));
  page.scripts = [];
  page.on('request', (request) => page.scripts.push(new URL(request.url()).pathname));
  await page.clock.install({ time: NOW });
  await page.addInitScript(() => {
    // Every notice, and what screen it came on.
    window.notices = [];
    new MutationObserver((all) => all.flatMap(({ addedNodes }) => [...addedNodes])
      .filter((node) => node.classList?.contains('ui-notice'))
      .forEach((node) => notices.push([node.textContent, node.getAttribute('role'), document.documentElement.dataset.screen])))
      .observe(document, { childList: true, subtree: true });
  });
  await page.goto(`${address}blank`);
  if (who !== 'nobody') await page.evaluate((given) => localStorage.setItem('aevum-account', JSON.stringify(given)), WHO);
  if (who === 'alive') await page.evaluate((given) => localStorage.setItem('aevum-session', JSON.stringify(given)), session());
  if (unsent) {
    await page.reload(); // now as somebody
    await write(page);
  }
  account.answer = answer;
  await page.goto(address + hash);
  await page.waitForSelector(wait);
  return page;
}

const write = (page) => page.evaluate(async () => {
  const { transactions } = await import('/js/data/store.js');
  await transactions.create({ type: 'expense', description: 'Data feed', amountCents: 4500, date: '2026-12-01', category: 'Other' });
});
const link = (page, where = '.shell-header') => page.locator(`${where} .account-link`);
const says = (page, words, where = '.shell-header') => page.waitForFunction(
  ([selector, wanted]) => document.querySelector(selector)?.textContent === wanted, [`${where} .account-link`, words], { timeout: 8000 });
const text = (page) => link(page).textContent();
const notices = (page) => page.evaluate(() => notices);
/** Lets time go by in small steps, so that rounds with their answers come and go as they would. */
async function pass(page, ms, step = 15000) {
  for (let left = ms; left > 0; left -= step) {
    await page.clock.runFor(Math.min(left, step));
    await page.waitForTimeout(40);
  }
}
const syncing = (page, state) => page.waitForFunction(async (wanted) => (
  (await import('/js/account/sync.js')).getStatus().state === wanted), state, { timeout: 8000 });
const shot = async (page, name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });

const tests = {
  async 'a dead session is found out on any section opened directly, and leads to the popup'() {
    for (const name of SECTIONS) {
      const page = await open(`#${name}`, { who: 'dead' });
      await says(page, 'Sign in again');
      await page.waitForFunction(() => notices.length);
      const said = await notices(page);
      assert.equal(said.length, 1, name);
      assert.match(said[0][0], /signed out of your account/);
      assert.equal(said[0][1], 'status');
      if (name === 'journal') {
        await pass(page, 4 * MINUTE); // round after round finds the same
        assert.equal(await text(page), 'Sign in again');
        assert.equal((await notices(page)).length, 1);
        await link(page).click();
        const popup = page.getByRole('dialog', { name: 'Your account' });
        await popup.getByText('Sign in again to carry on saving').waitFor();
        await popup.getByRole('button', { name: 'Sign in again' }).click();
        await page.getByLabel('Email').fill('a@b.c');
        await page.getByLabel('Password').fill('long enough');
        await page.getByRole('button', { name: 'Sign in', exact: true }).last().click();
        await says(page, 'Account');
        await syncing(page, 'saved');
        assert.equal(await text(page), 'Account');
        assert.equal((await notices(page)).length, 1);
      }
      assert.deepEqual(page.errors, []);
      await page.context().close();
    }
    contexts = [];
  },

  async 'on the entrance nothing is said; inside, the dashboard and the sections say it'() {
    const page = await open('', { who: 'dead', wait: '.scene.is-painted' });
    await pass(page, 6000, 1000);
    await syncing(page, 'signed-out');
    assert.deepEqual(await notices(page), []);
    await page.click('.enter');
    for (let i = 0; i < 20 && !(await notices(page)).length; i += 1) await pass(page, 500);
    await says(page, 'Sign in again', '.dashboard-header');
    assert.deepEqual((await notices(page)).map(([, , screen]) => screen), ['dashboard']);
    await shot(page, 'dashboard-signed-out');
    await pass(page, 3000, 500);
    await page.click('.card[data-section="calendar"]');
    for (let i = 0; i < 20 && !(await link(page).isVisible()); i += 1) await pass(page, 500);
    await says(page, 'Sign in again');
    assert.equal((await notices(page)).length, 1);
    assert.deepEqual(page.errors, []);
  },

  async 'a short time without a connection alarms nobody; five minutes with something unsent do'() {
    const page = await open('#expenses');
    await syncing(page, 'saved');
    page.account.answer = 'away';
    await pass(page, 10 * MINUTE); // nothing written, nothing at stake
    await syncing(page, 'offline');
    assert.equal(await text(page), 'Account');
    await write(page);
    await pass(page, 4 * MINUTE);
    assert.equal(await text(page), 'Account');
    assert.deepEqual(await notices(page), []);

    page.account.answer = 'ok'; // back in time
    await pass(page, MINUTE);
    await syncing(page, 'saved');
    page.account.answer = 'away';
    await write(page);
    await pass(page, 4 * MINUTE); // the wait begins anew
    assert.equal(await text(page), 'Account');
    await pass(page, 2 * MINUTE);
    assert.equal(await text(page), 'Not saved to account');
    await pass(page, 5 * MINUTE);
    assert.equal((await notices(page)).length, 1);

    page.account.answer = 'ok'; // it goes away by itself
    await pass(page, MINUTE);
    assert.equal(await text(page), 'Account');
    page.account.answer = 'away'; // and a second time is said once more
    await write(page);
    await pass(page, 6 * MINUTE);
    assert.equal(await text(page), 'Not saved to account');
    assert.equal((await notices(page)).length, 2);
    assert.deepEqual(page.errors, []);
  },

  async 'loading the page again does not start the wait afresh'() {
    const page = await open('#expenses', { answer: 'away', unsent: true });
    await pass(page, 3 * MINUTE);
    assert.equal(await text(page), 'Account');
    await page.reload();
    await page.waitForSelector('.shell-main');
    await pass(page, 3 * MINUTE);
    assert.equal(await text(page), 'Not saved to account');
  },

  async 'what the account goes on refusing is said after a minute'() {
    const page = await open('#expenses', { answer: 'refuses', unsent: true });
    await syncing(page, 'trouble');
    assert.equal(await text(page), 'Account');
    await pass(page, 1.5 * MINUTE);
    assert.equal(await text(page), 'Not saved to account');
    page.account.answer = 'ok';
    await pass(page, MINUTE);
    assert.equal(await text(page), 'Account');
  },

  async 'a visitor fetches none of it, and the entrance has nothing more to load'() {
    const visitor = await open('#calendar', { who: 'nobody' });
    await pass(visitor, MINUTE);
    assert.equal(await text(visitor), 'Sign in');
    for (const file of ['/js/account/sync.js', '/js/vendor/supabase-auth.js']) assert.ok(!visitor.scripts.includes(file), file);
    assert.deepEqual(visitor.account.asked, []);
    const entrance = await open('', { who: 'nobody', wait: '.scene.is-painted' });
    await pass(entrance, 6000, 1000);
    for (const file of ['/js/account/sync.js', '/js/vendor/supabase-auth.js']) assert.ok(!entrance.scripts.includes(file), file);
  },

  async 'the words fit beside the rest at every width'() {
    for (const [who, words] of [['dead', 'Sign in again'], ['alive', 'Not saved to account']]) {
      const page = await open('#calendar', { who, answer: 'away', unsent: true });
      await pass(page, 6 * MINUTE);
      await says(page, words);
      for (const [width, height] of [[320, 640], [360, 740], [390, 844], [600, 800], [768, 1024], [861, 900], [940, 800], [1001, 800], [1024, 768], [1061, 800], [1161, 800], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        const state = await page.evaluate(() => {
          const box = (selector) => document.querySelector(selector).getBoundingClientRect();
          const [sheet, name, back, own] = ['.shell-sheet', '.shell-brand', '.shell-back', '.shell-header .account-link'].map(box);
          const node = document.querySelector('.shell-sheet');
          return { over: node.scrollWidth - node.clientWidth, out: own.right > sheet.right, oneLine: own.height < 40,
            level: Math.abs(name.top + name.height / 2 - own.top - own.height / 2) < 12, apart: own.left >= back.right + 6 || own.bottom > back.bottom + 20 };
        });
        assert.deepEqual(state, { over: 0, out: false, oneLine: true, level: true, apart: true }, `${words} at ${width}`);
        assert.equal(await text(page), words);
        if ([1440, 390, 320].includes(width)) await shot(page, `header-${who}-${width}`);
      }
    }
  },
};

(async () => {
  const words = process.argv.slice(2).join(' ').toLowerCase().split(/\s+/);
  const chosen = Object.entries(tests).filter(([name]) => words.every((word) => name.toLowerCase().includes(word)));
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  address = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
  let failed = 0;
  for (const [name, run] of chosen) {
    try {
      await run();
      console.log(`ok    ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL  ${name}\n      ${error.stack.split('\n').slice(0, 14).join('\n      ')}`);
    }
    await Promise.all(contexts.map((context) => context.close()));
    contexts = [];
  }
  await browser.close();
  server.close();
  console.log(chosen.length === 0 ? 'no test has that in its name' : failed ? `${failed} failed` : 'all passed');
  process.exitCode = failed || !chosen.length ? 1 : 0;
})();
