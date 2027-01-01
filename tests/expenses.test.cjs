// The Expenses and Refinement pages in a real browser: node tests/expenses.test.cjs

const assert = require('node:assert/strict');
const { at, newContext, script, expect, shot, run } = require('./helpers/web.cjs');

async function visit(context, hash = '#expenses') {
  const page = await context.newPage();
  // The other two pages have tests of their own; the entrance fetches them ahead of time.
  await page.route(/\/js\/sections\/(journal|calendar)\.js/, script('export const createSection = () => ({ destroy() {} });'));
  await page.goto(at(hash));
  if (hash === '#expenses') await ready(page);
  return page;
}
const ready = (page) => page.waitForSelector('.expenses-account:not([hidden])');

const open = async (options) => visit(await newContext({ reducedMotion: 'reduce', ...options }));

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
    const other = await visit(page.context());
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
    await page.getByRole('searchbox').fill('o');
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
        const bare = seen.filter((node) => node.matches('input, select, textarea') && !node.labels.length && !node.getAttribute('aria-label')).length;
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
    const context = await newContext({ reducedMotion: 'reduce' });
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
    expect(/AEVUM:/);
  },

  async 'refinement is a quiet page'() {
    const page = await open();
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(at('#refinement'));
      await page.waitForSelector('.refinement');
      assert.equal(await page.textContent('.shell-main h1'), 'REFINEMENT');
      assert.equal(await page.textContent('.refinement-text'), 'This page is being prepared.');
      assert.equal(await page.evaluate(() => {
        const sheet = document.querySelector('.shell-sheet');
        return sheet.scrollWidth - sheet.clientWidth;
      }), 0);
    }
  },

  async 'a form left half filled is there again, one for each kind, and goes once saved or let go'() {
    const page = await open();
    const press = (name) => page.getByRole('button', { name }).click();
    const values = () => page.$$eval('dialog [name]', (all) => all.map((node) => node.value));
    const away = async (leave) => {
      await leave();
      await page.waitForFunction(() => !document.querySelector('dialog, .expenses'));
      await page.getByText('What you typed is kept').waitFor();
      await page.evaluate(() => { location.hash = '#expenses'; });
      await ready(page);
    };
    const today = await page.evaluate(async () => (await import('/js/data/dates.js')).today());
    await press('ADD EXPENSE');
    await fill(page, { description: 'Long typed thing', amount: '1x', notes: 'Many notes' });
    await away(() => page.evaluate(() => { location.hash = '#calendar'; }));
    await press('ADD INCOME');
    assert.deepEqual(await values(), ['', '', today, '', '']);
    assert.equal(await page.getByText('This is what you had begun.').isVisible(), false);
    await fill(page, { description: 'Payout' });
    await away(() => page.goBack());
    await page.reload();
    await ready(page);
    await press('ADD EXPENSE');
    await page.getByText('This is what you had begun.').waitFor();
    assert.deepEqual(await values(), ['Long typed thing', '1x', today, '', 'Many notes']);
    await fill(page, { amount: '10', category: 'Other' });
    await save(page);
    await same(page, ['Long typed thing']);
    await press('ADD EXPENSE');
    assert.deepEqual(await values(), ['', '', today, '', '']);
    await page.keyboard.press('Escape');
    await shut(page);
    await press('ADD INCOME');
    assert.equal((await values())[0], 'Payout');
    await press('Start afresh');
    assert.deepEqual(await values(), ['', '', today, '', '']);
    assert.equal(await focused(page), ''); // in the first field
    // Escape still asks, and what is let go then does not come back.
    await fill(page, { description: 'Nothing' });
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: 'Close without saving?' }).getByRole('button', { name: 'Close', exact: true }).last().click();
    await shut(page);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('aevum-drafts')), null);
    assert.equal((await names(page)).length, 1);
  },

  async 'a draft is for nobody but who wrote it'() {
    const page = await open();
    const begin = async () => {
      await page.getByRole('button', { name: 'ADD EXPENSE' }).click();
      const text = await page.inputValue('dialog [name=description]');
      await page.fill('dialog [name=description]', 'Mine alone');
      await page.evaluate(() => { location.hash = '#calendar'; });
      await page.waitForFunction(() => !document.querySelector('dialog, .expenses'));
      return text;
    };
    await begin();
    const kept = await page.evaluate(() => sessionStorage.getItem('aevum-drafts'));
    assert.match(kept, /Mine alone/);
    // Somebody signs in here.
    await page.evaluate(async () => (await import('/js/data/whose.js')).setAccount({ id: 'other' }));
    assert.equal(await page.evaluate(async () => {
      const { draftsOf } = await import('/js/data/drafts.js');
      return draftsOf('new:expense').any || sessionStorage.getItem('aevum-drafts') !== null;
    }), false);
    // Left by another account before this page was loaded.
    await page.evaluate((text) => {
      localStorage.clear();
      sessionStorage.setItem('aevum-drafts', JSON.stringify({ ...JSON.parse(text), whose: 'aevum-other' }));
      location.hash = '#expenses';
    }, kept);
    await page.reload();
    await ready(page);
    assert.equal(await begin(), '');
    assert.doesNotMatch(await page.evaluate(() => sessionStorage.getItem('aevum-drafts')), /aevum-other/);
  },

  async 'an entry that the filter hides is said to be, and can be shown'() {
    const page = await open();
    await seed(page, SAMPLE);
    await rows(page, 4);
    await page.getByLabel('Category').selectOption('income');
    await rows(page, 2);
    await add(page, 'EXPENSE', { description: 'Hidden one', amount: '5', date: '2026-04-01', category: 'Resets' });
    const line = page.locator('.expenses-hidden');
    await line.getByText('“Hidden one” is saved, but the filter hides it.').waitFor();
    assert.match(await page.locator('.ui-notice').textContent(), /saved, but the filter hides it/);
    await line.getByRole('button').click();
    await rows(page, 5);
    assert.match(await focused(page), /^Edit Hidden one/);
    assert.equal(await line.isVisible(), false);
    // One that shows needs no such words; choosing another filter by hand takes them back.
    await add(page, 'INCOME', { description: 'Seen', amount: '5', date: '2026-04-02', category: 'Other' });
    assert.equal(await line.isVisible(), false);
    await page.getByLabel('Category').selectOption('income');
    await add(page, 'EXPENSE', { description: 'Again', amount: '5', date: '2026-04-03', category: 'Other' });
    await line.waitFor();
    await page.getByLabel('Category').selectOption('expense');
    assert.equal(await line.isVisible(), false);
  },

  async 'the history comes before the trading, which is one press away'() {
    for (const size of [[1440, 900], [390, 844]]) {
      const page = await open({ size });
      await seed(page, Array.from({ length: 40 }, (_, i) => ['expense', `Fee ${i}`, 100, '2026-05-05', 'Other']));
      await rows(page, 40);
      assert.deepEqual(await page.$$eval('.expenses-account h2', (all) => all.map((node) => node.textContent).slice(0, 2)), ['History', 'Trading performance']);
      const inSight = (selector) => page.locator(selector).evaluate((node) => {
        const { top, bottom } = node.getBoundingClientRect();
        return top >= 0 && bottom <= innerHeight;
      });
      assert.ok(await inSight('.expenses-row:first-child'), `the newest entry at ${size}`);
      await shot(page, `expenses-${size[0]}`);
      await page.getByRole('button', { name: 'See Trading performance' }).click();
      assert.ok(await inSight('.performance-heading'));
      assert.equal(await focused(page), 'Trading performance');

      // One with an old date goes to the end of the list, and is shown there.
      await add(page, 'EXPENSE', { description: 'Long ago', amount: '5', date: '2020-01-01', category: 'Other' });
      await rows(page, 41);
      await page.waitForFunction(() => /^Edit Long ago/.test(document.activeElement.getAttribute('aria-label')));
      assert.ok(await inSight('.expenses-row:last-child'));
      // Repeated from there, it is the newest.
      await page.getByRole('button', { name: /^Repeat Long ago/ }).click();
      await save(page);
      await rows(page, 42);
      await page.waitForFunction(() => document.querySelector('.expenses-row').contains(document.activeElement));
      assert.ok(await inSight('.expenses-row:first-child'));
      // In sight already: the focus stays on the button for the next one.
      await add(page, 'EXPENSE', { description: 'Now', amount: '5', category: 'Other' });
      await rows(page, 43);
      assert.equal(await focused(page), 'ADD EXPENSE');
      await page.close();
    }
  },

  async 'words are looked for in the description, the category and the notes, together with the filters'() {
    const page = await open({ size: [390, 844] });
    await seed(page, [...SAMPLE, ['expense', 'Trader’s desk', 5000, '2026-04-01', 'Equipment', 'Bought in LISBON']]);
    await rows(page, 5);
    const box = page.getByRole('searchbox', { name: 'Find an entry' });
    await page.waitForFunction(() => document.activeElement.matches('.shell-main')); // once, after the page has opened
    for (const [words, list] of [['OLD', ['Old lesson', 'Old software']], ['payouts', ['Payout']], ["trader's lisbon", ['Trader’s desk']], ['old lisbon', []]]) {
      await box.fill(words);
      assert.deepEqual(await names(page), list, words);
    }
    assert.match(await page.textContent('.expenses-state'), /Nothing matches “old lisbon”\./);
    await shot(page, 'expenses-nothing-found');
    await box.fill('old');
    assert.equal(await page.textContent('.expenses-count'), '2 of 5 entries shown');
    assert.deepEqual(await filtered(page), ['$10.00', '$30.00', '$20.00']);
    assert.deepEqual(await figures(page), ['$159.00', '$2,030.00', '$1,871.00']);
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await page.getByLabel('Category').selectOption('income');
    assert.deepEqual(await names(page), ['Old lesson']);
    await shot(page, 'expenses-found');
    // Text twice as large.
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    assert.equal(await page.$eval('.shell-sheet', (sheet) => sheet.scrollWidth - sheet.clientWidth), 0);
    assert.deepEqual(await page.$$eval('.expenses-aside > *, .expenses-history-head > *, .expenses-search > *', (all) => all
      .filter((node) => node.getBoundingClientRect().right > innerWidth).map((node) => node.className)), []);
    await shot(page, 'expenses-large');
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    // Each is cleared by itself.
    await page.getByRole('button', { name: 'Clear filters' }).click();
    assert.deepEqual(await names(page), ['Old lesson', 'Old software']);
    await page.getByLabel('Category').selectOption('income');
    await page.getByRole('button', { name: 'Clear the search' }).click();
    assert.deepEqual(await names(page), ['Payout', 'Old lesson']);
    assert.equal(await box.evaluate((node) => node === document.activeElement), true);
    await box.fill('desk');
    assert.match(await page.textContent('.expenses-state'), /Nothing matches “desk” with these filters\./);
    await page.getByRole('button', { name: 'Show everything' }).click();
    await rows(page, 5);
    assert.equal(await box.inputValue(), '');
    await box.fill('desk');
    await box.press('Escape');
    await rows(page, 5);

    await box.fill('desk');
    await add(page, 'EXPENSE', { description: 'Lamp', amount: '5', category: 'Other' });
    await page.locator('.expenses-hidden').getByText('“Lamp” is saved, but the search hides it.').waitFor();
    await page.locator('.expenses-hidden').getByRole('button').click();
    await rows(page, 6);
    assert.match(await focused(page), /^Edit Lamp/);
  },

  async 'an entry is repeated with the date of today'() {
    const page = await open();
    await seed(page, [['expense', 'Data', 2950, '2026-01-05', 'Data feeds', 'Monthly']]);
    const today = await page.evaluate(async () => (await import('/js/data/dates.js')).today());
    await page.getByRole('button', { name: /^Repeat Data/ }).click();
    await page.getByRole('dialog', { name: 'Add expense' }).waitFor();
    assert.deepEqual(await page.$$eval('dialog [name]', (all) => all.map((node) => node.value)),
      ['Data', '29.50', today, 'Data feeds', 'Monthly']);
    await page.keyboard.press('Escape'); // nothing typed, nothing asked
    await shut(page);
    await page.getByRole('button', { name: /^Repeat Data/ }).click();
    await save(page);
    await rows(page, 2);
    assert.deepEqual(await page.evaluate(async () => (await (await import('/js/data/store.js')).transactions.list())
      .map(({ date, amountCents }) => [date, amountCents])), [[today, 2950], ['2026-01-05', 2950]]);
  },

  async 'the starting balance asks before what was typed is lost'() {
    const page = await open();
    const question = page.getByRole('dialog', { name: 'Close without saving?' });
    const form = page.getByRole('dialog', { name: 'Starting balance' });
    await page.getByRole('button', { name: 'Set starting balance' }).click();
    await page.keyboard.press('Escape');
    await shut(page);
    await page.getByRole('button', { name: 'Set starting balance' }).click();
    await form.getByRole('textbox').fill('50000');
    await page.keyboard.press('Escape');
    await question.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await form.getByRole('textbox').inputValue(), '50000');
    await form.getByRole('button', { name: 'Cancel' }).click();
    await question.getByRole('button', { name: 'Close', exact: true }).last().click();
    await shut(page);
  },
};

run(tests);
