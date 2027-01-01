// The shared parts in a real browser: dialogs, notices, images in full, printing, titles and what is
// fetched ahead. node tests/ui.test.cjs [words of a name].

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, at, newContext, expect, becomes, run } = require('./helpers/web.cjs');
const { arrived } = require('./helpers/days.cjs');

const PHONE = { size: [390, 844], hasTouch: true, isMobile: true };
const DAY = '#journal/2026-12-10';
const READY = '.journal-library:not([hidden]), .page-sheet[contenteditable="true"], .calendar-content, .expenses-account:not([hidden]), .refinement';

/** given: a function run in the page's own origin before the page is opened, to write what it shows. */
async function open(hash, { given, ...options } = {}) {
  const page = await (await newContext({ reducedMotion: 'reduce', ...options })).newPage();
  page.asked = [];
  page.on('request', (request) => page.asked.push(new URL(request.url()).pathname));
  await page.goto(at('blank'));
  if (given) await page.evaluate(given);
  page.asked.length = 0;
  await page.goto(at(hash));
  await page.waitForSelector(hash ? READY : '.scene.is-painted');
  if (hash) await arrived(page);
  return page;
}

/** A day with two charts, one wide and one tall, and trades in seven digits. */
const written = async () => {
  const { journals, trades, images } = await import('/js/data/store.js');
  const chart = (width, height) => new Promise((resolve) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    canvas.getContext('2d').fillRect(0, 0, width, height / 2);
    canvas.toBlob(resolve);
  });
  const { id } = await journals.create({ date: '2026-12-10' });
  const [wide, tall] = [await images.add({ journalId: id, kind: 'page', file: await chart(2400, 1200) }),
    await images.add({ journalId: id, kind: 'page', file: await chart(600, 1000) })];
  await journals.update(id, { page: [{ text: 'Before the open. '.repeat(60) }, { image: wide.id }, { text: 'After lunch' }, { image: tall.id }, { text: 'The very end' }] });
  await trades.create(id, { instrument: 'NQ', pnlCents: 123456789 });
};
const plain = async () => { await (await import('/js/data/store.js')).journals.create({ date: '2026-12-10', pnlCents: -987654321 }); };

const notice = (page, text) => page.locator('.ui-notice', { hasText: text }).waitFor();
const say = (page, text, options) => page.evaluate(async (all) => (await import('/js/app/ui.js')).notify(...all), [text, options]);
const drop = (page, selector, type = 'image/png') => page.evaluate(async ([where, kind]) => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 100 });
  const data = new DataTransfer();
  data.items.add(new File([await new Promise((resolve) => { canvas.toBlob(resolve); })], 'chart.png', { type: kind }));
  const node = document.querySelector(where);
  const send = (name) => node.dispatchEvent(new DragEvent(name, { dataTransfer: data, bubbles: true, cancelable: true }));
  const over = send('dragover');
  return [over, document.querySelector('.page-sheet')?.classList.contains('is-over'), send('drop')]; // false: taken from the browser
}, [selector, type]);
const figures = (page, count) => page.waitForFunction((wanted) => document.querySelectorAll('.page-open img').length === wanted, count);

/** All the modules that some of them import, themselves included. */
function closure(...names) {
  const seen = new Set();
  const walk = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    const code = fs.readFileSync(path.join(ROOT, 'js', name), 'utf8');
    for (const [, from] of code.matchAll(/^(?:import|export)\s[^;]*?from\s*'([^']+)'/gm)) walk(path.posix.join(path.posix.dirname(name), from));
  };
  names.forEach(walk);
  return [...seen];
}
const ENTRANCE = ['main.js', 'app/dashboard.js', 'entrance/descent.js']; // the last two are fetched by js/app/screens.js at once

const tests = {
  async 'a double click opens a dialog and leaves it open, and the backdrop still closes it'() {
    const page = await open('#expenses');
    const box = await page.getByRole('button', { name: 'Set starting balance' }).or(page.getByRole('button', { name: 'ADD EXPENSE' })).first().boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await page.locator('dialog[open]').waitFor();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('dialog[open]').count(), 1);
    await page.mouse.click(5, 5);
    await page.waitForFunction(() => !document.querySelector('dialog[open]'));
    assert.deepEqual(page.errors, []);
  },

  async 'a question is asked once, and the second press of a double click does not answer it'() {
    const page = await open(DAY, { given: plain });
    const press = page.getByRole('button', { name: 'Delete this journal' });
    await press.evaluate((node) => { node.click(); node.click(); });
    await page.locator('dialog[open]').waitFor();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('dialog[open]').count(), 1);
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    // Asked where the pointer already is: the press that opened it has a second half.
    const answers = await page.evaluate(async () => {
      const { confirm } = await import('/js/app/ui.js');
      let answer = 'open';
      confirm({ title: 'Sure?', text: '' }).then((given) => { answer = given; });
      const act = [...document.querySelectorAll('dialog[open] button')].at(-1);
      act.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      const first = answer;
      act.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      return [first, answer];
    });
    assert.deepEqual(answers, ['open', true]);
  },

  async 'on a phone a notice covers neither "Try again" nor the way to the backtests'() {
    const page = await open(DAY, { ...PHONE, given: plain });
    await page.evaluate(() => {
      const save = document.querySelector('.journal-save');
      save.dataset.state = 'error';
      save.querySelector('button').hidden = false;
    });
    const long = 'Something could not be saved, because there is no room left on this device.';
    const apart = (selector) => page.evaluate((name) => {
      const [control, line] = [name, '.ui-notice'].map((each) => document.querySelector(each).getBoundingClientRect());
      const sheet = document.querySelector('.shell-sheet').getBoundingClientRect();
      return [control.bottom <= line.top, sheet.bottom <= line.top, line.bottom <= innerHeight, control.bottom > innerHeight - 200];
    }, selector);
    await say(page, long, { error: true });
    await becomes(() => apart('.journal-save'), [true, true, true, true]);
    await page.goto(at('#journal'));
    await page.waitForSelector('.journal-library:not([hidden])');
    await say(page, long);
    await becomes(() => apart('.journal-beside'), [true, true, true, true]);
    await page.waitForFunction(() => !document.querySelector('.ui-notice'));
    await page.waitForFunction(() => Math.round(document.querySelector('.shell-sheet').getBoundingClientRect().bottom) === innerHeight);
  },

  async 'a notice comes into a live region that was there before it, also in a dialog, and covers nothing there'() {
    const page = await open('#expenses', PHONE);
    const regions = () => page.$$eval('.ui-notices', (all) => all.map((node) => [node.getAttribute('aria-live'), node.parentElement.nodeName, node.childElementCount]));
    assert.deepEqual(await regions(), [['polite', 'BODY', 0]]);
    await page.getByRole('button', { name: 'ADD EXPENSE' }).click();
    assert.deepEqual(await regions(), [['polite', 'BODY', 0], ['polite', 'DIALOG', 0]]);
    await say(page, 'Not saved. Try again.', { error: true });
    assert.deepEqual(await regions(), [['polite', 'BODY', 0], ['polite', 'DIALOG', 1]]);
    await page.getByRole('button', { name: 'Save expense' }).scrollIntoViewIfNeeded();
    assert.ok(await page.evaluate(() => {
      const [sheet, line] = ['dialog .ui-dialog-sheet', 'dialog .ui-notice'].map((name) => document.querySelector(name).getBoundingClientRect());
      return sheet.bottom <= line.top + 0.5 && line.bottom <= innerHeight;
    }));
  },

  async 'putting images back by keyboard keeps the focus, and the last one is confirmed in sight'() {
    const page = await open(DAY, { given: written });
    await page.evaluate(() => { for (const each of document.querySelectorAll('.page-remove')) each.click(); });
    await page.getByRole('button', { name: 'Removed images (2)' }).focus();
    await page.keyboard.press('Enter');
    const backs = page.getByRole('dialog').getByRole('button', { name: 'Put it back' });
    await backs.first().focus();
    await page.keyboard.press('Enter');
    await backs.first().waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Put it back');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('dialog[open]'));
    await notice(page, 'Put back at the end of the page.');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'page-open');
    assert.deepEqual(page.errors, []);
  },

  async 'a chart dropped anywhere on the day is added, and a dialog or a drag of words is left alone'() {
    const page = await open(DAY, { given: plain });
    let count = 0;
    for (const where of ['.journal-day-head', '.shell-sheet', '.shell-brand']) {
      assert.deepEqual(await drop(page, where), [false, true, false], where);
      await figures(page, count += 1);
      await notice(page, 'Added to the page.');
      assert.equal(await page.locator('.page-sheet.is-over').count(), 0);
    }
    await drop(page, '.page-sheet'); // and there it is taken once
    await figures(page, count += 1);
    assert.equal(await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData('text/plain', 'words');
      return document.querySelector('.journal-overview input').dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true }));
    }), true, 'words may be dropped in a field, as the browser does it');
    await page.getByRole('button', { name: 'Delete this journal' }).click();
    await page.locator('dialog[open]').waitFor();
    assert.deepEqual(await drop(page, 'dialog[open]'), [false, false, false]);
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    // Screenshots of a trade go to the trade.
    await page.getByRole('button', { name: 'Add trade' }).click();
    await page.waitForSelector('.trade-row .gallery', { state: 'attached' });
    await page.evaluate(() => { for (const each of document.querySelectorAll('.trade-details')) each.open = true; });
    await drop(page, '.trade-row .gallery');
    await page.waitForSelector('.trade-row .gallery-item');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.page-open').count(), count);
    // Gone with the day.
    await page.goto(at('#expenses'));
    await page.waitForSelector('.expenses-account:not([hidden])');
    assert.equal((await drop(page, '.expenses'))[2], true);
    assert.deepEqual(page.errors, []);
  },

  async 'an image fills the screen, and is seen at its real size by mouse and by keyboard'() {
    const page = await open(DAY, { given: written });
    const first = page.getByRole('button', { name: 'See the image larger' }).first();
    const before = (await first.boundingBox()).width;
    await first.focus();
    await page.keyboard.press('Enter');
    const image = page.locator('dialog[open] .ui-stage img');
    await page.waitForFunction(() => document.activeElement.matches('.ui-stage'));
    const width = () => image.evaluate((node) => node.offsetWidth);
    assert.ok(await width() > before * 1.2, `${await width()} from ${before}`);
    const place = () => page.$eval('.ui-stage', (node) => [node.scrollLeft, node.scrollTop]);
    await page.keyboard.press('+');
    assert.equal(await width(), 2400);
    const middle = await place();
    assert.ok(middle[0] > 400 && middle[1] > 100, middle.join());
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    assert.deepEqual(await place(), [middle[0] + 80, middle[1] + 80]);
    await page.getByRole('button', { name: 'Whole image' }).click();
    assert.ok(await width() < 1440);
    // The place that is pressed is the one that is seen.
    const box = await image.boundingBox();
    await page.mouse.click(box.x + box.width * 0.9, box.y + 20);
    const after = await image.boundingBox();
    assert.ok(Math.abs((box.x + box.width * 0.9 - after.x) / 2400 - 0.9) < 0.02 || (await place())[0] > 900);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'page-open');
    await page.getByRole('button', { name: 'See the image larger' }).nth(1).click();
    await page.locator('dialog[open] .ui-stage').waitFor();
    assert.deepEqual(page.errors, []);
  },

  async 'a screenshot in the preview of a trade has the full view too'() {
    const page = await open('#refinement', { size: [390, 844] });
    await page.evaluate(async () => {
      const [{ createGallery }, { JOURNAL }] = await Promise.all(['gallery', 'books'].map((name) => import(`/js/sections/journal/${name}.js`)));
      const { id } = await JOURNAL.journals.create({ date: '2026-12-01' });
      const canvas = Object.assign(document.createElement('canvas'), { width: 1600, height: 800 });
      await JOURNAL.images.add({ journalId: id, kind: 'entry', file: await new Promise((resolve) => { canvas.toBlob(resolve); }) });
      document.querySelector('.shell-main').append(createGallery({ book: JOURNAL, journalId: id }).node);
    });
    await page.locator('.gallery-thumb').click();
    await page.getByRole('button', { name: /^See it larger/ }).click();
    await page.getByRole('button', { name: 'Real size' }).click();
    assert.equal(await page.$eval('.ui-stage img', (node) => node.offsetWidth), 1600);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('dialog[open]').count(), 1);
  },

  async 'on a phone "Remove" stands below the chart'() {
    const page = await open(DAY, { ...PHONE, given: written });
    assert.ok(await page.evaluate(() => {
      const [image, remove] = ['.page-open', '.page-remove'].map((name) => document.querySelector(name).getBoundingClientRect());
      return remove.top >= image.bottom && remove.height >= 44;
    }));
  },

  async 'an export under way is opened once and its buttons look it'() {
    const page = await open('#backtest');
    await page.evaluate(async () => {
      const [{ openExport }, { BACKTEST }] = await Promise.all(['export', 'books'].map((name) => import(`/js/sections/journal/${name}.js`)));
      const book = { ...BACKTEST, journals: { ...BACKTEST.journals, list: () => new Promise(() => {}) } };
      openExport({ book });
      openExport({ book });
    });
    assert.equal(await page.locator('dialog[open]').count(), 1);
    const press = page.getByRole('button', { name: 'PDF' });
    const looks = () => press.evaluate((node) => { node.style.transition = 'none'; const { opacity, cursor } = getComputedStyle(node); return [opacity, cursor]; });
    assert.deepEqual(await looks(), ['1', 'pointer']);
    await press.click();
    assert.deepEqual(await looks(), ['0.45', 'default']);
  },

  async 'only sentences written for people are shown, and the rest goes to the console'() {
    const page = await open('#refinement');
    expect(/^AEVUM: /);
    const said = await page.evaluate(async () => {
      const [{ sayable, errorState }, { DataError }] = await Promise.all([import('/js/app/ui.js'), import('/js/data/errors.js')]);
      const raw = new TypeError("Cannot read properties of undefined (reading 'id')");
      return [sayable(new DataError('full', 'There is no room left.')), sayable(raw), sayable(new DOMException('x', 'AbortError')), sayable(null),
        errorState(raw).textContent, errorState(new Error('The page did not arrive.')).textContent];
    });
    const other = 'Something went wrong. Try again.';
    assert.deepEqual(said, ['There is no room left.', other, other, other, `This could not be loaded.${other}`, 'This could not be loaded.The page did not arrive.']);
    assert.ok(page.errors.some((text) => text.includes('Cannot read properties')));
  },

  async 'the writing page shows that Tab reached it, until writing begins'() {
    const page = await open(DAY, { given: plain });
    const ring = () => page.$eval('.page-sheet', (node) => getComputedStyle(node).outlineStyle);
    await page.locator('.page-sheet').click();
    assert.equal(await ring(), 'none');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'page-sheet is-empty is-reached');
    assert.equal(await ring(), 'solid');
    await page.keyboard.type('a');
    assert.equal(await ring(), 'none');
  },

  async 'every day has its own title, and a section can say one'() {
    const page = await open(DAY, { given: plain });
    const title = (wanted) => page.waitForFunction((text) => document.title === text, wanted);
    const go = (hash) => page.evaluate((next) => { location.hash = next; }, hash);
    await title('Journal, Dec 10, 2026 · AEVUM');
    await go('#calendar/2026-11');
    await title('Calendar, November 2026 · AEVUM');
    await go('#journal');
    await title('Journal · AEVUM');
    await page.evaluate(async () => (await import('/js/app/router.js')).callThis('Something of it'));
    await title('Something of it · AEVUM');
    await go('#expenses');
    await title('Expenses · AEVUM');
  },

  async 'amounts of seven digits stay in one piece at every width'() {
    const page = await open('#expenses', { given: written });
    await page.evaluate(async () => {
      const { settings, journals } = await import('/js/data/store.js');
      await settings.update({ startingBalanceCents: 987654321 });
      await journals.create({ date: '2026-12-09', pnlCents: -987654321 });
    });
    for (const width of [320, 360, 390, 600, 601, 768, 1020, 1021, 1180, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      assert.deepEqual(await page.$$eval('.performance-value, .expenses-totals dd', (all) => all.filter((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const boxes = [...range.getClientRects()];
        const room = node.parentElement.getBoundingClientRect();
        return new Set(boxes.map(({ top }) => Math.round(top))).size > 1 || boxes.some(({ right }) => right > room.right + 1);
      }).map((node) => node.textContent)), [], `at ${width}`);
    }
  },

  async 'a day, the Calendar and the Expenses print whole, without what is there to be pressed'() {
    const page = await open(DAY, { given: written });
    await page.evaluate(async () => {
      const { transactions } = await import('/js/data/store.js');
      for (let i = 0; i < 60; i += 1) await transactions.create({ type: 'expense', description: `Fee ${i}`, amountCents: 100, date: '2026-12-01', category: 'Other' });
    });
    for (const [hash, last, least] of [[DAY, '.trade-row', 2], ['#calendar/2026-12', '.calendar-period', 1], ['#expenses', '.expenses-row:last-child', 4]]) {
      await page.goto(at('blank'));
      await page.goto(at(hash));
      await page.waitForSelector(READY);
      await page.waitForSelector(last);
      await page.waitForFunction(() => [...document.styleSheets].some(({ href }) => href?.endsWith('print.css')));
      await page.waitForTimeout(300);
      const pdf = (await page.pdf({ format: 'A4' })).toString('latin1');
      const pages = pdf.match(/\/Type\s*\/Page\b/g).length;
      assert.ok(pages >= least, `${hash}: ${pages} pages`);
      await page.emulateMedia({ media: 'print' });
      assert.deepEqual(await page.evaluate((end) => {
        const seen = (node) => node.getClientRects().length > 0;
        const clipped = [...document.querySelectorAll('html, body, .shell, .shell-sheet')].filter((node) => getComputedStyle(node).overflowY !== 'visible').length;
        const controls = [...document.querySelectorAll('.shell .ui-button, .shell-header, .page-remove, .journal-back')].filter(seen).length;
        return [clipped, controls, seen(document.querySelector(end))];
      }, last), [0, 0, true], hash);
      if (hash === DAY) assert.equal(await page.$eval('.page-sheet', (node) => getComputedStyle(node).borderTopStyle), 'none');
      await page.emulateMedia({ media: null });
    }
    assert.deepEqual(page.errors, []);
  },

  async 'a section opened directly asks for all its files at once, and the entrance for none of them'() {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const hints = [...html.matchAll(/rel="modulepreload" href="js\/([^"]+)"/g)].map(([, name]) => name);
    assert.deepEqual(hints.sort(), closure(...ENTRANCE).sort(), 'the list in index.html');
    for (const name of ['journal', 'calendar', 'expenses', 'refinement', 'backtest']) {
      const page = await open(`#${name}`);
      const asked = await page.$$eval('link[rel="modulepreload"]', (all) => all.map((link) => new URL(link.href).pathname.slice(4)));
      const needed = closure(...ENTRANCE, 'app/shell.js', `sections/${name}.js`);
      assert.deepEqual(asked.sort(), needed.sort(), `the list for ${name} in js/app/screens.js`);
      const used = await page.$$eval('link[rel="stylesheet"]', (all) => all.map((link) => link.href));
      const early = await page.$$eval('link[rel="preload"][as="style"]', (all) => all.map((link) => link.href));
      assert.deepEqual(early.filter((href) => !used.includes(href)), [], name);
      assert.deepEqual(page.asked.filter((file, i, all) => file.endsWith('.js') && all.indexOf(file) !== i), [], `${name} fetched something twice`);
      await page.context().close();
    }
    const page = await open('');
    await page.waitForTimeout(1500);
    const own = closure(...ENTRANCE).map((name) => `/js/${name}`);
    assert.deepEqual(page.asked.filter((file) => file.endsWith('.js') && !own.includes(file)), []);
    assert.ok(!page.asked.some((file) => /print|journal|expenses/.test(file)));
  },
};

run(tests);
