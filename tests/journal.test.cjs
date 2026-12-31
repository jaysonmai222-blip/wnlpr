// The Journal in a real browser, on the whole site: node tests/journal.test.cjs [words of a name]
// Needs Playwright, which only the tests use.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2',
};
const SIZES = [[320, 568], [390, 844], [768, 1024], [1024, 768], [1440, 900]];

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

// The shell places the focus on arrival; typing before that would go astray.
const arrived = (page) => page.waitForFunction(() => document.activeElement?.matches('.shell-main'));

async function open(hash = '#journal', { size = [1440, 900], days = [], ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, ...options });
  contexts.push(context);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && page.errors.push(message.text()));
  if (days.length) {
    // Written before the page is seen, from a page of the same origin that shows nothing.
    await page.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: '<title>blank</title>' }));
    await page.goto(`${address}blank`);
    await page.evaluate(async (all) => {
      const { journals, trades } = await import('/js/data/store.js');
      for (const { trades: deals = [], ...fields } of all) {
        const { id } = await journals.create(fields);
        for (const deal of deals) await trades.create(id, deal);
      }
    }, days);
  }
  await page.goto(address + hash);
  await page.waitForSelector(':is(.journal-library:not([hidden]), .journal-day, .ui-state)');
  await arrived(page);
  return page;
}

const stored = (page, date) => page.evaluate(async (day) => (
  (await import('/js/data/store.js')).journals.byDate(day)), date);
const inStore = (page, work, given) => page.evaluate(`(async () => {
  const store = await import('/js/data/store.js');
  return (${work})(store, ${JSON.stringify(given) ?? 'undefined'});
})()`);
const until = (page, work, given) => page.waitForFunction(work, given, { timeout: 5000 });
const card = (page, name) => page.getByRole('button', { name });
const dayShown = (page, spoken) => page.getByRole('heading', { level: 1, name: spoken }).waitFor({ timeout: 5000 });
const wall = (page) => page.waitForSelector('.journal-library:not([hidden])', { timeout: 5000 });
const pill = (page, state) => page.waitForSelector(`.journal-save[data-state="${state}"]`, { state: 'attached', timeout: 5000 });
const hashIs = (page, hash) => until(page, (wanted) => location.hash === wanted, hash);
const money = (page) => page.locator('.journal-overview').getByRole('textbox', { name: 'Realized P&L' });
const control = (page, label) => (label === 'Realized P&L' ? money(page) : page.getByLabel(label, { exact: true }));
const fill = (page, label, text) => control(page, label).fill(text);
const sheet = (page) => page.getByRole('textbox', { name: 'Journal page' });
const writable = (page) => page.waitForSelector('.page-sheet[contenteditable="true"]', { timeout: 5000 });
const write = async (page, text) => { await writable(page); await sheet(page).fill(text); };
const more = (page) => page.getByText('More, if you want it').click();
const words = (day) => (day.page ?? []).map(({ text }) => text ?? '[image]').join('|');
const drawn = (page) => page.$$eval('.page-sheet > *', (all) => all.map((node) => (
  node.nodeName === 'FIGURE' ? '[image]' : node.textContent)).join('|'));
const becomes = async (read, wanted) => {
  let got;
  for (let tries = 0; tries < 60; tries += 1) {
    got = await read();
    if (got === wanted) return;
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
  assert.equal(got, wanted);
};

// As the browser hands it over on Ctrl+V. things: { image: [w, h] | text | html }
const paste = (page, things) => page.evaluate(async ({ image, text, html }) => {
  const data = new DataTransfer();
  if (image) {
    const canvas = Object.assign(document.createElement('canvas'), { width: image[0], height: image[1] });
    canvas.getContext('2d').fillRect(0, 0, 40, 40);
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve); });
    data.items.add(new File([blob], 'chart.png', { type: 'image/png' }));
  }
  if (text) data.setData('text/plain', text);
  if (html) data.setData('text/html', html);
  document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, things);
const imagesOf = (page, date) => inStore(page, async ({ journals, images }, day) => (
  (await images.list({ journalId: (await journals.byDate(day)).id })).length), date);

// Of the page and of everything it scrolls.
const overflow = (page) => page.evaluate(() => {
  const sheet = document.querySelector('.shell-sheet');
  const wide = [...sheet.querySelectorAll('.shell-main *')].filter((node) => {
    const { left, right, width } = node.getBoundingClientRect();
    return width > 1 && (right > innerWidth + 0.5 || left < -0.5);
  });
  return { by: sheet.scrollWidth - sheet.clientWidth, wide: wide.map((node) => node.className || node.tagName).slice(0, 5) };
});

const MIXED = [
  { date: '2026-12-10' }, { date: '2026-12-09', pnlCents: 35000 },
  { date: '2026-12-08', pnlCents: -20000 }, { date: '2026-12-07', pnlCents: 0 },
  { date: '2026-12-04', pnlCents: 99900, trades: [{ pnlCents: 10000 }, { pnlCents: 5000 }, {}] },
];
const many = (n) => Array.from({ length: n }, (_, i) => ({
  date: `2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
  pnlCents: [null, 12500, -8000, 0][i % 4],
}));

const tests = {
  async 'an empty journal, and the first day made in it'() {
    const page = await open();
    await page.getByText('Nothing is written yet').waitFor();
    assert.equal(await page.getByRole('heading', { level: 1 }).textContent(), 'Journal');
    await page.getByText('No results recorded').waitFor();
    await card(page, 'ADD NEW JOURNAL').click();
    const dialog = page.getByRole('dialog', { name: 'New journal' });
    const today = await page.evaluate(async () => (await import('/js/data/dates.js')).today());
    assert.equal(await dialog.getByLabel('Date').inputValue(), today);
    await dialog.getByLabel('Date').fill('');
    await dialog.getByRole('button', { name: 'Create journal' }).click();
    await dialog.getByText('Choose a day.').waitFor();
    await dialog.getByLabel('Date').fill('2026-12-10');
    await dialog.getByRole('button', { name: 'Create journal' }).click();
    await dayShown(page, 'Thursday, December 10, 2026');
    await hashIs(page, '#journal/2026-12-10');
    assert.equal((await stored(page, '2026-12-10')).pnlCents, null);
    await page.getByRole('button', { name: 'All journals' }).click();
    await wall(page);
    await page.getByText('1 entry').waitFor();
    assert.equal(await page.getByText('Nothing is written yet').count(), 0);
    assert.deepEqual(page.errors, []);
  },

  async 'a day that is taken is opened, never made twice'() {
    const page = await open('#journal', { days: [{ date: '2026-12-10' }] });
    await card(page, 'ADD NEW JOURNAL').click();
    await page.getByRole('dialog').getByLabel('Date').fill('2026-12-10');
    await page.getByText('Dec 10, 2026 already has a journal').waitFor();
    await page.getByRole('button', { name: 'Open journal' }).click();
    await dayShown(page, 'Thursday, December 10, 2026');
    assert.equal(await inStore(page, async ({ journals }) => (await journals.list()).length), 1);
    // Two quick presses are one journal as well.
    await page.goBack();
    await wall(page);
    await card(page, 'ADD NEW JOURNAL').click();
    await page.getByRole('dialog').getByLabel('Date').fill('2026-12-11');
    await page.getByRole('button', { name: 'Create journal' }).evaluate((node) => { node.click(); node.click(); });
    await dayShown(page, 'Friday, December 11, 2026');
    assert.equal(await inStore(page, async ({ journals }) => (await journals.list()).length), 2);
    assert.deepEqual(page.errors, []);
  },

  async 'each status has its word, its figure and its colour'() {
    const page = await open('#journal', { days: MIXED });
    const got = await page.$$eval('.journal-card[data-id]', (cards) => cards.map((node) => {
      const text = (name) => node.querySelector(`.journal-card-${name}`).textContent;
      return [text('status'), text('pnl'), text('trades'), text('note'),
        getComputedStyle(node.querySelector('.journal-card-status')).color];
    }));
    const [grey, green, red] = ['rgb(95, 90, 82)', 'rgb(53, 89, 60)', 'rgb(142, 27, 31)'];
    assert.deepEqual(got, [
      ['Unrecorded', '–', '0 trades', '', grey],
      ['Win', '+$350.00', '0 trades', '', green],
      ['Loss', '−$200.00', '0 trades', '', red],
      ['Neutral', '$0.00', '0 trades', '', grey],
      ['Win', '+$150.00', '3 trades', '1 trade without P&L', green],
    ]);
    await card(page, 'Thursday, December 10, 2026, Unrecorded, P&L not recorded, 0 trades').waitFor();
    assert.equal(await page.textContent('.journal-totals'), '5 entries+$300.00 realized');
    assert.deepEqual(page.errors, []);
  },

  async 'the wall has five columns on a desktop, and cards of one size'() {
    const page = await open('#journal', { days: many(12) });
    for (const [width, columns] of [[1440, 5], [1024, 5], [860, 4], [768, 3], [600, 3], [390, 2], [320, 2]]) {
      await page.setViewportSize({ width, height: 900 });
      const cells = await page.$$eval('.journal-cell', (all) => all.map((node) => {
        const { top, width: w, height } = node.getBoundingClientRect();
        return [Math.round(top), Math.round(w), Math.round(height)];
      }));
      assert.equal(cells.filter(([top]) => top === cells[0][0]).length, columns, `${width} px wide`);
      const [[, w, h]] = cells;
      assert.ok(cells.every(([, a, b]) => Math.abs(a - w) <= 1 && Math.abs(b - h) <= 1), `one size at ${width}`);
      assert.ok(h / w > 1.25 && h / w < 1.6, `upright at ${width}: ${w} by ${h}`);
    }
    assert.equal(await page.$eval('.journal-grid > :first-child', (node) => node.textContent), 'ADD NEW JOURNAL');
  },

  async 'what is written is there after a reload'() {
    const page = await open('#journal/2026-12-10', { days: [{ date: '2026-12-10' }] });
    await dayShown(page, 'Thursday, December 10, 2026');
    const written = {
      'Realized P&L': '-1,250.50', 'Hypothetical outcome': '+$900 if held', 'Rule violations': 'None',
    };
    await write(page, 'Waited. <b>Not bold</b>');
    assert.equal(await page.getByLabel('Rule violations').isVisible(), false);
    await more(page);
    for (const [label, text] of Object.entries(written)) await fill(page, label, text);
    await pill(page, 'saved');
    await until(page, () => document.querySelector('.journal-result').textContent.startsWith('Loss−$1,250.50'));
    await page.reload();
    await arrived(page);
    await dayShown(page, 'Thursday, December 10, 2026');
    written['Realized P&L'] = '-1250.50';
    for (const [label, text] of Object.entries(written)) {
      assert.equal(await control(page, label).inputValue(), text);
    }
    const day = await stored(page, '2026-12-10');
    assert.deepEqual([day.pnlCents, words(day)], [-125050, 'Waited. <b>Not bold</b>']);
    assert.equal(await drawn(page), 'Waited. <b>Not bold</b>');
    assert.ok(await page.getByLabel('Rule violations').isVisible(), 'what is filled in is not folded away');
    // Emptied, it is unrecorded again, not zero.
    await fill(page, 'Realized P&L', '');
    await until(page, () => document.querySelector('.journal-result').textContent.startsWith('UnrecordedNot recorded'));
    await fill(page, 'Realized P&L', '0');
    await until(page, () => document.querySelector('.journal-result').textContent.startsWith('Neutral$0.00'));
    assert.deepEqual(page.errors, []);
  },

  async 'an amount that is none is pointed out, and the rest still saves'() {
    const page = await open('#journal/2026-12-09', { days: MIXED });
    await fill(page, 'Realized P&L', 'a lot');
    await write(page, 'Kept');
    await page.getByText('Enter an amount like').waitFor();
    await pill(page, 'saved');
    const day = await stored(page, '2026-12-09');
    assert.deepEqual([day.pnlCents, words(day)], [35000, 'Kept']);
    await page.getByRole('button', { name: 'All journals' }).click();
    await page.getByRole('dialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await money(page).inputValue(), 'a lot');
  },

  async 'a journal moves to another day, unless that is taken'() {
    const page = await open('#journal', { days: MIXED });
    await card(page, /December 9/).click();
    await dayShown(page, 'Wednesday, December 9, 2026');
    await more(page);
    await fill(page, 'Date', '2026-12-08');
    await page.getByText('Dec 8, 2026 already has a journal').waitFor();
    assert.equal(await page.getByLabel('Date', { exact: true }).inputValue(), '2026-12-09');
    await write(page, 'Not held up');
    await fill(page, 'Date', '2026-12-15');
    await dayShown(page, 'Tuesday, December 15, 2026');
    await hashIs(page, '#journal/2026-12-15');
    await pill(page, 'saved');
    const day = await stored(page, '2026-12-15');
    assert.deepEqual([day.pnlCents, words(day), await stored(page, '2026-12-09')], [35000, 'Not held up', null]);
    await page.goBack(); // no step in the history for the day it left
    await wall(page);
    await until(page, () => /December 15/.test(document.querySelector('.journal-card[data-id]').ariaLabel));
    assert.deepEqual(page.errors, []);
  },

  async 'a date typed by keyboard waits until it is whole'() {
    const page = await open('#journal/2026-12-09', { days: MIXED });
    await more(page);
    await page.getByLabel('Date', { exact: true }).focus();
    await page.keyboard.type('11202025');
    await page.waitForTimeout(150);
    assert.equal((await stored(page, '2026-12-09')).pnlCents, 35000);
    await page.keyboard.press('Enter');
    await hashIs(page, '#journal/2025-11-20');
    assert.equal(await inStore(page, async ({ journals }) => (await journals.list()).length), 5);
  },

  async 'deleting asks first, and says what goes'() {
    const page = await open('#journal/2026-12-04', { days: MIXED });
    await page.getByRole('button', { name: 'Delete this journal' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete this journal?' });
    await dialog.getByText('Friday, December 4, 2026, with its 3 trades, will be deleted.').waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    assert.ok(await stored(page, '2026-12-04'));
    await page.getByRole('button', { name: 'Delete this journal' }).click();
    await dialog.getByRole('button', { name: 'Delete journal' }).click();
    await wall(page);
    await hashIs(page, '#journal');
    await page.getByText('4 entries').waitFor();
    assert.equal(await stored(page, '2026-12-04'), null);
    assert.deepEqual(page.errors, []);
  },

  async 'the address of a day without a journal offers to begin one'() {
    const page = await open('#journal/2026-11-03', { days: MIXED });
    await dayShown(page, 'Tuesday, November 3, 2026');
    assert.equal(await stored(page, '2026-11-03'), null);
    await page.getByRole('button', { name: 'Create journal' }).click();
    await sheet(page).waitFor();
    assert.ok(await stored(page, '2026-11-03'));
    await page.evaluate(() => { location.hash = '#journal/2026-02-30'; });
    await wall(page);
    await page.getByText('6 entries').waitFor();
    assert.deepEqual(page.errors, []);
  },

  async 'Back returns to the wall as it was left'() {
    const page = await open('#journal', { days: many(60) });
    const target = page.locator('.journal-card[data-id]').nth(37);
    await target.scrollIntoViewIfNeeded();
    const scrolled = () => page.$eval('.shell-sheet', (node) => node.scrollTop);
    const before = await scrolled();
    const name = await target.getAttribute('aria-label');
    assert.ok(before > 500);
    await target.click();
    await page.waitForSelector('.journal-day');
    assert.equal(await scrolled(), 0);
    await page.goBack();
    await wall(page);
    await until(page, (y) => Math.abs(document.querySelector('.shell-sheet').scrollTop - y) <= 1, before);
    assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), name);
    await page.goForward();
    await page.waitForSelector('.journal-day');
    assert.deepEqual(page.errors, []);
  },

  async 'trades make the day, and the figure entered by hand is kept'() {
    const page = await open('#journal/2026-12-04', { days: MIXED });
    await page.getByText('Added up from 2 trades; 1 trade without P&L.').waitFor();
    await page.getByText('You entered +$999.00 by hand. It is kept, but the trades count.').waitFor();
    assert.equal(await money(page).isVisible(), false);
    await writable(page);
    await sheet(page).focus();
    await page.keyboard.type('Half a sen');
    await inStore(page, async ({ journals, trades }) => {
      const { id } = await journals.byDate('2026-12-04');
      const [first] = await trades.list(id);
      await trades.update(first.id, { pnlCents: -40000 });
    });
    await page.keyboard.type('tence');
    await until(page, () => document.querySelector('.journal-result').textContent.startsWith('Loss−$350.00'));
    assert.equal(await drawn(page), 'Half a sentence');
    await inStore(page, async ({ journals, trades }) => {
      const { id } = await journals.byDate('2026-12-04');
      for (const trade of await trades.list(id)) await trades.remove(trade.id);
    });
    await until(page, () => document.querySelector('.journal-result').textContent.startsWith('Win+$999.00'));
    assert.equal(await money(page).inputValue(), '999');
    assert.deepEqual(page.errors, []);
  },

  async 'another tab is followed'() {
    const page = await open('#journal/2026-12-09', { days: MIXED });
    const other = await page.context().newPage();
    await other.goto(`${address}#journal`);
    await wall(other);
    await page.waitForSelector('.journal-day');
    await inStore(other, async ({ journals }) => {
      const { id } = await journals.byDate('2026-12-09');
      await journals.update(id, { page: [{ text: 'From the other tab' }], pnlCents: -100 });
    });
    await until(page, () => document.querySelector('.page-sheet').textContent === 'From the other tab');
    await until(other, () => /Loss, −\$1\.00/.test(document.querySelectorAll('.journal-card[data-id]')[1].ariaLabel));
    await inStore(other, async ({ journals }) => journals.remove((await journals.byDate('2026-12-09')).id));
    await page.getByText('This day has no journal yet.').waitFor();
    assert.deepEqual(page.errors, []);
  },

  async 'leaving at once loses nothing'() {
    const page = await open('#journal', { days: MIXED });
    const leaving = [
      () => page.goBack(),
      () => page.evaluate(() => { location.hash = '#expenses'; }),
    ];
    for (const [i, leave] of leaving.entries()) {
      if (i) {
        await page.goto(`${address}#journal`);
        await wall(page);
      }
      await card(page, /December 10/).click();
      await write(page, '');
      await sheet(page).focus();
      await page.keyboard.type(`Left ${i}`);
      await leave();
      await page.waitForTimeout(300);
      assert.equal(words(await stored(page, '2026-12-10')), `Left ${i}`);
    }
    // Reloading leaves no time, so the browser asks, and what was written is stored meanwhile.
    await page.goto(`${address}#journal/2026-12-10`);
    await writable(page);
    await sheet(page).click();
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.keyboard.type('!');
    await page.evaluate(() => { setTimeout(() => location.reload()); });
    await pill(page, 'saved');
    assert.match(words(await stored(page, '2026-12-10')), /!/);
  },

  async 'images are pasted where the cursor stands, and stay in their order'() {
    const page = await open('#journal/2026-12-10', { days: [{ date: '2026-12-10' }] });
    await writable(page);
    await sheet(page).focus();
    await page.keyboard.type('Before the open');
    await page.keyboard.press('Enter');
    await page.keyboard.type('After it');
    // In the middle of a line, which parts around it.
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowLeft');
    await paste(page, { image: [900, 400] });
    await page.keyboard.type('X');
    await paste(page, { image: [400, 900] });
    const order = 'Before the open\nAfter|[image]|X|[image]| it';
    await becomes(async () => words(await stored(page, '2026-12-10')), order);
    assert.equal(await imagesOf(page, '2026-12-10'), 2);
    await page.reload();
    await writable(page);
    const show = 'Before the open|After|[image]|X|[image]| it';
    await becomes(() => drawn(page), show);
    await until(page, () => [...document.querySelectorAll('.page-figure img')].every((img) => img.naturalWidth > 0));
    // Larger on a click, and nothing written by it.
    await page.getByRole('button', { name: 'See the image larger' }).first().click();
    await page.waitForSelector('dialog[open] .page-large');
    await page.keyboard.press('Escape');
    assert.equal(await drawn(page), show);
    assert.deepEqual(page.errors, []);
  },

  async 'an image is removed and put back, also with Backspace'() {
    const page = await open('#journal/2026-12-10', { days: [{ date: '2026-12-10' }] });
    await write(page, 'One');
    await sheet(page).press('End');
    await paste(page, { image: [300, 200] });
    const both = async () => words(await stored(page, '2026-12-10'));
    await page.keyboard.type('Two');
    await becomes(both, 'One|[image]|Two');
    await page.locator('.page-figure').hover();
    await page.getByRole('button', { name: 'Remove image' }).click();
    await becomes(both, 'One\nTwo');
    await page.getByRole('button', { name: 'Put it back' }).click();
    await becomes(both, 'One|[image]|Two');
    await sheet(page).evaluate((node) => {
      node.focus();
      getSelection().collapse(node.lastElementChild, 0);
    });
    await page.keyboard.press('Backspace');
    await becomes(both, 'One\nTwo');
    await page.getByRole('button', { name: 'Put it back' }).click();
    await becomes(both, 'One|[image]|Two');
    assert.equal(await imagesOf(page, '2026-12-10'), 1);
    assert.deepEqual(page.errors, []);
  },

  async 'what is pasted is plain words, and a table is not taken for a picture'() {
    const page = await open('#journal/2026-12-10', { days: [{ date: '2026-12-10' }] });
    await writable(page);
    await sheet(page).focus();
    await paste(page, { text: 'a\tb\r\nc', html: '<table><td onclick="x()"><b>a</b></table>', image: [50, 50] });
    await becomes(async () => words(await stored(page, '2026-12-10')).replace(/\s/g, ' '), 'a b c');
    assert.equal(await page.locator('.page-sheet :is(b, table, figure)').count(), 0);
    assert.equal(await imagesOf(page, '2026-12-10'), 0);
    assert.deepEqual(page.errors, []);
  },

  async 'a day written in the old form is one page, and its fields stay as they were'() {
    const old = {
      date: '2026-12-10', notes: 'Waited.', premarket: { bias: 'bullish', levels: '21,400' }, actual: { playedOut: 'partly', happened: 'It ran' },
    };
    const page = await open('#journal', { days: [old] });
    await inStore(page, async ({ journals, images }) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 60, height: 40 });
      canvas.getContext('2d').fillRect(0, 0, 9, 9);
      const file = new File([await new Promise((resolve) => { canvas.toBlob(resolve); })], 'old.png', { type: 'image/png' });
      await images.add({ journalId: (await journals.byDate('2026-12-10')).id, kind: 'premarket', file });
    });
    const before = await stored(page, '2026-12-10');
    await card(page, /December 10/).click();
    await writable(page);
    const text = ['Waited.', '', 'Bias: Bullish', '', 'Important levels', '21,400', '', 'Did the scenario play out: Partly', '',
      'What happened', 'It ran'];
    assert.equal(await drawn(page), [...text, '[image]', ''].join('|'));
    assert.deepEqual(await stored(page, '2026-12-10'), before, 'looking changes nothing');
    await sheet(page).evaluate((node) => { node.focus(); getSelection().collapse(node.lastElementChild, 0); });
    await page.keyboard.type('More');
    await becomes(async () => words(await stored(page, '2026-12-10')), `${text.join('\n')}|[image]|More`);
    const after = await stored(page, '2026-12-10');
    assert.deepEqual([after.notes, after.premarket, after.actual], [before.notes, before.premarket, before.actual]);
    await page.goBack();
    await wall(page);
    await page.waitForTimeout(200);
    assert.equal(await imagesOf(page, '2026-12-10'), 1);
    assert.deepEqual(page.errors, []);
  },

  async 'leaving while an image is still being added keeps it'() {
    const page = await open('#journal', { days: [{ date: '2026-12-10' }] });
    await card(page, /December 10/).click();
    await write(page, 'Chart');
    await sheet(page).press('End');
    await paste(page, { image: [3000, 2000] });
    await page.evaluate(() => { location.hash = '#expenses'; });
    await becomes(async () => words(await stored(page, '2026-12-10')), 'Chart|[image]|');
    assert.equal(await imagesOf(page, '2026-12-10'), 1);
    assert.deepEqual(page.errors, []);
  },

  async 'a page with images goes out in a backup and comes back'() {
    const page = await open('#journal/2026-12-10', { days: [{ date: '2026-12-10' }] });
    await write(page, 'Chart');
    await sheet(page).press('End');
    await paste(page, { image: [300, 200] });
    await page.keyboard.type('Done');
    await becomes(async () => words(await stored(page, '2026-12-10')), 'Chart|[image]|Done');
    await page.getByRole('button', { name: 'All journals' }).click();
    await wall(page);
    const [download] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button', { name: 'Back up' }).click()]);
    const buffer = fs.readFileSync(await download.path());
    const fresh = await open();
    const [chooser] = await Promise.all([
      fresh.waitForEvent('filechooser'), fresh.getByRole('button', { name: 'Restore' }).click()]);
    await chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer });
    await card(fresh, /December 10/).click();
    await writable(fresh);
    await becomes(() => drawn(fresh), 'Chart|[image]|Done');
    await until(fresh, () => document.querySelector('.page-figure img')?.naturalWidth === 300);
    assert.deepEqual(fresh.errors, []);
  },

  async 'a backup goes out and comes back'() {
    const page = await open('#journal', { days: MIXED });
    const [download] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button', { name: 'Back up' }).click()]);
    assert.match(download.suggestedFilename(), /^aevum-backup-\d{4}-\d\d-\d\d\.json$/);
    const file = await download.path();
    await inStore(page, async ({ journals }) => journals.remove((await journals.byDate('2026-12-10')).id));
    await page.getByText('4 entries').waitFor();
    const choose = async (given) => {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Restore' }).click()]);
      await chooser.setFiles(given);
    };
    await choose({ name: 'backup.json', mimeType: 'application/json', buffer: fs.readFileSync(file) });
    await page.getByText('1 record added, 0 updated, 7 left as before.').waitFor();
    await page.getByText('5 entries').waitFor();
    await choose({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('nonsense') });
    await page.getByText('That file is not an Aevum backup').waitFor();
  },

  async 'nothing sticks out at any size'() {
    const days = [...MIXED, { date: '2026-09-30', pnlCents: -123456789, notes: 'w'.repeat(300) }];
    const page = await open('#journal', { days });
    for (const hash of ['#journal', '#journal/2026-12-04', '#journal/2026-09-30', '#journal/2020-01-01']) {
      await page.evaluate((next) => { location.hash = next; }, hash);
      await page.waitForSelector(hash === '#journal' ? '.journal-library:not([hidden])' : '.journal-day');
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        assert.deepEqual(await overflow(page), { by: 0, wide: [] }, `${hash} at ${width}`);
      }
    }
    assert.deepEqual(page.errors, []);
  },

  async 'by keyboard, with headings in order and a label on every control'() {
    const page = await open('#journal', { days: MIXED });
    await card(page, /December 9/).focus();
    await page.keyboard.press('Enter');
    await dayShown(page, 'Wednesday, December 9, 2026');
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'H1');
    const levels = await page.$$eval('.shell-main :is(h1, h2, h3, h4)', (all) => all.map((node) => Number(node.tagName[1])));
    assert.equal(levels[0], 1);
    levels.reduce((last, next) => { assert.ok(next <= last + 1, levels.join()); return next; });
    const bare = await page.$$eval('.journal-day :is(input, select, textarea)', (all) => all
      .filter((node) => node.type !== 'file' && !node.labels?.length && !node.ariaLabel && !node.getAttribute('aria-labelledby'))
      .map((node) => node.outerHTML));
    assert.deepEqual(bare, []);
  },
};

(async () => {
  // Words after the file name pick out the tests that contain all of them.
  const words = process.argv.slice(2).join(' ').toLowerCase().split(/\s+/);
  const chosen = Object.entries(tests).filter(([name]) => words.every((word) => name.toLowerCase().includes(word)));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  address = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
  let failed = 0;
  for (const [name, run] of chosen) {
    const start = Date.now();
    try {
      await run();
      console.log(`ok    ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
    } catch (error) {
      failed++;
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
