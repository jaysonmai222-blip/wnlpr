// What a visitor may touch: node tests/gate.test.cjs [words of a name]
// Accounts are on, at an address that does not exist, and the popup is replaced by a counter.

const assert = require('node:assert/strict');
const { NOWHERE, at, newContext, script, expect, run } = require('./helpers/web.cjs');
const { arrived, sheet } = require('./helpers/days.cjs');

const DOOR = `
  window.opened = 0;
  export function openDoor() { window.opened += 1; return new Promise((resolve) => { window.shut = (isIn = false) => resolve(isIn); }); }
  export const accountLink = () => document.createElement('span');
`;
const config = (url) => `export const SUPABASE = { url: '${url}', key: 'x' };`;
/** Runs in the page: fills the store with a day, its trade, three images and a payment. */
async function seed() {
  const { images, journals, tags, trades, transactions } = await import('/js/data/store.js');
  const canvas = Object.assign(document.createElement('canvas'), { width: 800, height: 400 });
  canvas.getContext('2d').fillRect(0, 0, 40, 40);
  const blob = await new Promise((resolve) => { canvas.toBlob(resolve); });
  const file = new File([blob], 'chart.png', { type: 'image/png' });
  const { id: journalId } = await journals.create({ date: '2026-12-10', missed: 'The second entry', tags: ['FVG'] });
  const { id: tradeId } = await trades.create(journalId, { instrument: 'NQ', pnlCents: 5000, notes: 'Held it' });
  for (const kind of ['entry', 'exit']) await images.add({ journalId, tradeId, kind, file });
  const { id } = await images.add({ journalId, kind: 'page', file });
  // Not on the page any more, and old enough to be cleared away on leaving.
  const real = Date.now;
  Date.now = () => real() - 3600000;
  await images.add({ journalId, kind: 'page', file });
  Date.now = real;
  await journals.update(journalId, { page: [{ text: 'Waited for London' }, { image: id }, { text: 'Then sold' }] });
  await tags.add('Patience');
  await transactions.create({ type: 'expense', description: 'Data feed', amountCents: 4500, date: '2026-12-01', category: 'Other' });
}

/** Everything in the store, as text. */
const contents = (page) => page.evaluate(async () => {
  const { images, journals, tags, trades, transactions } = await import('/js/data/store.js');
  const days = await journals.list();
  const parts = await Promise.all(days.map(async ({ id }) => [await trades.list(id), await images.list({ journalId: id })]));
  return JSON.stringify([days, parts, await tags.list(), await transactions.list()]);
});

async function open(hash, { account = null, ...options } = {}) {
  const context = await newContext(options);
  await context.route(`${NOWHERE}/**`, (route) => route.fulfill({ status: 503, body: '{}' }));
  let url = '';
  await context.route(/\/js\/config\.js$/, (route) => script(config(url))(route));
  await context.route(/\/js\/account\/door\.js$/, script(DOOR));
  const page = await context.newPage();
  await page.goto(at('blank'));
  if (account) {
    url = NOWHERE;
    await page.evaluate((who) => localStorage.setItem('aevum-account', JSON.stringify(who)), account);
    await page.reload();
  }
  await page.evaluate(seed);
  url = NOWHERE;

  await page.goto(at(hash));
  await arrived(page);
  await page.evaluate(async () => {
    const { startGate } = await import('/js/account/gate.js');
    startGate();
    startGate(); // twice is once
    await import('/js/account/door.js');
  });
  return page;
}

const PAUSE = 150; // ms; long enough for a second popup to show itself
const count = async (page) => {
  await page.waitForTimeout(PAUSE);
  return page.evaluate(() => window.opened);
};

/** Does something, expects exactly `wanted` popups, and closes what opened. */
async function opens(page, what, work, wanted = 1) {
  const before = await count(page);
  await work();
  if (wanted) await page.waitForFunction((least) => window.opened >= least, before + wanted).catch(() => {}); // counted below
  assert.equal(await count(page) - before, wanted, what);
  await page.evaluate(() => window.shut?.());
  await page.waitForTimeout(0);
}
const quietly = (page, what, work) => opens(page, what, work, 0);

const go = async (page, hash, wanted) => {
  await page.evaluate((to) => { location.hash = to; }, hash);
  await page.waitForSelector(wanted);
};
const dayReady = (page) => page.waitForSelector('.page-open img');

// Handed over as the browser does. type: 'paste', 'dragover' or 'drop'
const hand = (page, type, selector) => page.$eval(selector, (node, kind) => {
  const data = new DataTransfer();
  data.items.add(new File(['x'], 'chart.png', { type: 'image/png' }));
  const event = kind === 'paste'
    ? new ClipboardEvent(kind, { clipboardData: data, bubbles: true, cancelable: true })
    : new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true });
  node.dispatchEvent(event);
  return event.defaultPrevented;
}, type);

const tests = {
  async 'a visitor looks round all four pages without being asked'() {
    const page = await open('#journal');
    const before = await contents(page);
    await quietly(page, 'the search', async () => {
      const words = page.getByRole('searchbox');
      await words.click();
      await page.keyboard.type('sold');
      await page.getByText('1 of 1 entry').waitFor();
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Backspace');
      assert.equal(await words.inputValue(), '');
      await page.getByRole('button', { name: 'Filter', exact: true }).click();
      await page.getByRole('button', { name: 'Filter', exact: true }).click();
    });
    await quietly(page, 'the journal', async () => {
      await page.click('.journal-card[data-id]');
      await dayReady(page);
      await page.getByText('Done for the day?').click();
      await page.click('.page-open');
      await page.click('.ui-dialog .ui-close');
      await page.click('.journal-more > summary');
      await page.click('.trade-toggle');
      await page.locator('.gallery-thumb').first().click();
      await page.getByRole('button', { name: 'Next' }).click();
      await page.click('.ui-dialog .ui-close');
      await page.click('.trade-toggle');
      await page.click('.journal-back');
      await page.waitForSelector('.journal-library:not([hidden])');
    });
    await quietly(page, 'the calendar', async () => {
      await go(page, '#calendar/2026-12', '.calendar-grid');
      await page.click('.calendar-turn.is-back');
      await page.getByRole('heading', { name: 'November 2026' }).waitFor();
      await page.click('.calendar-turn.is-forward');
      await page.getByRole('heading', { name: 'December 2026' }).waitFor();
      await page.click('[data-period="all"]');
      await page.focus('[data-date="2026-12-10"]');
      await page.keyboard.press('ArrowRight');
      await page.click('[data-date="2026-12-11"]');
      await page.getByRole('button', { name: 'Cancel' }).click();
      await page.click('[data-date="2026-12-10"]');
      await dayReady(page);
    });
    await quietly(page, 'the other two', async () => {
      await go(page, '#expenses', '.expenses-row');
      await page.getByText('Data feed', { exact: true }).click();
      await page.click('[data-range="YTD"]');
      await page.click('[data-range="All"]');
      await page.click('.performance-curve');
      await page.keyboard.press('ArrowLeft');
      await go(page, '#refinement', '.refinement-title');
      await page.click('.refinement-title');
    });
    await page.waitForTimeout(700);
    assert.equal(await contents(page), before, 'only looking changed something');
    assert.deepEqual(page.errors, []);
    assert.equal(await page.locator('.ui-notice').count(), 0);
  },

  async 'every button and field asks once and stores nothing'() {
    const page = await open('#journal');
    const before = await contents(page);
    const press = (name, options) => opens(page, name, () => page.getByRole('button', { name, ...options }).first().click());
    await press('ADD NEW JOURNAL');
    assert.equal(await page.locator('dialog').count(), 0);

    await go(page, '#journal/2026-12-10', '.trade-toggle');
    await dayReady(page);
    for (const name of ['Add image', 'Remove image', 'Add trade', 'Delete this journal', 'Choose tags', 'London']) await press(name);
    await opens(page, 'the page', () => sheet(page).getByText('Then sold').click());
    await opens(page, 'a date', () => page.getByLabel('Date', { exact: true }).click());
    await opens(page, 'a label', () => page.getByText('Missed opportunities').click());
    await opens(page, 'a text area', () => page.getByLabel('Rule violations').click());
    await page.click('.trade-toggle');
    await opens(page, 'a choice', () => page.getByLabel('Direction').click());
    await press('Delete trade');
    await page.locator('.gallery-thumb').first().click();
    await opens(page, 'a caption', () => page.getByLabel('Caption').click());
    await press('Delete image');
    await page.click('.ui-dialog .ui-close');
    assert.equal(await page.evaluate(() => document.activeElement.matches('input, select, textarea')), false);

    await go(page, '#journal/2026-12-11', '.journal-offer');
    await press('Create journal');
    await go(page, '#calendar/2026-12', '.calendar-grid');
    await opens(page, 'the period', () => page.getByLabel('From').click());
    await page.click('[data-date="2026-12-11"]');
    await press('Create journal');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await go(page, '#expenses', '.expenses-row');
    for (const name of ['ADD EXPENSE', 'ADD INCOME', 'Set starting balance', 'Edit', 'Delete']) await press(name);
    for (const label of ['Category', 'From', 'Order']) await opens(page, label, () => page.getByLabel(label, { exact: true }).click());

    assert.equal(await contents(page), before);
    assert.deepEqual(page.errors, []);
  },

  async 'pasting, cutting and dropping ask once and add nothing'() {
    const page = await open('#journal/2026-12-10');
    await dayReady(page);
    const before = await contents(page);
    await opens(page, 'paste', () => hand(page, 'paste', '.page-sheet'));
    await quietly(page, 'dragover', async () => assert.equal(await hand(page, 'dragover', '.page-sheet p'), true));
    await opens(page, 'drop', async () => assert.equal(await hand(page, 'drop', '.page-sheet p'), true));
    await opens(page, 'drop beside the page', async () => assert.equal(await hand(page, 'drop', '.journal-day-title'), true));
    await page.getByLabel('Missed opportunities').focus();
    await page.keyboard.press('Control+A');
    await opens(page, 'cut', () => page.keyboard.press('Control+X'));
    await opens(page, 'text put in without a key', () => page.keyboard.insertText('é'));
    assert.equal(await page.getByLabel('Missed opportunities').inputValue(), 'The second entry');
    assert.equal(await contents(page), before);
    assert.deepEqual(page.errors, []);
  },

  async 'words can be selected and copied'() {
    const page = await open('#journal/2026-12-10', { permissions: ['clipboard-read', 'clipboard-write'] });
    await dayReady(page);
    const box = await sheet(page).getByText('Waited for London').boundingBox();
    await quietly(page, 'selecting', async () => {
      await page.mouse.move(box.x + 1, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 300, box.y + box.height / 2, { steps: 5 });
      await page.mouse.up();
      await page.keyboard.press('Control+C');
    });
    assert.equal((await page.evaluate(() => navigator.clipboard.readText())).trim(), 'Waited for London');
  },

  async 'the keyboard passes through, and asks only when it would change something'() {
    const page = await open('#journal/2026-12-10');
    await dayReady(page);
    const before = await contents(page);
    const seen = new Set();
    await quietly(page, 'Tab through the whole page', async () => {
      for (let i = 0; i < 60; i += 1) {
        await page.keyboard.press('Tab');
        seen.add(await page.evaluate(() => document.activeElement.getAttribute('aria-label')
          ?? document.activeElement.labels?.[0]?.textContent ?? document.activeElement.textContent));
      }
      await page.keyboard.press('Shift+Tab');
    });
    for (const name of ['Journal page', 'Missed opportunities', 'Delete this journal']) assert(seen.has(name), `${name} was not reached`);

    const date = page.getByLabel('Date', { exact: true });
    const missed = page.getByLabel('Missed opportunities');
    for (const [name, control, keys, wanted] of [
      ['harmless keys', missed, ['Escape', 'Shift', 'Control', 'ArrowLeft', 'Control+A', 'Control+C'], 0],
      ['a letter', missed, ['x'], 1], ['Enter', missed, ['Enter'], 1], ['Backspace', missed, ['Backspace'], 1],
      ['Space', missed, ['Space'], 1], ['an arrow on a date', date, ['ArrowUp'], 1], ['a digit on a date', date, ['3'], 1],
      ['a letter on the page', sheet(page), ['x'], 1],
      ['Enter on a button', page.getByRole('button', { name: 'Add trade' }), ['Enter'], 1],
      ['Space on a button', page.getByRole('button', { name: 'Add trade' }), ['Space'], 1],
      ['Enter on the way back', page.locator('.trade-toggle'), ['Enter'], 0],
    ]) {
      await opens(page, name, async () => {
        await control.focus();
        for (const key of keys) await page.keyboard.press(key);
      }, wanted);
    }
    await opens(page, 'an arrow on a choice', async () => {
      await page.getByLabel('Direction').focus();
      await page.keyboard.press('ArrowDown');
    });
    assert.equal(await page.getByLabel('Direction').inputValue(), '');
    assert.equal(await date.inputValue(), '2026-12-10');
    assert.equal(await contents(page), before);
    assert.deepEqual(page.errors, []);
  },

  async 'a tap on a phone asks once and brings up no keyboard'() {
    const page = await open('#journal/2026-12-10', { size: [390, 844], hasTouch: true, isMobile: true });
    await dayReady(page);
    const before = await contents(page);
    await opens(page, 'a button', () => page.getByRole('button', { name: 'Add trade' }).tap());
    await opens(page, 'the page', () => sheet(page).getByText('Then sold').tap());
    await opens(page, 'a field', () => page.getByLabel('Missed opportunities').tap());
    assert.equal(await page.evaluate(() => document.activeElement.matches('input, select, textarea, [contenteditable="true"]')), false);
    await quietly(page, 'looking', async () => {
      await page.locator('.trade-toggle').tap();
      await page.locator('.journal-back').tap();
      await page.waitForSelector('.journal-library:not([hidden])');
    });
    await go(page, '#expenses', '.expenses-row');
    await quietly(page, 'unfolding the filters', () => page.getByRole('button', { name: 'Filter', exact: true }).tap());
    await opens(page, 'a filter', () => page.getByLabel('Category').tap());
    assert.equal(await contents(page), before);
    assert.deepEqual(page.errors, []);
  },

  async 'the header stays free'() {
    const page = await open('#journal');
    await quietly(page, 'the header', async () => {
      await page.click('.shell-link[data-section="expenses"]');
      await page.waitForSelector('.expenses-row');
    });
  },

  async 'signed in, nothing is in the way'() {
    expect(/status of 503/); // the account is asked whether it is still there, and nothing answers
    const page = await open('#journal/2026-12-10', { account: { id: 'x', email: 'a@b.c' } });
    await dayReady(page);
    await quietly(page, 'working', async () => {
      await sheet(page).getByText('Then sold').click();
      await page.keyboard.press('End');
      await page.keyboard.type(' at noon');
      await page.getByLabel('Missed opportunities').fill('None');
      await page.getByRole('button', { name: 'London' }).click();
      await page.click('.journal-back');
      await page.waitForSelector('.journal-library:not([hidden])');
    });
    const kept = await contents(page);
    for (const text of ['Then sold at noon', '"missed":"None"', '"sessions":["London"]']) assert(kept.includes(text), text);
  },

  async 'what was asked for is carried on with after signing in, and nothing else is'() {
    for (const [hash, press, then] of [
      ['#journal', '.journal-add', 'dialog .journal-create'], ['#backtest', '.journal-add', '.page-sheet[contenteditable="true"]'],
      ['#expenses', 'text=ADD EXPENSE', 'dialog .ui-field'], ['#journal/2026-12-10', 'text=/^Delete this journal/', null],
    ]) {
      for (const isIn of [false, true]) {
        const page = await open(hash);
        await page.click(press);
        await page.waitForFunction(() => window.opened === 1);
        await page.evaluate(async (yes) => {
          if (yes) (await import('/js/data/whose.js')).setAccount({ id: 'z', email: 'a@b.c' });
          window.shut(yes);
        }, isIn);
        if (isIn && then) await page.waitForSelector(then);
        else {
          await page.waitForTimeout(400);
          assert.equal(await page.locator('dialog').count(), 0, `${hash} ${isIn}`);
        }
        assert.equal(await count(page), 1);
      }
    }
  },

  async 'signing in on an open page frees it at once'() {
    const page = await open('#journal');
    await page.evaluate(async () => (await import('/js/data/whose.js')).setAccount({ id: 'y', email: 'a@b.c' }));
    await quietly(page, 'adding a journal', async () => {
      await page.click('.journal-add');
      await page.getByRole('button', { name: 'Create journal' }).click();
      await page.waitForSelector('.page-sheet[contenteditable="true"]');
    });
  },
};

run(tests);
