// The backtests, and that the Journal knows nothing of them: node tests/backtest.test.cjs [words of a name]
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

async function open(hash = '#backtest', { size = [1440, 900], days = [], ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, ...options });
  contexts.push(context);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && page.errors.push(message.text()));
  if (days.length) {
    // Written before the page is seen, from a page of the same origin that shows nothing.
    await page.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: '<title>blank</title>' }));
    await page.goto(`${address}blank`);
    await page.evaluate(async (all) => {
      const { journalBook, backtestBook } = await import('/js/data/store.js');
      for (const { real, trades: deals = [], ...fields } of all) {
        const { journals, trades } = real ? journalBook : backtestBook;
        const { id } = await journals.create(fields);
        await new Promise((resolve) => { setTimeout(resolve, 2); }); // two of one day go by when they were made
        for (const deal of deals) await trades.create(id, deal);
      }
    }, days);
  }
  await page.goto(address + hash);
  await page.waitForSelector(':is(.journal-library:not([hidden]), .journal-day, .ui-state)');
  await arrived(page);
  return page;
}

const inStore = (page, work, given) => page.evaluate(`(async () => {
  const store = await import('/js/data/store.js');
  return (${work})(store, ${JSON.stringify(given) ?? 'undefined'});
})()`);
const card = (page, name) => page.getByRole('button', { name });
const dayShown = (page, spoken) => page.getByRole('heading', { level: 1, name: spoken }).waitFor({ timeout: 5000 });
const wall = (page) => page.waitForSelector('.journal-library:not([hidden])', { timeout: 5000 });
const money = (page) => page.locator('.journal-overview').getByRole('textbox', { name: 'Realized P&L' });
const sheet = (page) => page.getByRole('textbox', { name: 'Journal page' });
const writable = (page) => page.waitForSelector('.page-sheet[contenteditable="true"]', { timeout: 5000 });
const write = async (page, text) => { await writable(page); await sheet(page).fill(text); };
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

// Of the page and of everything it scrolls.
const overflow = (page) => page.evaluate(() => {
  const sheet = document.querySelector('.shell-sheet');
  const wide = [...sheet.querySelectorAll('.shell-main *')].filter((node) => {
    const { left, right, width } = node.getBoundingClientRect();
    return width > 1 && (right > innerWidth + 0.5 || left < -0.5);
  });
  return { by: sheet.scrollWidth - sheet.clientWidth, wide: wide.map((node) => node.className || node.tagName).slice(0, 5) };
});

const REAL = { real: true, date: '2026-12-10', pnlCents: 35000, page: [{ text: 'The real day' }] };
const texts = (page, selector) => page.$$eval(selector, (all) => all.map((node) => node.textContent));
const journalNow = (page) => inStore(page, async ({ journals, trades, images }) => {
  const list = await journals.list();
  return JSON.stringify([list, await Promise.all(list.map(({ id }) => trades.list(id))),
    (await Promise.all(list.map(({ id }) => images.list({ journalId: id })))).flat().length]);
});

const tests = {
  async 'from the corner of the Journal and back, with nothing in the header for it'() {
    const page = await open('#journal', { days: [REAL] });
    const there = page.getByRole('link', { name: 'Backtesting' });
    const box = await there.boundingBox();
    assert.ok(box.x + box.width > 1440 - 60 && box.y + box.height > 900 - 60, JSON.stringify(box));
    assert.deepEqual(await texts(page, '.shell-nav a'), ['Journal', 'Calendar', 'Expenses', 'Refinement']);
    await there.click();
    await page.getByRole('heading', { level: 1, name: 'Backtesting' }).waitFor();
    await page.getByText('Nothing is written yet').waitFor();
    assert.equal(await page.evaluate(() => location.hash), '#backtest');
    await page.waitForFunction(() => document.title === 'Backtesting · AEVUM');
    await page.locator('.journal-beside').click();
    await page.getByRole('heading', { level: 1, name: 'Journal' }).waitFor();
    assert.equal(await page.locator('.journal-card[data-id]').count(), 1);
    await page.goBack();
    await page.getByRole('heading', { level: 1, name: 'Backtesting' }).waitFor();
    assert.deepEqual(page.errors, []);
  },

  async 'a backtest with a pasted chart and trades leaves the real day and the Calendar as they were'() {
    const page = await open('#backtest', { days: [REAL] });
    const before = await journalNow(page);
    await card(page, 'ADD NEW BACKTEST').click();
    await dayShown(page, 'Backtest 1'); // nothing is asked first
    await page.getByText('More, if you want it').click();
    await page.getByLabel(/Day tested/).fill('2026-12-10'); // the day that the Journal has
    await page.keyboard.press('Enter');
    await page.getByText('Dec 10, 2026').waitFor();
    await writable(page);
    const page_ = page.getByRole('textbox', { name: 'Backtest page' });
    await page_.fill('Swept the low');
    await paste(page, { image: [300, 200] });
    await page.locator('.page-figure img').waitFor();
    await page.getByRole('button', { name: 'Add trade' }).click();
    await page.locator('.trade-panel').getByRole('textbox', { name: 'P&L' }).fill('-120');
    await page.keyboard.press('Tab');
    await page.locator('.journal-result[data-status="loss"]').waitFor();
    await page.getByRole('button', { name: 'All backtests' }).click();
    await wall(page);
    await card(page, /Backtest 1, Loss, −\$120\.00, 1 trade/).waitFor();
    assert.equal(await page.locator('.journal-card-words').textContent(), 'Swept the low');
    await page.waitForFunction(() => document.querySelector('.journal-card-image')?.naturalWidth === 300);
    await page.getByText('−$120.00 backtested').waitFor();

    const kept = await inStore(page, async ({ backtestBook: { journals, trades, images } }) => {
      const [day] = await journals.list();
      return [day.page.map((part) => part.text ?? '[image]'), (await trades.list(day.id)).length, (await images.list({ journalId: day.id })).length];
    });
    assert.deepEqual(kept, [['Swept the low', '[image]', ''], 1, 1]);
    assert.equal(await journalNow(page), before);
    await page.evaluate(() => { location.hash = '#calendar/2026-12'; });
    await page.getByText('+$350.00').first().waitFor();
    assert.ok(!(await page.locator('.shell-main').textContent()).includes('120'));
    assert.deepEqual(page.errors, []);
  },

  async 'the day is optional: numbered in the order made, reopened, given a day and rid of it, deleted'() {
    const page = await open('#backtest', { days: [REAL, { date: '2025-03-04', pnlCents: 5000 }, { date: '2025-03-04', pnlCents: -1000 }, {}] });
    const before = await journalNow(page);
    assert.deepEqual(await texts(page, '.journal-card-weekday'), ['Backtest 3', 'Backtest 2', 'Backtest 1']);
    await card(page, /Backtest 1, Win/).click();
    await dayShown(page, 'Backtest 1');
    const hash = await page.evaluate(() => location.hash);
    await page.reload();
    await dayShown(page, 'Backtest 1');
    const dayNow = () => inStore(page, async ({ backtestBook }) => (await backtestBook.journals.list()).at(-1).date);
    await page.getByText('More, if you want it').click();
    for (const [typed, kept] of [['', null], ['2025-03-05', '2025-03-05']]) {
      await page.getByLabel(/Day tested/).fill(typed);
      await page.keyboard.press('Enter');
      await becomes(dayNow, kept);
    }
    assert.equal(await page.evaluate(() => location.hash), hash);
    await page.getByRole('button', { name: 'Delete this backtest' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete backtest' }).click();
    await wall(page);
    assert.equal(await page.evaluate(() => location.hash), '#backtest');
    await page.waitForFunction(() => document.querySelectorAll('.journal-card[data-id]').length === 2);
    assert.equal(await journalNow(page), before);
    assert.deepEqual(page.errors, []);
  },

  async 'exported as a PDF and as text with the images, all of them or one'() {
    const page = await open('#backtest', { days: [REAL, { page: [{ text: 'Old test (with \\ and é)' }] }, {}] });
    await page.evaluate(async () => {
      const { backtestBook: { journals, trades, images } } = await import('/js/data/store.js');
      const [{ id }] = await journals.list();
      const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 600 });
      const brush = canvas.getContext('2d');
      brush.fillStyle = '#2a6';
      brush.fillRect(100, 100, 900, 300);
      const file = await new Promise((resolve) => { canvas.toBlob(resolve); });
      const image = await images.add({ journalId: id, kind: 'page', file });
      const trade = await trades.create(id, { instrument: 'NQ', pnlCents: -12000, r: '-1' });
      await images.add({ journalId: id, tradeId: trade.id, kind: 'entry', caption: 'The entry', file });
      await journals.update(id, { page: [{ text: 'Swept the low → reversed. 日本' }, { image: image.id }, { text: 'It played out by noon → target.' }] });
    });
    const { execFileSync } = require('node:child_process');
    const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'aevum-'));
    const get = async (label) => {
      const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('dialog').getByRole('button', { name: label, exact: true }).click()]);
      const to = path.join(folder, file.suggestedFilename());
      await file.saveAs(to);
      await page.getByRole('dialog').getByText(`Saved ${file.suggestedFilename()}`).waitFor();
      return to;
    };
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const pdf = await get('PDF');
    const bytes = fs.readFileSync(pdf).toString('latin1');
    // Every entry of the table of contents points at its object.
    const table = bytes.slice(Number(/startxref\n(\d+)/.exec(bytes)[1]));
    const places = [...table.matchAll(/^(\d{10}) 00000 n/gm)].map(([, at]) => Number(at));
    places.forEach((at, i) => assert.ok(bytes.startsWith(`${i + 1} 0 obj`, at), `object ${i + 1}`));
    assert.equal(bytes.match(/\/Subtype \/Image/g).length, 3); // two charts, and the line with letters of its own
    for (const words of ['(Backtest 1)', '(Old test \\(with \\\\ and \\351\\))', '(Backtest 2)', '(It played out by noon -> target.)', '(P&L: -$120.00)', '(The entry)']) {
      assert.ok(bytes.includes(words), words);
    }
    const zip = await get('Text and images');
    execFileSync('python3', ['-I', '-m', 'zipfile', '-t', zip]);
    execFileSync('python3', ['-I', '-m', 'zipfile', '-e', zip, folder]);
    assert.deepEqual(fs.readdirSync(folder).filter((name) => !/^aevum/.test(name)).sort(), ['backtest-2-image-1.png', 'backtest-2-image-2.png', 'backtests.txt']);
    const text = fs.readFileSync(path.join(folder, 'backtests.txt'), 'utf8');
    assert.match(text, /BACKTEST 1[\s\S]*Old test[\s\S]*BACKTEST 2[\s\S]*Swept the low → reversed\. 日本\n\[Image: backtest-2-image-1\.png\]\nIt played out by noon → target\.[\s\S]*Trade 1\nP&L: −\$120\.00\nInstrument: NQ[\s\S]*\[Image: backtest-2-image-2\.png, The entry\]/);
    assert.ok(!text.includes('The real day'));
    await page.keyboard.press('Escape');
    await card(page, /Backtest 1/).click();
    await dayShown(page, 'Backtest 1');
    await page.getByRole('button', { name: 'Export this backtest' }).click();
    const one = fs.readFileSync(await get('PDF')).toString('latin1');
    assert.ok(one.includes('(Backtest 1)') && !one.includes('(Backtest 2)'));
    if (process.env.KEEP) fs.cpSync(folder, process.env.KEEP, { recursive: true });
    fs.rmSync(folder, { recursive: true });
    assert.deepEqual(page.errors, []);
  },

  async 'the export is fetched on the press, and says so if it does not come'() {
    const page = await open('#backtest', { days: [{ page: [{ text: 'One' }] }] });
    // Without the page of a day, which brings the export along with it.
    await page.route(/\/journal\/day\.js/, (route) => route.fulfill({ contentType: 'text/javascript', body: 'export const createDay = null, createOffer = null;' }));
    let broken = true;
    let asked = 0;
    await page.route(/\/journal\/export\.js/, (route) => { asked += 1; return broken ? route.abort() : route.continue(); });
    await page.reload();
    await wall(page);
    assert.equal(asked, 0);
    const press = () => page.getByRole('button', { name: 'Export', exact: true }).click();
    await press();
    await page.getByText('The export could not be opened.').waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    broken = false;
    await press();
    await page.getByRole('dialog', { name: 'Export backtests' }).waitFor();
  },

  async 'an address of a backtest that is gone leads to the wall'() {
    const page = await open('#backtest/nothing-here', { days: [{ date: '2025-03-04' }] });
    await wall(page);
    await page.getByText('That backtest no longer exists.').waitFor();
    assert.equal(await page.evaluate(() => location.hash), '#backtest');
    assert.deepEqual(page.errors, []);
  },

  async 'five in a row, with no end, and the way back always in the corner'() {
    const days = Array.from({ length: 60 }, (_, i) => ({ date: `2025-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}` }));
    const page = await open('#backtest', { days });
    const tops = await page.$$eval('.journal-cell', (all) => all.slice(0, 6).map((node) => node.getBoundingClientRect().top));
    assert.equal(new Set(tops.slice(0, 5)).size, 1);
    assert.ok(tops[5] > tops[4]);
    await page.evaluate(() => document.querySelector('.shell-sheet').scrollTo(0, 1e6));
    const [last, corner] = [await page.locator('.journal-cell').last().boundingBox(), await page.locator('.journal-beside').boundingBox()];
    assert.ok(last.y + last.height <= corner.y, 'the last card is not covered');
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      assert.deepEqual(await overflow(page), { by: 0, wide: [] }, `${width}`);
    }
    assert.deepEqual(page.errors, []);
  },

  async 'a browser that wrote before there were backtests keeps all it has'() {
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    await page.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: '<title>blank</title>' }));
    await page.goto(`${address}blank`);
    const [before, after, cursor] = await page.evaluate(async () => {
      const { MIGRATIONS } = await import('/js/data/schema.js');
      const old = await new Promise((resolve, reject) => { // as the version before left it
        const request = indexedDB.open('aevum', 2);
        request.onupgradeneeded = () => MIGRATIONS.slice(0, 2).forEach((step) => step(request.result, request.transaction));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const journal = { id: 'a', date: '2026-12-31', pnlCents: null, page: [{ text: 'Kept' }], sessions: [], instruments: [], notes: '', tags: [],
        premarket: {}, actual: {}, hypothetical: '', missed: '', violations: '', createdAt: 1, updatedAt: 1 };
      const image = { id: 'i', journalId: 'a', tradeId: null, kind: 'page', caption: '', order: 0, type: 'image/png', bytes: new ArrayBuffer(9), createdAt: 1, updatedAt: 1 };
      await new Promise((resolve) => {
        const tx = old.transaction(['journals', 'images', 'meta'], 'readwrite');
        tx.objectStore('journals').add(journal);
        tx.objectStore('images').add(image);
        tx.objectStore('meta').add({ key: 'cursor', value: 7 });
        tx.oncomplete = resolve;
      });
      old.close();
      const { journals, images, backtestBook } = await import('/js/data/store.js');
      const { ask, read } = await import('/js/data/database.js');
      const [found] = await images.list({ journalId: 'a' });
      return [[journal, 9, 0], [await journals.get('a'), found.blob.size, (await backtestBook.journals.list()).length],
        await read(['meta'], (store) => ask(store('meta').get('cursor')))];
    });
    assert.deepEqual(after, before);
    assert.equal(cursor, undefined);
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
