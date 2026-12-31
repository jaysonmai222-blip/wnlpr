// The Expenses and Refinement pages in a real browser: node tests/expenses.test.cjs
// Needs Playwright, which only the tests use; words after the name pick out tests.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2',
};
const server = http.createServer((request, response) => {
  const name = new URL(request.url, 'http://x').pathname;
  if (name === '/js/config.js') { // no accounts: everything stays in the browser
    response.writeHead(200, { 'content-type': 'text/javascript' });
    response.end("export const SUPABASE = { url: '', key: '' };");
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
let errors = [];

async function visit(context, hash = '#expenses') {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  // The other two pages have tests of their own; the entrance fetches them ahead of time.
  await page.route(/\/js\/sections\/(journal|calendar)\.js/, (route) => route.fulfill({
    contentType: 'text/javascript', body: 'export const createSection = () => ({ destroy() {} });',
  }));
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error'
    && !message.location().url.endsWith('/favicon.ico') && errors.push(`${message.text()} ${message.location().url}`));
  await page.goto(address + hash);
  if (hash === '#expenses') await ready(page);
  return page;
}
const ready = (page) => page.waitForSelector('.expenses-account:not([hidden])');

async function open({ size = [1440, 900], ...options } = {}) {
  const context = await browser.newContext({
    viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce', ...options,
  });
  contexts.push(context);
  return visit(context);
}

async function fill(page, { description, amount, date, category, notes }) {
  if (description !== undefined) await page.fill('dialog [name=description]', description);
  if (amount !== undefined) await page.fill('dialog [name=amount]', amount);
  if (date !== undefined) await page.fill('dialog [name=date]', date);
  if (category !== undefined) await page.selectOption('dialog [name=category]', category);
  if (notes !== undefined) await page.fill('dialog [name=notes]', notes);
}
const save = (page) => page.click('dialog [type=submit]');
const shut = (page) => page.waitForFunction(() => !document.querySelector('dialog'));

async function add(page, type, fields) {
  await page.getByRole('button', { name: `ADD ${type}` }).click();
  await fill(page, fields);
  await save(page);
  await shut(page);
}

// Straight into the store, for tests of what is shown rather than of the form.
const seed = (page, list) => page.evaluate(async (records) => {
  const { transactions } = await import('/js/data/store.js');
  for (const [type, description, amountCents, date, category, notes = ''] of records) {
    await transactions.create({ type, description, amountCents, date, category, notes });
    await new Promise((resolve) => { setTimeout(resolve, 2); }); // no two made in the same moment
  }
}, list);

const figures = (page) => page.locator('.expenses-totals dd').allTextContents();
const filtered = (page) => page.locator('.expenses-filtered-totals dd').allTextContents();
const names = (page) => page.locator('.expenses-row-description').allTextContents();
const rows = (page, count) => page.waitForFunction(
  (n) => document.querySelectorAll('.expenses-row').length === n, count);
const same = (page, expected) => page.waitForFunction((want) => JSON.stringify(
  [...document.querySelectorAll('.expenses-row-description')].map((node) => node.textContent)) === want,
JSON.stringify(expected));
const focused = (page) => page.evaluate(() => document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent);

const SAMPLE = [
  ['expense', 'Old software', 1000, '2026-01-05', 'Other'],
  ['income', 'Old lesson', 3000, '2026-01-05', 'Other'],
  ['expense', 'Reset', 9900, '2026-02-10', 'Resets'],
  ['income', 'Payout', 200000, '2026-03-01', 'Prop firm payouts'],
];

const tests = {
  async 'an expense and an income are added, summed to the cent and kept'() {
    const page = await open();
    assert.match(await page.textContent('.expenses-state'), /Nothing is written here yet/);
    assert.deepEqual(await figures(page), ['$0.00', '$0.00', '$0.00']);
    await add(page, 'EXPENSE', { description: ' Fee ', amount: '0.10', date: '2026-12-01', category: 'Data feeds', notes: 'Monthly' });
    await rows(page, 1);
    await add(page, 'EXPENSE', { description: 'Fee two', amount: '$0.20', date: '2026-12-02', category: 'Other' });
    await rows(page, 2);
    assert.deepEqual(await figures(page), ['$0.30', '$0.00', '−$0.30']);
    await add(page, 'INCOME', { description: 'Payout', amount: '2,000', date: '2026-12-03', category: 'Prop firm payouts' });
    await rows(page, 3);
    assert.deepEqual(await figures(page), ['$0.30', '$2,000.00', '$1,999.70']);

    await page.reload();
    await ready(page);
    assert.deepEqual(await names(page), ['Payout', 'Fee two', 'Fee']);
    assert.deepEqual(await page.locator('.expenses-row-amount').allTextContents(), ['+$2,000.00', '−$0.20', '−$0.10']);
    assert.deepEqual(await page.locator('.expenses-row-type').allTextContents(), ['Income', 'Expense', 'Expense']);
    assert.match(await page.locator('.expenses-row').last().innerText(), /Dec 1, 2026[^]*Data feeds|Data feeds[^]*Dec 1, 2026/);
    assert.equal(await page.locator('.expenses-row-notes').last().textContent(), 'Monthly');
    const colours = await page.locator('.expenses-row-amount').evaluateAll((all) => all.map((node) => getComputedStyle(node).color));
    assert.deepEqual(colours.slice(0, 2), ['rgb(53, 89, 60)', 'rgb(142, 27, 31)']);
  },

  async 'editing and deleting change the list and leave the focus in it'() {
    const page = await open();
    await seed(page, SAMPLE);
    await rows(page, 4);
    await page.getByRole('button', { name: /^Edit Reset/ }).click();
    assert.equal(await page.textContent('.ui-dialog-title'), 'Edit expense');
    assert.equal(await page.inputValue('dialog [name=amount]'), '99');
    assert.equal(await page.locator('dialog [name=category] option').count(), 8);
    // The later date moves the row to the top; the focus goes with it.
    await fill(page, { description: 'Second reset', amount: '100.05', date: '2026-04-01' });
    await save(page);
    await same(page, ['Second reset', 'Payout', 'Old lesson', 'Old software']);
    assert.match(await focused(page), /^Edit Second reset/);
    assert.deepEqual(await figures(page), ['$110.05', '$2,030.00', '$1,919.95']);

    await page.getByRole('button', { name: /^Delete Second reset/ }).click();
    assert.match(await page.textContent('dialog'), /“Second reset”, −\$100\.05/);
    await page.click('dialog >> text=Cancel');
    await shut(page);
    assert.equal((await names(page)).length, 4);
    await page.getByRole('button', { name: /^Delete Second reset/ }).click();
    await page.locator('dialog .is-solid').click();
    await rows(page, 3);
    assert.match(await focused(page), /^Delete Payout/);
    await page.reload();
    await ready(page);
    assert.deepEqual(await names(page), ['Payout', 'Old lesson', 'Old software']);
  },

  async 'the list is filtered by category and date, and sorted'() {
    const page = await open();
    await seed(page, SAMPLE);
    await rows(page, 4);
    const kind = page.getByLabel('Category');
    const expect = async (value, list) => {
      await kind.selectOption(value);
      assert.deepEqual(await names(page), list);
    };
    // The same day: the one written down last comes first.
    assert.deepEqual(await names(page), ['Payout', 'Reset', 'Old lesson', 'Old software']);
    await expect('expense', ['Reset', 'Old software']);
    await expect('income', ['Payout', 'Old lesson']);
    await expect('expense:Other', ['Old software']);
    await expect('income:Other', ['Old lesson']);
    assert.deepEqual(await filtered(page), ['$0.00', '$30.00', '$30.00']);
    assert.deepEqual(await figures(page), ['$109.00', '$2,030.00', '$1,921.00']);
    assert.equal(await page.textContent('.expenses-count'), '1 of 4 entries shown');
    await expect('expense:Equipment', []);
    await page.getByRole('button', { name: 'Show everything' }).click();
    assert.equal((await names(page)).length, 4);
    assert.equal(await page.locator('.expenses-filtered-totals').isVisible(), false);

    await page.getByLabel('From').fill('2026-01-05');
    await page.getByLabel('To', { exact: true }).fill('2026-02-10');
    assert.deepEqual(await names(page), ['Reset', 'Old lesson', 'Old software']);
    await page.getByLabel('To', { exact: true }).fill('2026-01-01');
    assert.match(await page.locator('.expenses-filters .ui-error').nth(2).textContent(), /before the first date/);
    assert.equal((await names(page)).length, 4);
    await page.getByLabel('To', { exact: true }).fill('2026-02-10');
    await page.getByLabel('Order', { exact: true }).selectOption('oldest');
    assert.deepEqual(await names(page), ['Old software', 'Old lesson', 'Reset']);

    // Another page and back.
    await page.click('.shell-link[data-section=refinement]');
    await page.waitForSelector('.refinement');
    await page.click('.shell-link[data-section=expenses]');
    await ready(page);
    assert.deepEqual(await names(page), ['Old software', 'Old lesson', 'Reset']);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    assert.equal((await names(page)).length, 4);
    assert.equal(await page.getByLabel('From').inputValue(), '');
  },

  async 'pressing Save twice stores one'() {
    const page = await open();
    await page.getByRole('button', { name: 'ADD EXPENSE' }).click();
    await fill(page, { description: 'Once', amount: '5', category: 'Other' });
    await page.evaluate(() => {
      const button = document.querySelector('dialog [type=submit]');
      button.click();
      button.click();
    });
    await shut(page);
    await rows(page, 1);
    const stored = await page.evaluate(async () => (await (await import('/js/data/store.js')).transactions.list()).length);
    assert.equal(stored, 1);
  },

  async 'wrong fields say so, and typing is not lost without asking'() {
    const page = await open();
    const wrong = () => page.locator('dialog .ui-error').allTextContents();
    await page.getByRole('button', { name: 'ADD INCOME' }).click();
    await save(page);
    assert.deepEqual((await wrong()).map(Boolean), [true, true, false, true, false]);
    assert.equal(await page.evaluate(() => document.activeElement.name), 'description');
    await fill(page, { description: 'Back', category: 'Refunds' });
    assert.match(await page.textContent('dialog .expenses-hint'), /not counted twice/);
    for (const amount of ['0', '-5', 'abc', '1.234', '999999999999999']) {
      await fill(page, { amount });
      await save(page);
      assert.ok((await wrong())[1], amount);
      assert.equal(await page.evaluate(() => document.activeElement.name), 'amount');
    }
    await fill(page, { amount: '5', date: '' });
    await save(page);
    assert.deepEqual((await wrong()).map(Boolean), [false, false, true, false, false]);

    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: 'Close without saving?' }).getByText('Cancel').click();
    assert.equal(await page.inputValue('dialog [name=description]'), 'Back');
    await page.locator('dialog').getByText('Cancel').click();
    await page.getByRole('dialog', { name: 'Close without saving?' }).locator('.is-solid').click();
    await shut(page);
    assert.equal(await page.locator('.expenses-row').count(), 0);
    // Nothing typed, nothing to ask.
    await page.getByRole('button', { name: 'ADD EXPENSE' }).click();
    await page.keyboard.press('Escape');
    await shut(page);
    assert.equal(await focused(page), 'ADD EXPENSE');
  },

  async 'journal results are not counted'() {
    const page = await open();
    await seed(page, SAMPLE);
    await rows(page, 4);
    const before = await figures(page);
    await page.evaluate(async () => {
      const { journals, trades } = await import('/js/data/store.js');
      const { id } = await journals.create({ date: '2026-03-01', pnlCents: 500000 });
      await trades.create(id, { pnlCents: 12300 });
    });
    await page.reload();
    await ready(page);
    assert.deepEqual(await figures(page), before);
    assert.match(await page.textContent('.expenses-aside'), /not counted/);
  },

  async 'another tab is followed without losing the place'() {
    const page = await open({ size: [1440, 500] });
    await seed(page, Array.from({ length: 30 }, (_, i) => ['expense', `Fee ${i}`, 100, '2026-05-05', 'Other']));
    await rows(page, 30);
    const other = await visit(contexts.at(-1));
    const edit = page.getByRole('button', { name: /^Edit Fee 3,/ });
    await edit.focus();
    const scrolled = () => page.evaluate(() => document.querySelector('.shell-sheet').scrollTop);
    const before = await scrolled();
    assert.ok(before > 0);
    await seed(other, [['income', 'From the other tab', 5000, '2020-01-01', 'Other']]);
    await rows(page, 31);
    assert.deepEqual(await figures(page), ['$30.00', '$50.00', '$20.00']);
    assert.match(await focused(page), /^Edit Fee 3,/);
    assert.equal(await scrolled(), before);
  },

  async 'two thousand entries stay quick'() {
    const page = await open();
    await page.evaluate(async () => {
      const { ask, write } = await import('/js/data/database.js');
      await write(['transactions'], async (store, changed) => {
        for (let i = 0; i < 2000; i += 1) {
          await ask(store('transactions').add({
            id: `t${i}`, type: i % 4 ? 'expense' : 'income', description: `Entry ${i}`, amountCents: 100 + i,
            date: `2025-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
            category: 'Other', notes: '', createdAt: i, updatedAt: i,
          }));
        }
        changed({ store: 'transactions', id: null });
      });
    });
    await rows(page, 2000);
    const ms = await page.evaluate(() => {
      const [kind, , , order] = document.querySelectorAll('.expenses-filters .ui-control');
      const time = (control, value) => {
        const from = performance.now();
        control.value = value;
        control.dispatchEvent(new Event('change'));
        document.querySelector('.expenses-ledger').getBoundingClientRect();
        return Math.round(performance.now() - from);
      };
      return [time(kind, 'income'), time(kind, 'all'), time(order, 'oldest')];
    });
    assert.ok(Math.max(...ms) < 600, `took ${ms} ms`);
    return `${ms.join(', ')} ms`;
  },

  async 'nothing reaches past the page at any width, and everything can be pressed'() {
    const page = await open();
    const word = 'Averyveryverylongdescription'.repeat(7);
    await seed(page, [
      ...SAMPLE,
      ['expense', word, 1e13, '2026-06-01', 'Prop firm purchases', word],
      ['income', 'A long description of many ordinary words '.repeat(4).trim(), 1e13, '2026-06-02', 'Prop firm payouts'],
    ]);
    await rows(page, 6);
    await page.getByLabel('From').fill('2026-01-01');
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      const inspect = () => page.evaluate(() => {
        const root = document.querySelector('dialog') ?? document.querySelector('.expenses');
        const sheet = document.querySelector('dialog') ?? document.querySelector('.shell-sheet');
        const box = root.getBoundingClientRect();
        const seen = [...root.querySelectorAll('*')].filter((node) => node.checkVisibility() && node.getBoundingClientRect().width);
        // Texts are measured themselves: a figure can run out of an element that fits.
        const past = seen.filter((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          const right = Math.max(node.getBoundingClientRect().right, node.matches('option, optgroup') ? 0 : range.getBoundingClientRect().right);
          return !node.closest('option, optgroup') && right > box.right + 8;
        }).map((node) => node.className || node.tagName);
        // Neighbours in a row must not run into each other.
        const clash = [...document.querySelectorAll('.expenses-row')].filter((row) => {
          const [a, b] = ['description', 'amount'].map((name) => row.querySelector(`.expenses-row-${name}`).getBoundingClientRect());
          return a.right > b.left && a.bottom > b.top + 1 && b.bottom > a.top + 1;
        }).length;
        const small = seen.filter((node) => node.matches('button, input, select, textarea'))
          .filter((node) => node.getBoundingClientRect().height < 43.9 || node.getBoundingClientRect().width < 43.9)
          .map((node) => node.className);
        const bare = seen.filter((node) => node.matches('input, select, textarea') && !node.labels.length).length;
        return { wider: sheet.scrollWidth - sheet.clientWidth, past, clash, small, bare };
      });
      const clean = { wider: 0, past: [], clash: 0, small: [], bare: 0 };
      assert.deepEqual(await inspect(), clean, `the page at ${width}`);
      await page.getByRole('button', { name: 'ADD INCOME' }).click();
      await save(page);
      assert.deepEqual(await inspect(), clean, `the sheet at ${width}`);
      await page.keyboard.press('Escape');
      await shut(page);
    }
  },

  async 'on a phone the filters fold away'() {
    const page = await open({ size: [390, 844] });
    await seed(page, SAMPLE);
    await rows(page, 4);
    const toggle = page.getByRole('button', { name: 'Filter', exact: true });
    assert.equal(await page.getByLabel('Category').isVisible(), false);
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await page.getByLabel('Category').selectOption('income');
    assert.deepEqual(await names(page), ['Payout', 'Old lesson']);
  },

  async 'a failure to read is shown and can be tried again'() {
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    contexts.push(context);
    await context.addInitScript(() => {
      const { getAll } = IDBObjectStore.prototype;
      window.broken = true;
      IDBObjectStore.prototype.getAll = function (...given) {
        if (window.broken) throw new Error('broken on purpose');
        return getAll.apply(this, given);
      };
    });
    const page = await visit(context, '#expenses').catch(() => context.pages()[0]);
    await page.waitForSelector('.expenses .ui-state.is-error');
    await page.evaluate(() => { window.broken = false; });
    await page.getByRole('button', { name: 'Try again' }).click();
    await ready(page);
    errors = errors.filter((text) => !/AEVUM:/.test(text));
  },

  async 'refinement is a quiet page'() {
    const page = await open();
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${address}#refinement`);
      await page.waitForSelector('.refinement');
      assert.equal(await page.textContent('.shell-main h1'), 'REFINEMENT');
      assert.equal(await page.textContent('.refinement-text'), 'This page is being prepared.');
      assert.equal(await page.evaluate(() => {
        const sheet = document.querySelector('.shell-sheet');
        return sheet.scrollWidth - sheet.clientWidth;
      }), 0);
    }
  },
};

(async () => {
  await new Promise((resolve) => { server.listen(0, 'localhost', resolve); });
  address = `http://localhost:${server.address().port}/`;
  browser = await chromium.launch();
  const wanted = process.argv.slice(2);
  let failed = 0;
  for (const [name, test] of Object.entries(tests)) {
    if (wanted.length && !wanted.some((word) => name.includes(word))) continue;
    errors = [];
    try {
      const note = await test();
      assert.deepEqual(errors, [], 'errors in the console');
      console.log(`ok    ${name}${note ? ` (${note})` : ''}`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL  ${name}\n${error.stack}`);
    }
    await Promise.all(contexts.map((made) => made.close()));
    contexts = [];
  }
  await browser.close();
  server.close();
  console.log(failed ? `${failed} failed` : 'All passed');
  process.exitCode = failed ? 1 : 0;
})();
