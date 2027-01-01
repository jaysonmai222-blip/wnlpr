// The whole of AEVUM together, nothing replaced: node tests/platform.test.cjs [words of a name]
// Enters, goes through every card, writes a day, sees it in the Calendar, keeps the books.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, HEADERS, ACCOUNTS, at, newContext, newPage, expect, shot, eventually, run } = require('./helpers/web.cjs');

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const screenIs = (page, name) => page.waitForFunction(
  (wanted) => document.documentElement.dataset.screen === wanted, name, { timeout: 60000 },
);
const settled = async (page) => {
  await screenIs(page, 'dashboard');
  await page.waitForFunction(() => !document.getElementById('dashboard').inert, null, { timeout: 20000 });
};

async function walk(size) {
  const label = `${size[0]}`;
  const context = await newContext({ size, now: null, hasTouch: size[0] < 600 });
  const page = await context.newPage();
  await page.clock.install({ time: new Date('2026-12-15T12:00:00') }); // the day below is in this month
  const fits = async (where) => assert.ok(await page.evaluate(() => {
    const sheet = document.querySelector('.shell-sheet');
    return document.documentElement.scrollWidth <= innerWidth && sheet.scrollWidth <= sheet.clientWidth + 1;
  }), `${where} is wider than ${label}`);

  await page.goto(at());
  await page.waitForSelector('.scene.is-painted');
  await page.getByRole('button', { name: 'ENTER' }).click();
  await settled(page);

  // Every card, and back again.
  for (const [i, name] of ['journal', 'calendar', 'expenses', 'refinement'].entries()) {
    await page.locator(`.card[data-section="${name}"]`).click();
    await screenIs(page, 'section');
    await page.getByRole('heading', { level: 1, name: new RegExp(name, 'i') }).waitFor();
    assert.equal(new URL(page.url()).hash, `#${name}`);
    await eventually(() => fits(name));
    await shot(page, `empty-${label}-${name}`);
    if (i % 2) await page.goBack();
    else await page.locator('.shell-back').click();
    await settled(page);
  }

  // A day written in the Journal is what the Calendar shows.
  await page.goto(at('#calendar/2026-12'));
  await page.reload();
  const cell = page.locator('[data-date="2026-12-10"]').first();
  await cell.click();
  await page.getByRole('button', { name: 'Create journal' }).click();
  await page.waitForFunction(() => location.hash === '#journal/2026-12-10');
  const pnl = page.getByLabel('Realized P&L').first();
  await pnl.fill('350');
  await page.waitForSelector('.page-sheet[contenteditable="true"]');
  await page.getByRole('textbox', { name: 'Journal page' }).fill('Waited for the sweep.');
  await page.locator('.journal-day input[type=file]').first().setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PIXEL });
  // Left at once by the menu: what was just typed must not be lost.
  await page.locator('.shell-link[data-section="calendar"]').click();
  await cell.getByText('+$350').locator('visible=true').waitFor();
  await fits('calendar');

  // Two trades take over from the figure entered by hand.
  await page.evaluate(async () => {
    const { journals, trades } = await import('/js/data/store.js');
    const { id } = await journals.byDate('2026-12-10');
    await trades.create(id, { instrument: 'NQ', direction: 'long', pnlCents: 12050 });
    await trades.create(id, { instrument: 'ES', direction: 'short', pnlCents: -32050 });
  });
  await cell.getByText(/[-−]\$200/).locator('visible=true').waitFor();
  await page.reload();
  await cell.getByText(/[-−]\$200/).locator('visible=true').waitFor();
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
  await page.locator('.performance-figures').getByText(/[-−]\$200\.00/).first().waitFor(); // shown apart from them
  for (const part of ['.expenses-totals', '.expenses-history']) {
    assert.ok(!/200\.00/.test(await page.locator(part).innerText()), 'journal results leaked into the expenses');
  }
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

  assert.deepEqual(page.errors, []);
}

// Safari before 16.4 gives up on a whole file that has a lookbehind in it, and on everything importing it.
function readable(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) readable(file);
    else {
      const code = fs.readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '');
      assert.doesNotMatch(code, /\(\?<[=!]|\bstatic\s*\{/, `${file} cannot be read by Safari 15.4`);
    }
  }
}

const tests = {
  'Safari 15.4 can read every script': () => readable(path.join(ROOT, 'js')),

  'the policy in vercel.json allows the accounts of js/config.js': () => (
    assert.ok(HEADERS['Content-Security-Policy'].includes(ACCOUNTS))),

  'the whole way at 1440x900': () => walk([1440, 900]),
  'the whole way at 390x844': () => walk([390, 844]),

  async 'the page about privacy reads at every width, with the headers of the site and no script'() {
    for (const width of [320, 390, 1440]) {
      const page = await newPage({ size: [width, 800] });
      const wrong = [];
      page.on('console', (message) => wrong.push(message.text()));
      await page.goto(at('privacy.html'));
      const { over, scrolls, scripts } = await page.evaluate(() => {
        scrollTo(0, 400);
        return { over: document.documentElement.scrollWidth - innerWidth, scrolls: scrollY > 0, scripts: document.scripts.length };
      });
      assert.deepEqual([over <= 0, scrolls, scripts, wrong], [true, true, 0, []]);
      await page.evaluate(() => scrollTo(0, 0));
      await shot(page, `privacy-${width}`);
    }
  },

  async 'an address that leads nowhere gets a page that leads back, at any depth'() {
    expect(/404/);
    for (const size of [[320, 568], [1440, 900]]) {
      const page = await newPage({ size });
      // As Vercel does it: the same page, with 404 and the headers of the site.
      await page.route(/\/some\/where\/$/, async (route) => {
        const response = await route.fetch({ url: at('404.html') });
        await route.fulfill({ response, status: 404 });
      });
      await page.goto(at('some/where/'));
      await page.addStyleTag({ content: 'html { font-size: 200%; }' });
      await page.getByRole('heading', { level: 1, name: 'Nothing is written here' }).waitFor();
      const [over, colour] = await page.evaluate(() => {
        const main = document.querySelector('main');
        return [main.scrollWidth - main.clientWidth, getComputedStyle(main).backgroundColor];
      });
      assert.deepEqual([over, colour], [0, 'rgb(242, 236, 224)']); // styles.css was found from down there
      await shot(page, `nowhere-${size[0]}`);
      await page.getByRole('link', { name: 'Back to AEVUM' }).click();
      await page.waitForSelector('.scene.is-painted');
      assert.equal(page.url(), at());
      assert.deepEqual(page.errors.filter((text) => !text.includes('/some/where/')), []);
    }
  },

  async 'the preview of a link, the icons and the manifest are there and as large as they say'() {
    const page = await newPage();
    await page.goto(at());
    const head = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('meta[property], meta[name]')]
      .map((meta) => [meta.getAttribute('property') ?? meta.name, meta.content])));
    const size = (src) => page.evaluate(async (from) => {
      const image = new Image();
      image.src = from;
      await image.decode();
      return `${image.naturalWidth}x${image.naturalHeight}`;
    }, src);

    const picture = new URL(head['og:image']); // others fetch it, so its address has to be whole
    assert.equal(picture.origin, new URL(head['og:url']).origin);
    assert.equal(await size(picture.pathname), `${head['og:image:width']}x${head['og:image:height']}`);
    assert.ok(fs.statSync(path.join(ROOT, picture.pathname)).size < 150000, 'the preview is too heavy');

    // Asked of the browser, so that the policy has its say too.
    const session = await page.context().newCDPSession(page);
    const { url, errors, data } = await session.send('Page.getAppManifest');
    assert.equal(url, at('manifest.webmanifest'));
    assert.deepEqual(errors, []);
    const manifest = JSON.parse(data);
    assert.equal(manifest.theme_color, head['theme-color']);
    for (const { src, sizes } of manifest.icons) assert.equal(await size(src), sizes);
    assert.equal(await size(await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')), '180x180');
    assert.match(fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8'), /^User-agent: \*\nAllow: \/\n$/);
  },
};

run(tests);
