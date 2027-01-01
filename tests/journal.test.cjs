// The Journal in a real browser, on the whole site: node tests/journal.test.cjs [words of a name]

const assert = require('node:assert/strict');
const { at, newContext, script, expect, becomes, run } = require('./helpers/web.cjs');
const { open: openWith, arrived, inStore, card, dayShown, wall, money, sheet, writable, write, paste, overflow, SIZES } = require('./helpers/days.cjs');

const open = (hash = '#journal', options) => openWith(hash, options);

const stored = (page, date) => page.evaluate(async (day) => (
  (await import('/js/data/store.js')).journals.byDate(day)), date);
const until = (page, work, given) => page.waitForFunction(work, given);
const pill = (page, state) => page.waitForSelector(`.journal-save[data-state="${state}"]`, { state: 'attached' });
const hashIs = (page, hash) => until(page, (wanted) => location.hash === wanted, hash);
const control = (page, label) => (label === 'Realized P&L' ? money(page) : page.getByLabel(label, { exact: true }));
const fill = (page, label, text) => control(page, label).fill(text);
const more = (page) => page.getByText('More, if you want it').click();
const words = (day) => (day.page ?? []).map(({ text }) => text ?? '[image]').join('|');
const drawn = (page) => page.$$eval('.page-sheet > *', (all) => all.map((node) => (
  node.nodeName === 'FIGURE' ? '[image]' : node.textContent)).join('|'));
const imagesOf = (page, date) => inStore(page, async ({ journals, images }, day) => (
  (await images.list({ journalId: (await journals.byDate(day)).id })).length), date);

// ---------- With the browser's own clipboard and keys ----------

const CLIPBOARD = { permissions: ['clipboard-read', 'clipboard-write'] };
const keys = async (page, ...all) => { for (const key of all) await page.keyboard.press(key); };
const chartOnClipboard = (page, colour = 'red', more = {}) => page.evaluate(async ([fill, others]) => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 120 });
  const pen = canvas.getContext('2d');
  pen.fillStyle = fill;
  pen.fillRect(0, 0, 300, 120);
  const png = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/png'); });
  const items = Object.fromEntries(Object.entries(others).map(([type, text]) => [type, new Blob([text], { type })]));
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png, ...items })]);
}, [colour, more]);
const textOnClipboard = (page, text) => page.evaluate((words_) => navigator.clipboard.writeText(words_), text);
const idsOn = async (page, date) => (await stored(page, date)).page.flatMap(({ image }) => image ?? []);
const idle = (page) => page.waitForFunction(() => !document.querySelector('.page-figure.is-adding'));
const stands = (page, date, wanted) => becomes(async () => words(await stored(page, date)), wanted);
const notice = (page, text) => page.locator('.ui-notice', { hasText: text }).waitFor();
const goTo = async (page, hash) => {
  await page.evaluate((next) => {
    window.before = document.querySelector('.journal-day');
    location.hash = next;
  }, hash);
  await until(page, () => !window.before?.isConnected && document.querySelector('.journal-day'));
  await writable(page);
};
// Two tabs on one day, with the text given on its page.
async function twoTabs(text, fields = {}) {
  const a = await open('#journal/2026-12-10', { days: [{ date: '2026-12-10', page: [{ text }], ...fields }] });
  const b = await a.context().newPage();
  await b.goto(at('#journal/2026-12-10'));
  await arrived(b);
  await Promise.all([writable(a), writable(b)]);
  return [a, b];
}
/** The cursor at the end of the line that says this. */
const inLine = async (page, text) => {
  await sheet(page).focus();
  await page.evaluate((words_) => {
    const line = [...document.querySelectorAll('.page-sheet > p')].find((each) => each.textContent === words_);
    getSelection().collapse(line.firstChild, words_.length);
  }, text);
};
const holds = (page, text) => becomes(async () => words(await stored(page, '2026-12-10')).replaceAll('\n', '|'), text);
/** What both tabs show and what is stored. */
const same = async (text, ...pages) => {
  for (const page of pages) await becomes(() => drawn(page), text);
  await holds(pages[0], text);
  for (const page of pages) assert.equal(await drawn(page), text);
};
const ENTERED = 'Bias long|Entry at the open because of the sweep and then up again all day|End';
const allDecoded = (page, n) => until(page, (wanted) => {
  const all = [...document.querySelectorAll('.page-sheet figure img')];
  return all.length === wanted && all.every((img) => img.naturalWidth === 300);
}, n);

/** A day with a line, a red chart and another line, written with the keyboard. */
async function charted(options = {}) {
  const page = await open('#journal/2026-12-10', { days: [{ date: '2026-12-10' }, { date: '2026-12-11' }], ...CLIPBOARD, ...options });
  await writable(page);
  await sheet(page).focus();
  await page.keyboard.type('First line');
  await chartOnClipboard(page);
  await keys(page, 'Control+v');
  await page.locator('.page-sheet figure img').waitFor();
  await page.keyboard.type('after chart');
  await stands(page, '2026-12-10', 'First line|[image]|after chart');
  return page;
}
const PHONE = { size: [390, 844], hasTouch: true, isMobile: true };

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
      ['Win', '+$999.00', '3 trades', '1 trade without P&L', green],
    ]);
    await card(page, 'Thursday, December 10, 2026, Unrecorded, P&L not recorded, 0 trades').waitFor();
    assert.equal(await page.textContent('.journal-totals'), '5 entries+$1,149.00 realized');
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
    // It is not lost by leaving, whichever way that is, so nothing is asked.
    const ways = [
      () => page.getByRole('button', { name: 'All journals' }).click(),
      () => page.goBack(),
      () => page.getByRole('link', { name: 'Journal', exact: true }).click(),
      () => page.evaluate(() => { location.hash = '#journal'; }),
    ];
    for (const leave of ways) {
      await leave();
      await wall(page);
      await notice(page, 'It is kept where you typed it');
      assert.equal(await page.getByRole('dialog').count(), 0);
      await card(page, /December 9/).click();
      await dayShown(page, 'Wednesday, December 9, 2026');
      assert.equal(await money(page).inputValue(), 'a lot');
      assert.equal(await money(page).getAttribute('aria-invalid'), 'true');
      assert.equal((await stored(page, '2026-12-09')).pnlCents, 35000);
    }
    await fill(page, 'Realized P&L', '5');
    await becomes(async () => (await stored(page, '2026-12-09')).pnlCents, 500);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('aevum-drafts')), null);
    assert.deepEqual(page.errors, []);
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
    await page.getByRole('button', { name: 'Delete this journal' }).evaluate((node) => { node.click(); node.click(); });
    await dialog.waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 1);
    await dialog.getByRole('button', { name: 'Delete journal' }).click();
    await wall(page);
    await hashIs(page, '#journal');
    await page.getByText('4 entries').waitFor();
    assert.equal(await stored(page, '2026-12-04'), null);
    assert.deepEqual(page.errors, []);
  },

  async 'a chart let go anywhere on the day is added to the page'() {
    const page = await open('#journal/2026-12-04', { days: MIXED });
    for (const where of ['.journal-day-title', '.journal-more', '.shell-header']) {
      const before = await page.locator('.page-sheet figure').count();
      const stopped = await page.locator(where).first().evaluate(async (node) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 60, height: 40 });
        canvas.getContext('2d').fillRect(0, 0, 60, 40);
        const data = new DataTransfer();
        data.items.add(new File([await new Promise((done) => { canvas.toBlob(done); })], 'chart.png', { type: 'image/png' }));
        return ['dragover', 'drop'].map((type) => !node.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true })));
      });
      assert.deepEqual(stopped, [true, true], where);
      await becomes(() => page.locator('.page-sheet figure').count(), before + 1);
    }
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
    await page.evaluate(() => { location.hash = '#journal/0002-01-01'; }); // a year nobody means: see isPlausible()
    await hashIs(page, '#journal');
    await wall(page);
    assert.equal(await page.locator('.journal-offer').count(), 0);
    await inStore(page, ({ journals }) => journals.create({ date: '0202-01-01' })); // but what is there can be opened
    await page.evaluate(() => { location.hash = '#journal/0202-01-01'; });
    await sheet(page).waitFor();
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
    // It counts until the last trade has a P&L, and can be changed meanwhile.
    await page.getByText('This counts until every trade has a P&L. Then the trades’ sum does. Now: 1 trade without P&L.').waitFor();
    await until(page, () => document.querySelector('.journal-result').textContent.startsWith('Win+$999.00'));
    assert.equal(await money(page).inputValue(), '999');
    await money(page).fill(''); // emptied to be typed anew: the field stays
    await page.getByText('Added up from 2 trades; 1 trade without P&L.').waitFor();
    assert.equal(await money(page).isVisible(), true);
    await money(page).fill('999');
    await until(page, () => document.querySelector('.journal-result').textContent.startsWith('Win+$999.00'));
    await inStore(page, async ({ journals, trades }) => {
      const { id } = await journals.byDate('2026-12-04');
      await trades.update((await trades.list(id))[2].id, { pnlCents: 0 });
    });
    await page.getByText('Added up from 3 trades.').waitFor();
    await page.getByText('You entered +$999.00 by hand. It is kept, but the trades count.').waitFor();
    await money(page).blur();
    await money(page).waitFor({ state: 'hidden' });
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
    await other.goto(at('#journal'));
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
        await page.goto(at('#journal'));
        await wall(page);
      }
      await card(page, /December 10/).click();
      await write(page, '');
      await sheet(page).focus();
      await page.keyboard.type(`Left ${i}`);
      await leave();
      await stands(page, '2026-12-10', `Left ${i}`);
    }
    // Reloading leaves no time, so the browser asks, and what was written is stored meanwhile.
    await page.goto(at('#journal/2026-12-10'));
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

  async 'cutting and pasting across an image keeps it, on a desktop and a phone'() {
    for (const options of [{}, PHONE]) {
      const page = await charted(options);
      const [id] = await idsOn(page, '2026-12-10');
      await keys(page, 'Control+a', 'Control+x');
      await stands(page, '2026-12-10', '');
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'First line\nafter chart', 'no stray words');
      await keys(page, 'Control+v');
      await stands(page, '2026-12-10', 'First line|[image]|after chart');
      assert.deepEqual(await idsOn(page, '2026-12-10'), [id], 'the same image, not a second one');
      // From the middle of one line to the middle of another.
      await keys(page, 'Control+Home', 'ArrowRight', 'ArrowRight', 'Shift+ArrowDown', 'Shift+ArrowDown', 'Control+x');
      await until(page, () => !document.querySelector('.page-sheet figure'));
      await keys(page, 'Control+v');
      await stands(page, '2026-12-10', 'First line|[image]|after chart');
      await pill(page, 'saved');
      await page.reload();
      await writable(page);
      await stands(page, '2026-12-10', 'First line|[image]|after chart');
      await allDecoded(page, 1);
      assert.deepEqual(await overflow(page), { by: 0, wide: [] });
      assert.deepEqual(page.errors, []);
    }
  },

  async 'an image copied to another day or a backtest is a record of its own there'() {
    const page = await charted();
    const id = await inStore(page, async ({ backtestBook }) => (await backtestBook.journals.create({})).id);
    await keys(page, 'Control+a', 'Control+c');
    await goTo(page, '#journal/2026-12-11');
    await sheet(page).focus();
    await keys(page, 'Control+v');
    await stands(page, '2026-12-11', 'First line|[image]|after chart');
    await goTo(page, `#backtest/${id}`);
    await page.locator('.page-sheet').focus();
    await keys(page, 'Control+v');
    await allDecoded(page, 1);
    // Out of the backtest again, and back on the first day a second time.
    await keys(page, 'Control+a', 'Control+c');
    await goTo(page, '#journal/2026-12-10');
    await allDecoded(page, 1);
    await sheet(page).focus();
    await keys(page, 'Control+End', 'Enter', 'Control+v');
    await stands(page, '2026-12-10', 'First line|[image]|after chart\nFirst line|[image]|after chart');
    const [first, second] = await idsOn(page, '2026-12-10');
    const [other] = await idsOn(page, '2026-12-11');
    assert.equal(new Set([first, second, other]).size, 3);
    // Neither depends on the day it came from.
    await inStore(page, async ({ journals }) => journals.remove((await journals.byDate('2026-12-10')).id));
    await goTo(page, '#journal/2026-12-11');
    await allDecoded(page, 1);
    await goTo(page, `#backtest/${id}`);
    await allDecoded(page, 1);
    assert.deepEqual(page.errors, []);
  },

  async 'one image pasted twice is two, and an image from outside is not believed'() {
    const page = await charted();
    await keys(page, 'Control+a', 'Control+c', 'Control+End', 'Control+v', 'Control+v');
    await allDecoded(page, 3);
    await becomes(async () => String((await idsOn(page, '2026-12-10')).length), '3');
    assert.equal(new Set(await idsOn(page, '2026-12-10')).size, 3);
    await page.locator('.page-figure').first().hover();
    await page.getByRole('button', { name: 'Remove image' }).first().click();
    await becomes(async () => String((await idsOn(page, '2026-12-10')).length), '2');
    await pill(page, 'saved');
    await page.reload();
    await writable(page);
    await allDecoded(page, 2);
    await sheet(page).focus();
    await keys(page, 'Control+End', 'Enter');
    await paste(page, { text: 'Hello', html: '<p>Hello</p><figure data-image="made-up"><button>Remove</button></figure><p>there</p>' });
    await notice(page, 'it is not in this browser');
    await until(page, () => /Hello\n*.*there$/s.test(document.querySelector('.page-sheet').innerText.trim()));
    assert.ok(!(await idsOn(page, '2026-12-10')).includes('made-up'));
    assert.ok(!/Remove/.test(words(await stored(page, '2026-12-10'))));
    assert.equal((await idsOn(page, '2026-12-10')).length, 2);
    assert.deepEqual(page.errors, []);
  },

  async 'an image taken off the page is kept for a month, and can be put back'() {
    const page = await charted();
    const later = (days) => page.evaluate((n) => {
      window.realNow ??= Date.now;
      Date.now = () => window.realNow() + n * 86400000;
    }, days);
    const leave = async () => {
      await page.getByRole('button', { name: 'All journals' }).click();
      await wall(page);
      await page.waitForTimeout(250);
    };
    const back = () => goTo(page, '#journal/2026-12-10');
    await later(2);
    await keys(page, 'Control+a', 'Delete');
    await stands(page, '2026-12-10', '');
    await leave();
    assert.equal(await imagesOf(page, '2026-12-10'), 1);
    await back();
    // It counts for nothing meanwhile.
    await page.getByRole('button', { name: 'Delete this journal' }).click();
    await page.getByRole('dialog').getByText('Thursday, December 10, 2026 will be deleted.').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Removed images (1)' }).click();
    await page.getByRole('dialog', { name: 'Removed images' }).getByRole('button', { name: 'Put it back' }).click();
    await allDecoded(page, 1);
    await becomes(async () => String((await idsOn(page, '2026-12-10')).length), '1');
    assert.equal(await page.getByText('Removed images').count() && await page.getByText('Removed images').isVisible(), false);
    // Taken off again: the month begins anew, whatever was noted before.
    await sheet(page).focus();
    await keys(page, 'Control+a', 'Delete');
    await stands(page, '2026-12-10', '');
    await later(31);
    await leave();
    assert.equal(await imagesOf(page, '2026-12-10'), 1, 'noted 29 days ago, put back since');
    await later(60);
    await back();
    await leave();
    assert.equal(await imagesOf(page, '2026-12-10'), 1);
    await later(62);
    await back();
    await leave();
    await becomes(() => imagesOf(page, '2026-12-10'), 0);
    assert.deepEqual(page.errors, []);
  },

  async 'an unused image is not cleared away if another tab has it on the page'() {
    const page = await charted();
    const left = await inStore(page, async ({ journals, images }) => {
      const { id, page: blocks } = await journals.byDate('2026-12-10');
      const image = blocks.find((block) => block.image).image;
      const soon = Date.now() + 1000;
      await images.removeUnused(id, [image], soon);
      const shown = (await images.list({ journalId: id })).length;
      const [record] = await images.list({ journalId: id });
      await journals.update(id, { page: [{ text: 'without' }] });
      await images.removeUnused(id, [image], record.updatedAt - 1); // touched since
      const touched = (await images.list({ journalId: id })).length;
      await images.removeUnused(id, [image], soon);
      const cleared = (await images.list({ journalId: id })).length;
      await images.keep(record); // an undo in a tab that still had it
      return [shown, touched, cleared, (await images.get(image)).blob.size === record.blob.size];
    });
    assert.deepEqual(left, [1, 1, 0, true]);
  },

  async 'words that an image was pasted over come back'() {
    const page = await charted();
    await keys(page, 'Control+Home', 'Shift+End');
    await chartOnClipboard(page, 'blue');
    await keys(page, 'Control+v');
    await stands(page, '2026-12-10', '|[image]||[image]|after chart');
    await keys(page, 'Control+z');
    await stands(page, '2026-12-10', 'First line|[image]|after chart');
    // Something that is no image takes nothing with it.
    await keys(page, 'Control+a');
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.items.add(new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' }));
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await notice(page, 'Only PNG, JPEG, WebP and GIF');
    await stands(page, '2026-12-10', 'First line|[image]|after chart');
    // The button adds beside what is selected.
    await keys(page, 'Control+Home', 'Shift+End');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await page.locator('.page-foot input').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
    await stands(page, '2026-12-10', 'First line|[image]||[image]|after chart');
    assert.deepEqual(page.errors, []);
  },

  async 'undo and redo go word by word, over images too, with the cursor in its place'() {
    const page = await charted();
    const shows = (wanted) => becomes(() => drawn(page), wanted);
    await keys(page, 'Control+z');
    await shows('First line|[image]|after ');
    await keys(page, 'Control+z', 'Control+z');
    await shows('First line');
    await keys(page, 'Control+z');
    await shows('First ');
    await keys(page, 'Control+z', 'Control+z', 'Control+z'); // one more than there are
    await shows('');
    await stands(page, '2026-12-10', '');
    await keys(page, 'Control+Shift+z', 'Control+y', 'Control+y', 'Control+y', 'Control+Shift+z', 'Control+y');
    await shows('First line|[image]|after chart');
    await stands(page, '2026-12-10', 'First line|[image]|after chart');
    await allDecoded(page, 1);
    // The cursor is where it was, so writing goes on there.
    await keys(page, 'Control+Home', 'End');
    await page.keyboard.type(' of all');
    await keys(page, 'Control+z');
    await page.keyboard.type('!');
    await shows('First line of !|[image]|after chart'.replace('of ', 'of '));
    // Removed with its button, and put back with the keyboard.
    await page.locator('.page-figure').hover();
    await page.getByRole('button', { name: 'Remove image' }).click();
    await stands(page, '2026-12-10', 'First line of !\nafter chart');
    await keys(page, 'Control+z');
    await stands(page, '2026-12-10', 'First line of !|[image]|after chart');
    // Written over everything, and undone by the browser's own menu.
    await sheet(page).focus();
    await keys(page, 'Control+a');
    await page.keyboard.type('x');
    await stands(page, '2026-12-10', 'x');
    await page.evaluate(() => document.querySelector('.page-sheet').dispatchEvent(
      new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true })));
    await stands(page, '2026-12-10', 'First line of !|[image]|after chart');
    await page.evaluate(() => document.querySelector('.page-sheet').dispatchEvent(
      new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true })));
    await stands(page, '2026-12-10', 'x');
    assert.deepEqual(page.errors, []);
  },

  async 'an undo never takes back what another tab wrote'() {
    const page = await charted();
    const elsewhere = (add) => inStore(page, async ({ journals }, line) => {
      const day = await journals.byDate('2026-12-10');
      await journals.update(day.id, { page: [...day.page, { image: 'far-away' }, { text: line }] }, { seen: { page: day.page } });
    }, add);
    await page.keyboard.type(' mine');
    await stands(page, '2026-12-10', 'First line|[image]|after chart mine');
    await elsewhere('Theirs'); // in the middle of writing: added at the end
    await until(page, () => /Theirs$/.test(document.querySelector('.page-sheet').textContent));
    await keys(page, 'Control+z');
    await becomes(async () => (await drawn(page)).replace('chart ', 'chart'), 'First line|[image]|after chart|[image]|Theirs');
    await becomes(async () => words(await stored(page, '2026-12-10')).replace('chart ', 'chart'), 'First line|[image]|after chart|[image]|Theirs');
    // While nothing is being written, the page is drawn anew, and there is nothing older to go back to.
    await pill(page, 'saved');
    await page.waitForTimeout(4200);
    await inStore(page, async ({ journals }) => journals.update((await journals.byDate('2026-12-10')).id, { page: [{ text: 'All theirs' }] }));
    await becomes(() => drawn(page), 'All theirs');
    await keys(page, 'Control+z');
    await page.waitForTimeout(200);
    assert.equal(await drawn(page), 'All theirs');
    assert.deepEqual(page.errors, []);
  },

  // ---------- Two tabs on one day ----------

  async 'a correction and a deletion in another tab come in while someone is typing'() {
    const [a, b] = await twoTabs('Bias lnog\nEntry\nOld idea\nEnd');
    await inLine(a, 'Entry');
    const typing = a.keyboard.type(' at the open because of the sweep and then up again all day', { delay: 70 });
    typing.catch(() => {}); // awaited below, unless something fails before
    await a.waitForTimeout(600);
    await inLine(b, 'Bias lnog');
    await keys(b, 'Shift+Home');
    await b.keyboard.type('Bias long');
    await inLine(b, 'Old idea');
    await keys(b, 'Shift+Home', 'Backspace', 'Backspace');
    await becomes(async () => /^Bias long\|Entry at.*\|End$/.test(await drawn(a)), true);
    assert.notEqual(await drawn(a), ENTERED, 'it only came after the typing');
    await typing;
    await same(ENTERED, a, b);
    await a.keyboard.type('!'); // still where the writing was
    await same(ENTERED.replace('day', 'day!'), a, b);
    assert.deepEqual([a.errors, b.errors], [[], []]);
  },

  async 'a line that two tabs are writing on stays once from each'() {
    const [a, b] = await twoTabs('Plan\nEntry\nEnd');
    await Promise.all([inLine(a, 'Entry'), inLine(b, 'Entry')]);
    await Promise.all([a.keyboard.type(' long after the sweep of the lows', { delay: 75 }),
      b.keyboard.type(' short under the open of the week', { delay: 90 })]);
    const both = ['Entry long after the sweep of the lows', 'Entry short under the open of the week'];
    await becomes(async () => [...(await drawn(a)).split('|')].sort().join('|'), ['End', 'Plan', ...both].sort().join('|'));
    await same(await drawn(a), a, b);
    await a.keyboard.type(' A');
    await b.keyboard.type(' B');
    await becomes(async () => (await drawn(a)).split('|').sort().join('|'),
      ['End', 'Plan', `${both[0]} A`, `${both[1]} B`].sort().join('|'));
    await same(await drawn(a), a, b);
    assert.deepEqual([a.errors, b.errors], [[], []]);
  },

  async 'the line someone is on is not changed under them, only once they have stopped'() {
    const [a, b] = await twoTabs('Plan\nEntry');
    await inLine(a, 'Entry');
    await a.keyboard.type(' lnog');
    await same('Plan|Entry lnog', a, b);
    await inLine(b, 'Entry lnog');
    await keys(b, 'Shift+Home');
    await b.keyboard.type('Entry long');
    await holds(a, 'Plan|Entry long');
    await a.waitForTimeout(700);
    assert.equal(await drawn(a), 'Plan|Entry lnog');
    await same('Plan|Entry long', a, b);
    await a.keyboard.type(' too'); // at the end of it, as before
    await same('Plan|Entry long too', a, b);
  },

  async 'an image that another tab puts in comes while someone is typing'() {
    const [a, b] = await twoTabs('Plan\nEntry');
    await inLine(a, 'Entry');
    const typing = a.keyboard.type(' at the open because of the sweep and then up', { delay: 80 });
    typing.catch(() => {}); // awaited below, unless something fails before
    await inLine(b, 'Plan');
    await paste(b, { image: [300, 120] });
    await until(a, () => document.querySelector('.page-sheet figure img')?.naturalWidth === 300);
    await typing;
    await same('Plan|[image]||Entry at the open because of the sweep and then up', a, b);
    // And one put in on each side.
    await paste(a, { image: [300, 120] });
    await inLine(b, 'Plan');
    await b.keyboard.type(' B');
    const drawnNow = 'Plan B|[image]||Entry at the open because of the sweep and then up|[image]';
    await becomes(async () => (await drawn(a)).replace(/\|$/, ''), drawnNow);
    await becomes(async () => (await drawn(b)).replace(/\|$/, ''), drawnNow);
    await Promise.all([allDecoded(a, 2), allDecoded(b, 2)]);
    assert.equal(new Set(await idsOn(a, '2026-12-10')).size, 2);
    assert.deepEqual([a.errors, b.errors], [[], []]);
  },

  async 'an undo takes back only what was written in this tab'() {
    const [a, b] = await twoTabs('Plan\nEntry\nEnd');
    await inLine(a, 'Entry');
    await a.keyboard.type(' one two');
    await same('Plan|Entry one two|End', a, b);
    await inLine(b, 'Plan');
    await b.keyboard.type(' B');
    await inLine(b, 'End');
    await keys(b, 'Shift+Home', 'Backspace', 'Backspace');
    await same('Plan B|Entry one two', a, b);
    await inLine(b, 'Plan B'); // off the line that is about to change
    await keys(a, 'Control+z');
    await same('Plan B|Entry one ', a, b);
    await keys(a, 'Control+z', 'Control+z', 'Control+z');
    await same('Plan B|Entry', a, b);
    await keys(a, 'Control+y', 'Control+y', 'Control+y');
    await same('Plan B|Entry one two', a, b);
    await a.keyboard.type('!');
    await same('Plan B|Entry one two!', a, b);
  },

  async 'a save that fails is tried again on what has been written elsewhere meanwhile'() {
    const [a, b] = await twoTabs('Plan\nEntry\nEnd');
    await a.evaluate(() => {
      const { put } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.put = () => { throw new DOMException('', 'QuotaExceededError'); };
      window.mend = () => { IDBObjectStore.prototype.put = put; };
    });
    await inLine(a, 'Entry');
    await a.keyboard.type(' mine');
    await pill(a, 'error');
    await inLine(b, 'Plan');
    await b.keyboard.type(' theirs');
    await inLine(b, 'End');
    await keys(b, 'Shift+Home', 'Backspace', 'Backspace');
    await becomes(() => drawn(a), 'Plan theirs|Entry mine');
    await pill(a, 'error');
    await a.evaluate(() => window.mend());
    await a.getByRole('button', { name: 'Try again' }).click();
    await same('Plan theirs|Entry mine', a, b);
  },

  async 'a word being composed is left alone until it is finished'() {
    const [a, b] = await twoTabs('Plan\nEntry');
    await inLine(a, 'Entry');
    const ime = await a.context().newCDPSession(a);
    await ime.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
    await inLine(b, 'Plan');
    await b.keyboard.type(' B');
    await holds(a, 'Plan B|Entryに');
    await a.waitForTimeout(700);
    assert.equal(await drawn(a), 'Plan|Entryに');
    await ime.send('Input.insertText', { text: '日本' });
    await same('Plan B|Entry日本', a, b);
  },

  async 'a text under More keeps what two tabs write in it, and so do the lists'() {
    const [a, b] = await twoTabs('Plan', { missed: 'First lnog\nSecond\nThird', sessions: ['Asia'] });
    const box = (page) => control(page, 'Missed opportunities');
    const caret = (page, at) => box(page).evaluate((node, place) => { node.focus(); node.setSelectionRange(place, place); }, at);
    await caret(a, 17); // after Second
    const typing = a.keyboard.type(' chance at the open because of news that came late', { delay: 75 });
    typing.catch(() => {}); // awaited below, unless something fails before
    await a.waitForTimeout(500);
    await box(b).fill('First long\nSecond');
    await until(a, () => document.activeElement.value.startsWith('First long'));
    assert.doesNotMatch(await box(a).inputValue(), /late/);
    await typing;
    const wanted = 'First long\nSecond chance at the open because of news that came late';
    const all = async (text) => {
      for (const page of [a, b]) await becomes(() => box(page).inputValue(), text);
      await becomes(async () => (await stored(a, '2026-12-10')).missed, text);
    };
    await all(wanted);
    assert.equal(await box(a).evaluate((node) => node.selectionStart), wanted.length);
    // The same line in both.
    await Promise.all([caret(a, 10), caret(b, 10)]);
    await Promise.all([a.keyboard.type(' from A', { delay: 30 }), b.keyboard.type(' from B', { delay: 30 })]);
    await becomes(async () => (await box(a).inputValue()).split('\n').sort().join('|'),
      `First long from A|First long from B|${wanted.split('\n')[1]}`);
    await all(await box(a).inputValue());

    await Promise.all([a.getByRole('button', { name: 'London' }).click(), b.getByRole('button', { name: 'Asia' }).click()]);
    await becomes(async () => (await stored(a, '2026-12-10')).sessions.join(), 'London');
    for (const page of [a, b]) await until(page, () => [...document.querySelectorAll('.tag-chip[aria-pressed="true"]')].map((chip) => chip.textContent).join() === 'London');
    assert.deepEqual([a.errors, b.errors], [[], []]);
  },

  async 'two tabs typing at random end with every word once, and the same in both'() {
    let seed = 7;
    const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const names = ['Alpha', 'Bravo', 'Carol', 'Delta', 'Eagle', 'Fancy'];
    const [a, b] = await twoTabs(names.join('\n'));
    const words_ = [];
    const typist = async (page, mark, own) => {
      for (let i = 0; i < 9; i += 1) {
        const word = `${mark}${i}`;
        const line = own[random(own.length)]; // each on lines of their own
        const at = (await page.$$eval('.page-sheet > p', (all, name) => all.findIndex((each) => each.textContent.startsWith(name)), line));
        words_.push(word);
        await page.evaluate((i_) => getSelection().selectAllChildren(document.querySelectorAll('.page-sheet > p')[i_]), at);
        await keys(page, 'ArrowRight');
        if (random(4) === 0) await keys(page, 'Enter');
        await page.keyboard.type(` ${word} and more`, { delay: 10 + random(40) });
        await page.waitForTimeout(random(700));
      }
    };
    await Promise.all([typist(a, 'x', ['Alpha', 'Carol', 'Eagle']), typist(b, 'y', ['Bravo', 'Delta', 'Fancy'])]);
    await until(a, () => document.querySelector('.journal-save').dataset.state !== 'saving');
    await a.waitForTimeout(1500);
    const end = await drawn(a);
    await same(end, a, b);
    for (const word of [...words_, ...names]) assert.equal(end.split(new RegExp(`\\b${word}\\b`)).length - 1, 1, `${word} in ${end}`);
    assert.equal(end.match(/and more/g).length, words_.length, end);
    assert.deepEqual([a.errors, b.errors], [[], []]);
  },

  async 'a word composed in another script is one step'() {
    const page = await open('#journal/2026-12-10', { days: [{ date: '2026-12-10' }] });
    await writable(page);
    await sheet(page).focus();
    await page.keyboard.type('One ');
    const ime = await page.context().newCDPSession(page);
    for (const text of ['に', 'にほ', 'にほん']) await ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    await keys(page, 'Control+z'); // not in the middle of it
    await ime.send('Input.insertText', { text: '日本' });
    await becomes(() => drawn(page), 'One 日本');
    await stands(page, '2026-12-10', 'One 日本');
    await keys(page, 'Control+z');
    await becomes(() => drawn(page), 'One ');
    await keys(page, 'Control+y');
    await becomes(() => drawn(page), 'One 日本');
    assert.deepEqual(page.errors, []);
  },

  async 'what is pasted on arrival goes to the page, on a desktop and a phone'() {
    for (const options of [{}, PHONE]) {
      const page = await open('#journal/2026-12-10', { days: [{ date: '2026-12-10', page: [{ text: 'There' }] }], ...CLIPBOARD, ...options });
      await chartOnClipboard(page);
      await keys(page, 'Control+v');
      await notice(page, 'Added to the page.');
      await stands(page, '2026-12-10', 'There|[image]|');
      assert.ok(await page.evaluate(() => document.activeElement.matches('.shell-main')), 'the focus stays');
      await textOnClipboard(page, 'One\nTwo');
      await keys(page, 'Control+v');
      await notice(page, 'Pasted on the page.');
      await keys(page, 'Control+v');
      await stands(page, '2026-12-10', 'There|[image]|One\nTwo\nOne\nTwo');
      assert.deepEqual(page.errors, []);
    }
  },

  async 'a paste in a field or a dialog is left to it, and a picture left out is mentioned'() {
    const page = await open('#journal/2026-12-10', { days: [{ date: '2026-12-10' }], ...CLIPBOARD });
    await writable(page);
    await money(page).focus();
    await textOnClipboard(page, '350');
    await keys(page, 'Control+v');
    assert.equal(await money(page).inputValue(), '350');
    await chartOnClipboard(page);
    await keys(page, 'Control+v');
    await notice(page, 'Only words go in this field');
    // A table: its words, and word of the picture beside them.
    await sheet(page).focus();
    await chartOnClipboard(page, 'red', { 'text/plain': 'a\tb', 'text/html': '<table><tr><td>a</td><td>b</td></tr></table>' });
    await keys(page, 'Control+v');
    await notice(page, 'The words were pasted and the picture left out.');
    await becomes(async () => words(await stored(page, '2026-12-10')).replace(/\s/g, ' '), 'a b');
    await page.getByRole('button', { name: 'Delete this journal' }).click();
    await page.getByRole('dialog').waitFor();
    await keys(page, 'Control+v');
    await page.waitForTimeout(200);
    assert.equal(await imagesOf(page, '2026-12-10'), 0);
    assert.equal((await drawn(page)).replace(/\s/g, ' '), 'a b');
    assert.deepEqual(page.errors, []);
  },

  async 'an image dragged along with words moves with them'() {
    const page = await charted();
    const ids = await idsOn(page, '2026-12-10');
    await keys(page, 'Control+End', 'Enter');
    await page.keyboard.type('The end');
    // The first line and the image, taken by the first line and let go behind the last.
    await keys(page, 'Control+Home', 'Shift+ArrowDown');
    await page.evaluate(() => {
      const [first, , after] = document.querySelector('.page-sheet').children;
      getSelection().setBaseAndExtent(first.firstChild, 0, after.firstChild, 0);
    });
    const at = (n, end) => page.evaluate(([i, last]) => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector('.page-sheet').children[i]);
      const box = range.getBoundingClientRect();
      return [last ? box.right - 1 : box.left + 12, box.top + box.height / 2];
    }, [n, end]);
    await page.mouse.move(...await at(0));
    await page.mouse.down();
    const [x, y] = await at(3, true);
    await page.mouse.move(x, y - 20, { steps: 4 });
    await page.mouse.move(x, y, { steps: 4 });
    await page.mouse.up();
    await stands(page, '2026-12-10', 'after chart\nThe endFirst line|[image]|');
    assert.deepEqual(await idsOn(page, '2026-12-10'), ids);
    await keys(page, 'Control+z');
    await stands(page, '2026-12-10', 'First line|[image]|after chart\nThe end');
    assert.deepEqual(page.errors, []);
  },

  async 'the export is fetched when it is wanted, and says so if it cannot be'() {
    expect(/export\.js/);
    // The page of a backtest by itself, since the wall may bring the export along.
    const page = await (await newContext()).newPage();
    const asked = [];
    page.on('request', (request) => asked.push(new URL(request.url()).pathname));
    await page.route('**/journal/export.js', (route) => route.abort());
    await page.goto(at('blank'));
    await page.evaluate(async () => {
      const [{ createDay }, { BACKTEST }] = await Promise.all(['day', 'books'].map((name) => import(`/js/sections/journal/${name}.js`)));
      const journal = await BACKTEST.journals.create({});
      const day = createDay({ book: BACKTEST, journal, number: 1, blocks: [] });
      document.body.append(day.node);
    });
    await page.waitForTimeout(200);
    assert.ok(!asked.includes('/js/sections/journal/export.js'));
    await page.getByRole('button', { name: 'Export this backtest' }).click();
    await notice(page, 'The export could not be opened.');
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

  async 'a text or a page that is too long is kept apart, and holds up nothing else'() {
    const page = await open('#journal/2026-12-10', { days: [{ date: '2026-12-10', page: [{ text: 'Before' }] }] });
    await more(page);
    await fill(page, 'Missed opportunities', 'm'.repeat(20001));
    await write(page, 'p'.repeat(200001));
    await fill(page, 'Rule violations', 'None');
    await page.getByText('The page is too long').waitFor();
    await becomes(async () => (await stored(page, '2026-12-10')).violations, 'None');
    await page.getByRole('button', { name: 'All journals' }).click();
    await wall(page);
    await page.goBack();
    await dayShown(page, 'Thursday, December 10, 2026');
    await writable(page);
    await page.getByText('The page is too long').waitFor();
    assert.equal((await drawn(page)).length, 200001);
    assert.equal((await control(page, 'Missed opportunities').inputValue()).length, 20001);
    const day = await stored(page, '2026-12-10');
    assert.deepEqual([words(day), day.missed], ['Before', '']);
    await write(page, 'After');
    await stands(page, '2026-12-10', 'After');
    assert.equal(await page.getByText('The page is too long').count(), 0);
  },

  async 'words not stored yet when another tab deletes the day are kept or let go, as one likes'() {
    const day = { date: '2026-12-10', page: [{ text: 'Old' }], tags: ['AMD'], trades: [{ instrument: 'NQ', pnlCents: 5000 }, { instrument: 'ES' }] };
    const page = await open('#journal/2026-12-10', { days: [day] });
    await writable(page);
    const gone = (date) => inStore(page, async ({ journals }, on) => journals.remove((await journals.byDate(on)).id), date);
    const question = page.getByRole('dialog', { name: 'This day was deleted' });
    await page.locator('.trade-toggle').first().click();
    await page.getByText('More details').click();
    await page.getByLabel('Entry', { exact: true }).fill('bad');
    await page.locator('.trade-panel').getByLabel('Setup').fill('Sweep');
    await sheet(page).fill('Old and new');
    await gone('2026-12-10');
    await question.getByRole('button', { name: 'Keep what I wrote' }).click();
    await notice(page, 'The day is here again');
    await dayShown(page, 'Thursday, December 10, 2026');
    await hashIs(page, '#journal/2026-12-10');
    await stands(page, '2026-12-10', 'Old and new');
    const trades = await inStore(page, async (store) => store.trades.list((await store.journals.byDate('2026-12-10')).id));
    assert.deepEqual(trades.map((t) => [t.instrument, t.pnlCents, t.setup, t.entry]), [['NQ', 5000, 'Sweep', '']]);
    await page.locator('.trade-row.is-wrong .trade-toggle').click();
    assert.equal(await page.getByLabel('Entry', { exact: true }).inputValue(), 'bad');
    await page.getByLabel('Entry', { exact: true }).fill('');

    await writable(page);
    await sheet(page).fill('Let go');
    await gone('2026-12-10');
    await question.getByRole('button', { name: 'Let it go' }).click();
    await page.getByText('This day has no journal yet.').waitFor();
    await page.waitForTimeout(700);
    assert.equal(await stored(page, '2026-12-10'), null);

    // Nothing unsaved, nothing asked.
    await page.getByRole('button', { name: 'Create journal' }).click();
    await write(page, 'Stored');
    await stands(page, '2026-12-10', 'Stored');
    await page.waitForTimeout(200);
    await gone('2026-12-10');
    await page.getByText('This day has no journal yet.').waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.deepEqual(page.errors, []);
  },

  async 'words kept from a deleted day are added to one begun anew, and a backtest gets an address of its own'() {
    const page = await open('#journal/2026-12-10', { days: [{ date: '2026-12-10' }] });
    await write(page, 'Mine');
    await inStore(page, async ({ journals }) => {
      await journals.remove((await journals.byDate('2026-12-10')).id);
      await journals.create({ date: '2026-12-10', page: [{ text: 'Theirs' }], pnlCents: 100 });
    });
    await page.getByRole('button', { name: 'Keep what I wrote' }).click();
    await becomes(async () => words(await stored(page, '2026-12-10')), 'Theirs|Mine');
    assert.equal((await stored(page, '2026-12-10')).pnlCents, 100);

    await page.evaluate(() => { location.hash = '#backtest'; });
    await card(page, 'ADD NEW BACKTEST').click();
    const test = page.getByRole('textbox', { name: 'Backtest page' });
    await writable(page);
    await test.fill('Tested');
    const old = await page.evaluate(() => location.hash);
    await inStore(page, async ({ backtestBook: { journals } }) => journals.remove((await journals.list())[0].id));
    await page.getByRole('button', { name: 'Keep what I wrote' }).click();
    await until(page, (was) => location.hash !== was && document.querySelector('.journal-day'), old);
    await until(page, () => document.querySelector('.page-sheet')?.textContent === 'Tested');
    assert.deepEqual(page.errors, []);
  },

  async 'a day opened from the Calendar leads back there, to the same place'() {
    const page = await open('#calendar/2026-11', { size: [1000, 500], days: [{ date: '2026-11-25' }] });
    const cell = page.locator('[data-date="2026-11-25"]');
    const top = () => page.evaluate(() => Math.round(document.querySelector('.shell-sheet').scrollTop));
    const isBack = async (wanted) => {
      await hashIs(page, '#calendar/2026-11');
      await until(page, () => document.activeElement?.dataset.date === '2026-11-25');
      await becomes(top, wanted);
      await page.waitForTimeout(700);
      assert.equal(await top(), wanted);
    };
    await cell.scrollIntoViewIfNeeded();
    const place = await top();
    assert.ok(place > 50, `scrolled only ${place}`);
    await cell.click();
    await dayShown(page, 'Wednesday, November 25, 2026');
    assert.equal(await top(), 0);
    assert.equal(await page.getByRole('button', { name: 'All journals' }).count(), 0);
    await page.locator('.journal-day').getByRole('button', { name: 'Calendar' }).click();
    await isBack(place);
    await page.goBack();
    await dayShown(page, 'Wednesday, November 25, 2026');
    await page.goBack();
    await isBack(place);
    // By way of the wall, it is the wall that one goes back to.
    await page.evaluate(() => { location.hash = '#journal'; });
    await wall(page);
    await card(page, /November 25/).click();
    await page.getByRole('button', { name: 'All journals' }).click();
    await wall(page);
    assert.deepEqual(page.errors, []);
  },
};

run(tests);
