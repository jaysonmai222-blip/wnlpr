// Trading performance on the Expenses page in a real browser: node tests/performance.test.cjs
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

const NOW = new Date('2026-12-31T12:00:00');

async function open({ size = [1440, 900], now = NOW, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce', ...options });
  contexts.push(context);
  return visit(context, now);
}

async function visit(context, now = NOW) {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.clock.setFixedTime(now);
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error'
    && !message.location().url.endsWith('/favicon.ico') && errors.push(`${message.text()} ${message.location().url}`));
  await page.goto(`${address}#expenses`);
  await page.waitForSelector('.expenses-account:not([hidden])');
  return page;
}

// days: [date, P&L typed for the day or null, [fields of a trade, ...]]
const seed = (page, days) => page.evaluate(async (list) => {
  const { journals, trades } = await import('/js/data/store.js');
  for (const [date, pnlCents, deals = []] of list) {
    const { id } = await journals.create({ date, pnlCents });
    for (const fields of deals) await trades.create(id, fields);
  }
}, days);

const figures = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.performance-figures > div')]
  .map((node) => [node.querySelector('dt').textContent, node.querySelector('dd').textContent])));
const shows = (page, name, value) => page.waitForFunction(([label, text]) => [...document.querySelectorAll('.performance-figures > div')]
  .some((node) => node.querySelector('dt').textContent === label && node.querySelector('dd').textContent === text), [name, value]);
const choose = (page, range) => page.click(`[data-range="${range}"]`);
const curve = (page) => page.locator('.performance-curve');

const SAMPLE = [
  ['2025-12-30', 100000], // typed for the whole day
  ['2026-02-02', 999900, [ // its trades count, not what was typed as well
    { pnlCents: 20000, r: '2' }, { pnlCents: -10000, entry: '100', stop: '90', exit: '90' }]],
  ['2026-11-20', null, [{ pnlCents: 0, r: '3', hypothetical: 'It went on to 5R' }]],
  ['2026-12-10', null, [{ pnlCents: 30000, r: '4' }, { pnlCents: null, r: '9' }]],
  ['2026-12-28', null, [{ pnlCents: -5000 }, { pnlCents: -10000, r: '1' }]],
  ['2026-12-29', null],
];

const tests = {
  async 'what a trade returned is told from its realized result'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const { realizedR } = await import('/js/data/results.js');
      const prices = { entry: '100', stop: '90', exit: '125', direction: 'long' };
      return [
        { pnlCents: null, r: '2' }, { pnlCents: 500, r: '' }, { pnlCents: 500, r: '2.5' }, { pnlCents: 500, r: '', ...prices },
        { pnlCents: 0, r: '4' }, { pnlCents: 0, r: '', ...prices }, { pnlCents: 0, r: '', ...prices, stop: '100', exit: '100' }, { pnlCents: 0, r: '' },
        { pnlCents: -500, r: '2' }, { pnlCents: 500, r: '-1', ...prices }, { pnlCents: 500, r: '', ...prices, stop: '100' },
        { pnlCents: -500, r: '-1' },
      ].map((trade) => { const { r, why } = realizedR(trade); return why ?? r; });
    });
    assert.deepEqual(got, ['unfinished', 'riskless', 2.5, 2.5, 0, 0, 0, 0, 'contradictory', 2.5, 'riskless', -1]);
  },

  async 'four trades of +2R, −1R and two at $0 are +0.25R on average'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const { dayResult, performance } = await import('/js/data/results.js');
      const trades = [{ pnlCents: 200, r: '2' }, { pnlCents: -100, r: '-1' }, { pnlCents: 0 },
        { pnlCents: 0, direction: 'long', entry: '100', stop: '100', exit: '100' }];
      const all = performance([{ date: '2026-12-01', trades, result: dayResult({}, trades) }]);
      return [all.averageR, all.rewardToRisk, all.measured, all.leftOut];
    });
    assert.deepEqual(got, [0.25, 2, 4, { unfinished: 0, riskless: 0, contradictory: 0 }]);
  },

  async 'what is doubtful about an R is told, without false alarms'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const { doubtR } = await import('/js/data/results.js');
      const prices = { entry: '100', stop: '90', exit: '105' }; // 0.5R
      return [
        { pnlCents: 500, r: '3', ...prices }, { pnlCents: 500, r: '0.55', ...prices }, { pnlCents: 500, r: '0.56', ...prices },
        { pnlCents: null, r: '3', ...prices }, { pnlCents: 0, r: '3', ...prices }, { pnlCents: 500, r: '', ...prices },
        { pnlCents: 500, r: '3', ...prices, exit: '' }, { pnlCents: 500, r: '3', ...prices, stop: '100' },
        { pnlCents: 500, r: '3', ...prices, stop: '102' }, // a stop moved past the entry, direction not given
        { pnlCents: -500, r: '2' }, { pnlCents: 500, r: '-1', ...prices }, { pnlCents: -500, r: '', ...prices },
        { pnlCents: null, r: '-2' }, { pnlCents: -500, r: '0' },
      ].map((trade) => { const found = doubtR(trade); return found && [found.why, found.worked, found.r]; });
    });
    assert.deepEqual(got, [
      ['different', 0.5, 3], null, ['different', 0.5, 0.56], ['different', 0.5, 3], null, null, null, null, null,
      ['contradictory', null, null], ['contradictory', 0.5, 0.5], ['contradictory', 0.5, null], null, null,
    ]);
  },

  async 'a P&L typed for the day stands until every trade has one'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const { dayResult } = await import('/js/data/results.js');
      return [[50000, []], [50000, [null]], [50000, [10000, -3000, null]], [50000, [10000, -3000]], [50000, [100, -100]],
        [0, [700, null]], [null, [10000, null]], [null, [100, -100, null]], [null, [null]], [null, []]].map(([pnlCents, deals]) => {
        const day = dayResult({ pnlCents }, deals.map((cents) => ({ pnlCents: cents })));
        return [day.pnlCents, day.source, day.tradeCount, day.wins, day.losses, day.unrecorded];
      });
    });
    assert.deepEqual(got, [
      [50000, 'manual', 0, 0, 0, 0], [50000, 'manual', 1, 0, 0, 1], [50000, 'manual', 3, 1, 1, 1], [7000, 'trades', 2, 1, 1, 0],
      [0, 'trades', 2, 1, 1, 0], [0, 'manual', 2, 1, 0, 1], [10000, 'trades', 2, 1, 0, 1], [null, 'trades', 3, 1, 1, 1],
      [null, null, 1, 0, 0, 1], [null, null, 0, 0, 0, 0],
    ]);
  },

  async 'later days do not count yet, and what has no P&L is said'() {
    const page = await open();
    await seed(page, [
      ['2026-11-01', null, [{ pnlCents: 10000 }, {}]], ['2026-12-20', 50000, [{ pnlCents: 10000 }, {}]], ['2026-12-30', null],
      ['2026-12-31', null, [{ pnlCents: -5000, r: '-1' }]], // today
      ['2027-01-01', null, [{ pnlCents: 900000, r: '9' }]], ['2027-01-04', 100], ['2027-01-05', null], // the last holds nothing
    ]);
    await page.evaluate(async () => (await import('/js/data/store.js')).settings.update({ startingBalanceCents: 1000000 }));
    await shows(page, 'Equity from trading', '$10,550.00'); // 10,000 + 100 + 500 - 50
    const gaps = page.locator('.performance-left').first();
    assert.deepEqual([(await figures(page))['Net P&L'], (await figures(page))['Average R per trade'], await gaps.textContent()], ['+$550.00', '−1.00R',
      'Net P&L, equity and return: 1 journal without P&L left out, 2 trades without P&L. 2 journals dated after today left out.']);
    await choose(page, '30D'); // from December 2
    assert.deepEqual([await figures(page).then((all) => [all['Starting balance'], all['Net P&L'], all['Equity from trading'], all.Return]), await gaps.textContent()],
      [['$10,100.00', '+$450.00', '$10,550.00', '+4.46%'], // 450 / 10,100
        'Net P&L, equity and return: 1 journal without P&L left out, 1 trade without P&L.'
        + ' Before this period, and so in the equity: 1 trade without P&L. 2 journals dated after today left out.']);
  },

  async 'without a balance the curve is the P&L from $0, and with one it is the equity'() {
    const page = await open();
    await seed(page, SAMPLE);
    await shows(page, 'Net P&L', '+$1,250.00');
    const course = () => page.evaluate(() => [
      document.querySelector('.performance-caption').innerText.replace(/\s+/g, ' '),
      document.querySelector('.performance-curve').getAttribute('aria-label'),
      document.querySelector('.performance-curve').getAttribute('aria-valuetext'),
      [...document.querySelectorAll('.performance-label[text-anchor=end][dy]')].map((node) => node.textContent),
    ]);
    assert.deepEqual(await course(), ['Cumulative P&L starting at $0', 'Cumulative P&L, day by day',
      'Dec 28, 2026: Cumulative P&L +$1,250.00, that day −$150.00', ['$0', '+$500', '+$1k', '+$1.5k']]);
    await page.evaluate(async () => (await import('/js/data/store.js')).settings.update({ startingBalanceCents: 1000000 }));
    await shows(page, 'Equity from trading', '$11,250.00');
    assert.deepEqual(await course(), ['Equity from trading starting at $10,000.00', 'Equity from trading, day by day',
      'Dec 28, 2026: Equity from trading $11,250.00, that day −$150.00', ['$10k', '$10.5k', '$11k', '$11.5k']]);
    await choose(page, '30D'); // 11,100, then +300 and -150
    assert.deepEqual(await course(), ['Equity from trading starting at $11,100.00', 'Equity from trading, day by day',
      'Dec 28, 2026: Equity from trading $11,250.00, that day −$150.00', ['$11.1k', '$11.2k', '$11.3k', '$11.4k']]);
    await curve(page).focus();
    await page.keyboard.press('Home');
    assert.deepEqual(await page.locator('.performance-tip > *').allTextContents(), ['Dec 10, 2026', 'Equity from trading', '$11,400.00', '+$300.00 that day']);
  },

  async 'over New Year the dates are days, or months when it is long'() {
    for (const size of [[1440, 900], [390, 844]]) {
      const page = await open({ size, now: new Date('2027-01-04T12:00:00') });
      await seed(page, [['2025-11-03', 100], ['2026-12-07', 100], ['2026-12-29', 100], ['2027-01-04', 100]]);
      await shows(page, 'Net P&L', '+$4.00');
      const dates = async (range) => {
        await choose(page, range);
        await page.waitForSelector('.performance-label', { state: 'attached' });
        return page.evaluate(() => {
          const all = [...document.querySelectorAll('.performance-label:not([dy])')];
          const boxes = all.map((node) => node.getBoundingClientRect());
          return { text: all.map((node) => node.textContent), clash: boxes.some((box, i) => i && box.left < boxes[i - 1].right + 4) };
        });
      };
      const wide = size[0] > 600;
      for (const [range, pattern, first, last] of [['7D', /^(Dec|Jan) \d{1,2}$/, 'Dec 28', 'Jan 4'],
        ['30D', /^(Dec|Jan) \d{1,2}$/, 'Dec 6', 'Jan 4'], ['All', /^[A-Z][a-z]{2} \d{4}$/, 'Nov 2025', 'Jan 2027']]) {
        const { text, clash } = await dates(range);
        assert.deepEqual([text[0], text.at(-1), clash, new Set(text).size], [first, last, false, text.length], `${range} at ${size[0]}`);
        assert.ok(text.every((each) => pattern.test(each)) && text.length >= (wide ? 6 : 3), `${range} at ${size[0]}: ${text}`);
      }
    }
  },

  async 'the figures and the curve follow the Journal, each day once'() {
    const page = await open();
    assert.match(await page.textContent('.performance'), /No trading results yet/);
    await seed(page, SAMPLE);
    await shows(page, 'Net P&L', '+$1,250.00');
    assert.deepEqual(await figures(page), {
      'Starting balance': 'Not set', 'Equity from trading': '–', 'Net P&L': '+$1,250.00', Return: '–',
      'Average R:R': '1 : 3.00', 'Average R per trade': '+1.25R', // 2, -1, 0, 4
    });
    assert.equal(await page.textContent('.performance-left:last-child'), 'Left out of the R figures: 1 without a P&L,'
      + ' 1 without an R or a stop to work it out from, 1 whose R says the opposite of the P&L.');
    assert.deepEqual(await page.locator('.expenses-totals dd').allTextContents(), ['$0.00', '$0.00', '$0.00']);
    const same = await page.evaluate(async () => {
      const [{ journals }, { performance, summarise }] = [await import('/js/data/store.js'), await import('/js/data/results.js')];
      const days = await journals.list({ trades: true });
      const { points, netCents } = performance(days);
      return [points.map((point) => [point.date, point.totalCents]), netCents === summarise(days).pnlCents];
    });
    assert.deepEqual(same, [[['2025-12-30', 100000], ['2026-02-02', 110000], ['2026-11-20', 110000], ['2026-12-10', 140000], ['2026-12-28', 125000]], true]);
  },

  async 'the starting balance gives equity and return, and is kept'() {
    const page = await open();
    await seed(page, SAMPLE);
    await page.getByRole('button', { name: 'Set starting balance' }).click();
    for (const wrong of ['-5', '0', 'abc']) {
      await page.fill('dialog input', wrong);
      await page.click('dialog [type=submit]');
      await page.waitForSelector('dialog .ui-error:not(:empty)');
    }
    await page.fill('dialog input', '10,000');
    await page.click('dialog [type=submit]');
    await shows(page, 'Equity from trading', '$11,250.00');
    assert.equal((await figures(page)).Return, '+12.5%');

    // Income and expenses are payments, not results.
    await page.evaluate(async () => {
      const { transactions } = await import('/js/data/store.js');
      await transactions.create({ type: 'income', amountCents: 777, date: '2026-12-30', category: 'Prop firm payouts' });
    });
    await page.waitForSelector('.expenses-row');
    await page.reload();
    await shows(page, 'Equity from trading', '$11,250.00');

    // Each range: from, what there was before it, and what came in it.
    for (const [range, start, net, share, r] of [
      ['7D', '$11,400.00', '−$150.00', '−1.32%', '–'], ['30D', '$11,100.00', '+$150.00', '+1.35%', '+4.00R'],
      ['90D', '$11,100.00', '+$150.00', '+1.35%', '+2.00R'], ['YTD', '$11,000.00', '+$250.00', '+2.27%', '+1.25R'],
      ['All', '$10,000.00', '+$1,250.00', '+12.5%', '+1.25R'],
    ]) {
      await choose(page, range);
      const now = await figures(page);
      assert.deepEqual([now['Starting balance'], now['Net P&L'], now.Return, now['Average R per trade'], now['Equity from trading']],
        [start, net, share, r, '$11,250.00'], range);
      assert.equal(await page.getAttribute(`[data-range="${range}"]`, 'aria-pressed'), 'true');
    }
    await page.getByRole('button', { name: 'Edit starting balance' }).click();
    assert.equal(await page.inputValue('dialog input'), '10000');
    await page.fill('dialog input', '');
    await page.click('dialog [type=submit]');
    await shows(page, 'Starting balance', 'Not set');
  },

  async 'adding, editing and deleting a trade change it at once, also from another tab'() {
    const page = await open();
    const other = await visit(page.context());
    await seed(other, [['2026-12-01', null, [{ pnlCents: 10000, r: '1' }]]]);
    await shows(page, 'Net P&L', '+$100.00');
    const change = (work) => other.evaluate(`(async () => {
      const { journals, trades, backtestBook } = await import('/js/data/store.js');
      const { id } = await journals.byDate('2026-12-01');
      const [first, second] = await trades.list(id);
      ${work}
    })()`);
    await change("await trades.create(id, { pnlCents: -5000, r: '-0.5' });");
    await shows(page, 'Net P&L', '+$50.00');
    await shows(page, 'Average R:R', '1 : 2.00');
    await change("await trades.update(second.id, { pnlCents: 0 });");
    await shows(page, 'Net P&L', '+$100.00');
    await shows(page, 'Average R per trade', '+0.50R');
    await change('await trades.remove(first.id);');
    await shows(page, 'Net P&L', '$0.00');
    await change("const test = await backtestBook.journals.create({ pnlCents: 1 }); await backtestBook.trades.create(test.id, { pnlCents: 900000, r: '9' }); await journals.update(id, { notes: 'x' });");
    await page.waitForTimeout(200);
    assert.equal((await figures(page))['Net P&L'], '$0.00');
    await change('await journals.remove(id);');
    await page.waitForFunction(() => /No trading results yet/.test([...document.querySelectorAll('.performance > :not([hidden])')].map((node) => node.textContent).join()));
  },

  async 'the curve is read with the mouse and with the keyboard'() {
    const page = await open();
    await seed(page, SAMPLE);
    await shows(page, 'Net P&L', '+$1,250.00');
    await page.waitForSelector('.performance-ink[d]', { state: 'attached' });
    await curve(page).scrollIntoViewIfNeeded();
    let box = await curve(page).boundingBox();
    const tip = page.locator('.performance-tip');
    assert.equal(await tip.isVisible(), false);
    await curve(page).hover({ position: { x: box.width - 12, y: 40 } }); // waits until the page can be used
    assert.deepEqual(await tip.locator('> *').allTextContents(), ['Dec 28, 2026', 'Cumulative P&L', '+$1,250.00', '−$150.00 that day']);
    box = await curve(page).boundingBox(); // it may have been scrolled
    await page.mouse.move(box.x + 60, box.y + 40);
    assert.deepEqual(await tip.locator('> *').allTextContents(), ['Dec 30, 2025', 'Cumulative P&L', '+$1,000.00', '+$1,000.00 that day']);
    await page.mouse.move(box.x, box.y - 40);
    assert.equal(await tip.isVisible(), false);
    await curve(page).focus();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await curve(page).getAttribute('aria-valuetext'), 'Dec 10, 2026: Cumulative P&L +$1,400.00, that day +$300.00');
    assert.equal(await tip.isVisible(), true);
  },

  async 'a range without results says so'() {
    const page = await open();
    await seed(page, [['2026-03-01', 5000]]);
    await shows(page, 'Net P&L', '+$50.00');
    await choose(page, '7D');
    assert.equal((await figures(page))['Net P&L'], 'Nothing recorded');
    assert.equal(await curve(page).isVisible(), false);
    assert.equal(await page.locator('.performance-nothing').isVisible(), true);
    await choose(page, 'All');
    assert.equal(await curve(page).isVisible(), true);
  },

  async 'it fits every width, with room for a finger'() {
    const page = await open();
    await seed(page, [...SAMPLE, ['2026-12-30', 123456789012]]);
    await shows(page, 'Net P&L', '+$1,234,569,140.12');
    await page.evaluate(async () => (await import('/js/data/store.js')).settings.update({ startingBalanceCents: 123456789012 }));
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForFunction(() => document.querySelector('.performance-plot').viewBox.baseVal.width === document.querySelector('.performance-curve').clientWidth);
      assert.deepEqual(await page.evaluate(() => {
        const sheet = document.querySelector('.shell-sheet');
        const plot = document.querySelector('.performance-plot').getBoundingClientRect();
        const labels = [...document.querySelectorAll('.performance-label')].map((node) => node.getBoundingClientRect());
        const small = [...document.querySelectorAll('.performance .ui-button')].map((node) => node.getBoundingClientRect())
          .filter((box) => box.width < 43.9 || box.height < 43.9).length;
        const clash = labels.some((a, i) => labels.some((b, j) => i < j && a.left < b.right && b.left < a.right && a.top + 3 < b.bottom && b.top + 3 < a.bottom));
        return [sheet.scrollWidth - sheet.clientWidth, labels.filter((box) => box.left < plot.left - 1 || box.right > plot.right + 1).length, small, clash];
      }), [0, 0, 0, false], `at ${width}`);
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
