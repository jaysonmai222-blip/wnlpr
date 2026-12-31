// The whole of AEVUM together, nothing replaced: node tests/platform.test.cjs [folder for pictures]
// With a folder it only takes pictures of the four voyages and the empty pages.
// Enters, goes through every card, writes a day, sees it in the Calendar, keeps the books.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const only = Number(process.env.WIDTH) || 0; // WIDTH=390 for one size alone
const pictures = process.argv[2];
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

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

const screenIs = (page, name) => page.waitForFunction(
  (wanted) => document.documentElement.dataset.screen === wanted, name, { timeout: 60000 },
);
const settled = async (page) => {
  await screenIs(page, 'dashboard');
  await page.waitForFunction(() => !document.getElementById('dashboard').inert, null, { timeout: 20000 });
};

async function walk(browser, size) {
  const label = `${size[0]}`;
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: size[0] < 600 });
  context.setDefaultTimeout(15000);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  // The voyage as it is, with its seek() in reach for the pictures.
  await page.route(/\/js\/voyage\.js$/, (route) => route.fulfill({ contentType: 'text/javascript', body: `
    import * as real from './voyage.js?real';
    export function createVoyages(options) { return window.voyages = real.createVoyages(options); }` }));
  const shot = async (name) => pictures && page.screenshot({ path: path.join(pictures, `${label}-${name}.png`) });
  const fits = async (where) => assert.ok(await page.evaluate(() => {
    const sheet = document.querySelector('.shell-sheet');
    return document.documentElement.scrollWidth <= innerWidth && sheet.scrollWidth <= sheet.clientWidth + 1;
  }), `${where} is wider than ${label}`);

  await page.goto(`http://localhost:${server.address().port}/`);
  await page.waitForSelector('.scene.is-painted');
  await page.getByRole('button', { name: 'ENTER' }).click();
  await settled(page);

  // Every card, by its own object, and back again.
  for (const [i, name] of ['journal', 'calendar', 'expenses', 'refinement'].entries()) {
    await page.waitForFunction(() => window.voyages, null, { timeout: 20000 });
    if (pictures) await page.evaluate(() => window.voyages.seek(0));
    await page.locator(`.card[data-section="${name}"]`).click();
    if (pictures) {
      await page.waitForSelector('canvas.voyage', { timeout: 20000 });
      const length = await page.evaluate(() => window.voyages.length);
      for (const [n, at] of [0.09, 0.2, 0.32, 0.48, 0.64, 0.78, 0.88, 1].entries()) {
        await page.evaluate((ms) => window.voyages.seek(ms), Math.round(length * at) - (at === 1 ? 1 : 0));
        await page.waitForTimeout(100);
        await shot(`voyage-${name}-${n}`);
      }
      await page.evaluate(() => window.voyages.seek(null));
    }
    await screenIs(page, 'section');
    await page.getByRole('heading', { level: 1, name: new RegExp(name, 'i') }).waitFor();
    assert.equal(new URL(page.url()).hash, `#${name}`);
    await page.waitForFunction(() => !document.querySelector('canvas.voyage'), null, { timeout: 20000 });
    await page.waitForTimeout(400);
    await fits(name);
    await shot(`empty-${name}`);
    if (i % 2) await page.goBack();
    else await page.locator('.shell-back').click();
    await settled(page);
    await page.waitForTimeout(500);
  }

  if (pictures) return context.close();

  // A day written in the Journal is what the Calendar shows.
  await page.goto(`http://localhost:${server.address().port}/#calendar/2026-12`);
  await page.reload();
  const cell = page.locator('[data-date="2026-12-10"]').first();
  await cell.click();
  await page.getByRole('button', { name: 'Create journal' }).click();
  await page.waitForFunction(() => location.hash === '#journal/2026-12-10');
  const pnl = page.getByLabel('Realized P&L').first();
  await pnl.fill('350');
  await page.getByRole('textbox', { name: 'Journal page' }).fill('Waited for the sweep.');
  await page.locator('.journal-day input[type=file]').first().setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PIXEL });
  // Left at once by the menu: what was just typed must not be lost.
  await page.locator('.shell-link[data-section="calendar"]').click();
  await page.getByText('+$350').first().waitFor();
  await fits('calendar');

  // Two trades take over from the figure entered by hand.
  await page.evaluate(async () => {
    const { journals, trades } = await import('/js/data/store.js');
    const { id } = await journals.byDate('2026-12-10');
    await trades.create(id, { instrument: 'NQ', direction: 'long', pnlCents: 12050 });
    await trades.create(id, { instrument: 'ES', direction: 'short', pnlCents: -32050 });
  });
  await page.getByText(size[0] < 600 ? /[-−]\$200/ : /[-−]\$200\.00/).first().waitFor();
  await page.reload();
  await page.getByText(/[-−]\$200/).first().waitFor();
  const kept = await page.evaluate(async () => {
    const { journals, images } = await import('/js/data/store.js');
    const day = await journals.byDate('2026-12-10');
    return [day.page, day.pnlCents, (await images.list({ journalId: day.id })).length];
  });
  assert.deepEqual(kept.slice(1), [35000, 1]);
  assert.equal(kept[0][0].text, 'Waited for the sweep.');
  assert.equal(kept[0].filter(({ image }) => image).length, 1);

  // The books know nothing of it.
  await page.locator('.shell-link[data-section="expenses"]').click();
  await page.getByRole('heading', { level: 1, name: /expenses/i }).waitFor();
  assert.ok(!/200\.00/.test(await page.locator('.shell-main').innerText()), 'journal results leaked into the expenses');
  for (const [open, text, amount] of [['Add expense', 'Evaluation', '149.10'], ['Add income', 'Payout', '1000.20']]) {
    await page.getByRole('button', { name: new RegExp(open, 'i') }).first().click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByLabel(/description/i).fill(text);
    await dialog.getByLabel(/amount/i).fill(amount);
    await dialog.getByLabel(/category/i).selectOption({ index: 1 });
    await dialog.getByRole('button', { name: /^(save|add)/i }).click();
    await dialog.waitFor({ state: 'detached' });
  }
  await page.getByText('$851.10').first().waitFor();
  await fits('expenses');
  await page.reload();
  await page.getByText('$851.10').first().waitFor();

  // The journal goes, and the Calendar's day with it.
  await page.evaluate(async () => {
    const { journals } = await import('/js/data/store.js');
    await journals.remove((await journals.byDate('2026-12-10')).id);
  });
  await page.locator('.shell-link[data-section="calendar"]').click();
  await cell.waitFor();
  assert.ok(!/200/.test(await cell.innerText()));

  assert.deepEqual(errors, []);
  await context.close();
  console.log(`ok  the whole way at ${size.join('x')}`);
}

server.listen(0, async () => {
  const browser = await chromium.launch();
  try {
    // One after the other: the drawing is done by the processor here.
    for (const size of [[1440, 900], [390, 844]].filter(([w]) => !only || w === only)) await walk(browser, size);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
});
