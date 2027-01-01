// The calendar page in a real browser: node tests/calendar.test.cjs
// The journal page is a stand-in.

const assert = require('node:assert/strict');
const { at, newContext, script, run } = require('./helpers/web.cjs');

const NOW = new Date(2026, 11, 15, 12);
const TENTH = '2026-12-10';

const JOURNAL = `export function createSection({ body, detail }) {
  const title = document.createElement('h1');
  title.textContent = 'journal:' + detail;
  body.append(title);
  return { update(next) { title.textContent = 'journal:' + next; }, destroy() {} };
}`;

/** now: when the page thinks it is; its timers stand under page.clock too. null for the tests' own day. */
async function context(size, now = NOW) {
  const made = await newContext({ size, now: null });
  await made.route('**/js/sections/journal.js*', script(JOURNAL));
  if (now) await made.clock.install({ time: now });
  return made;
}

/** A page with the store at hand; days: { date: [cents or null of each trade] }. */
async function tab(made, days = {}, where = 'blank') {
  const page = await made.newPage();
  await page.goto(at(where));
  await page.evaluate(async (all) => {
    window.store = await import('/js/data/store.js');
    for (const [date, cents] of Object.entries(all)) {
      const { id } = await store.journals.create({ date });
      for (const pnlCents of cents) await store.trades.create(id, { pnlCents });
    }
  }, days);
  return page;
}

async function calendar(made, detail = '') {
  const page = await tab(made, {}, `#calendar${detail && `/${detail}`}`);
  await page.waitForSelector('.calendar-day');
  // On arrival the page as a whole takes the focus; only then is it the test's to move.
  await page.waitForFunction(() => document.activeElement.matches('.shell-main'));
  return page;
}

async function open(days, detail, size) {
  const made = await context(size);
  const other = await tab(made, days);
  return { made, other, page: await calendar(made, detail) };
}

const cell = (page, date) => page.locator(`[data-date="${date}"]`);
const shows = (page, date, status) => page.waitForSelector(`[data-date="${date}"][data-status="${status}"]`);
const label = (page, date) => cell(page, date).getAttribute('aria-label');
const month = (page, name) => page.waitForFunction((text) => document.querySelector('.calendar-month')?.textContent === text, name);
const value = (page, part, name) => page.locator(`.calendar-${part} .is-${name} .calendar-value`).textContent();
const note = (page, part, name) => page.locator(`.calendar-${part} .is-${name} .calendar-note`).textContent();
const journal = (page, date) => page.waitForFunction((text) => document.querySelector('.shell-main h1')?.textContent === text, `journal:${date}`);

const tests = {
  async 'the tenth of December follows its journal, live and across tabs'() {
    const { other, page } = await open({});
    assert.match(await label(page, TENTH), /Thursday, December 10, 2026, no journal/);
    const mark = await cell(page, TENTH).elementHandle();
    await cell(page, TENTH).focus();
    const wash = () => cell(page, TENTH).evaluate(async (node) => {
      node.getAnimations().forEach((animation) => animation.finish());
      return getComputedStyle(node).backgroundColor;
    });
    const grey = await wash();

    await other.evaluate(async (date) => {
      const { id } = await store.journals.create({ date });
      window.journal = id;
      window.trade = (await store.trades.create(id, {})).id;
    }, TENTH);
    await page.waitForFunction((date) => /1 trade/.test(document.querySelector(`[data-date="${date}"]`).ariaLabel), TENTH);
    assert.match(await label(page, TENTH), /journal, P&L not recorded, 1 trade, 1 trade without P&L$/);
    assert.equal(await wash(), grey);
    assert.doesNotMatch(await cell(page, TENTH).textContent(), /\$/);
    assert.equal(await value(page, 'overview', 'pnl'), 'Nothing recorded');
    assert.equal(await value(page, 'overview', 'neutral'), '0');

    const set = (pnlCents) => other.evaluate((cents) => store.trades.update(trade, { pnlCents: cents }), pnlCents);
    await set(35000);
    await shows(page, TENTH, 'win');
    assert.equal(await cell(page, TENTH).locator('.calendar-result .calendar-full').innerText(), '+$350.00');
    const green = await wash();
    await set(-20000);
    await shows(page, TENTH, 'loss');
    assert.match(await label(page, TENTH), /loss, −\$200\.00/);
    const red = await wash();
    assert.equal(new Set([grey, green, red]).size, 3);
    await set(0);
    await shows(page, TENTH, 'neutral');
    assert.equal(await cell(page, TENTH).locator('.calendar-result .calendar-full').innerText(), '$0.00');
    assert.equal(await wash(), grey);
    assert.equal(await value(page, 'overview', 'neutral'), '1');

    await other.evaluate(async () => {
      await store.trades.create(journal, { pnlCents: 60000 });
      await store.trades.create(journal, { pnlCents: -12550 });
    });
    await page.waitForFunction((date) => /gain, \+\$474\.50, 3 trades/.test(document.querySelector(`[data-date="${date}"]`).ariaLabel), TENTH);
    assert.equal(await cell(page, TENTH).locator('.calendar-count .calendar-full').innerText(), '3 trades');

    // The same element throughout, still with the focus.
    assert.ok(await mark.evaluate((node) => node.isConnected && node === document.activeElement));
    await other.evaluate(() => store.journals.remove(journal));
    await shows(page, TENTH, 'none');
    assert.equal(await cell(page, TENTH).innerText(), '10');
  },

  async 'every month starts under the right weekday'() {
    const page = await calendar(await context(), '2026-02');
    const known = { '2026-02': [0, 28, 4], '2026-08': [6, 31, 6], '2028-02': [2, 29, 5], '2026-12': [2, 31, 5], '2027-01': [5, 31, 6] };
    for (const [name, [lead, length, weeks]] of Object.entries(known)) {
      await page.evaluate((to) => { location.hash = `#calendar/${to}`; }, name);
      await page.waitForSelector(`[data-date="${name}-01"]`);
      const got = await page.evaluate(() => [
        document.querySelector('.calendar-day').closest('td').cellIndex,
        document.querySelectorAll('.calendar-day').length,
        document.querySelectorAll('tbody tr').length,
        [...document.querySelectorAll('tbody tr')].every((row) => row.cells.length === 8),
      ]);
      assert.deepEqual(got, [lead, length, weeks, true], name);
    }
    assert.equal(await page.locator('thead th').first().getAttribute('aria-label'), 'Sunday');
  },

  async 'previous, next, Today and Back, over the end of a year'() {
    const page = await calendar(await context());
    await month(page, 'December 2026');
    assert.equal(await page.locator('.calendar-today').isVisible(), false);
    await page.getByRole('button', { name: 'Next month, January 2027' }).click();
    await month(page, 'January 2027');
    assert.match(page.url(), /#calendar\/2027-01$/);
    await page.getByRole('button', { name: /Previous month/ }).click();
    await month(page, 'December 2026');
    await page.goBack();
    await month(page, 'January 2027');
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await month(page, 'December 2026');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.date), '2026-12-15');
    await page.evaluate(() => { location.hash = '#calendar/2026-13'; });
    await month(page, 'December 2026');
  },

  async 'today is ringed, and the ring moves at midnight'() {
    const made = await context(undefined, new Date(2026, 11, 31, 23, 59));
    const page = await calendar(made);
    const ringed = () => page.evaluate(() => [...document.querySelectorAll('[aria-current="date"]')]
      .map((node) => [node.dataset.date, node.querySelectorAll('.calendar-ring path').length]));
    assert.deepEqual(await ringed(), [['2026-12-31', 1]]);
    await made.clock.fastForward(120000);
    await month(page, 'January 2027');
    assert.deepEqual(await ringed(), [['2027-01-01', 1]]);
  },

  async 'the arrow keys walk the days, into the next month too'() {
    const page = await calendar(await context());
    assert.equal(await page.locator('.calendar-day[tabindex="0"]').count(), 1);
    await cell(page, '2026-12-15').focus();
    const at = async (key, date) => {
      await page.keyboard.press(key);
      await page.waitForFunction((wanted) => document.activeElement.dataset.date === wanted, date);
    };
    await at('ArrowRight', '2026-12-16');
    await at('ArrowUp', '2026-12-09');
    await at('Home', '2026-12-06');
    await at('End', '2026-12-12');
    await at('ArrowDown', '2026-12-19');
    await at('PageDown', '2027-01-19');
    await at('PageUp', '2026-12-19');
    await at('ArrowDown', '2026-12-26');
    await at('ArrowDown', '2027-01-02');
    await at('ArrowLeft', '2027-01-01');
    await at('ArrowLeft', '2026-12-31');
  },

  async 'the chosen period is still chosen after a look at a day'() {
    const { page } = await open({ [TENTH]: [1000], '2026-11-02': [500] }, '2026-12');
    const pressed = () => page.locator('[data-period][aria-pressed="true"]').evaluateAll((all) => all.map((node) => node.dataset.period));
    const look = async () => {
      await cell(page, TENTH).click();
      await journal(page, TENTH);
      await page.goBack();
      await shows(page, TENTH, 'win');
    };
    await page.click('[data-period="month"]');
    await look();
    assert.deepEqual(await pressed(), ['month']);
    assert.equal(await value(page, 'period', 'pnl'), '+$10.00');
    await page.getByLabel('From').fill('2026-11-01');
    await page.getByLabel('To', { exact: true }).fill('2026-11-30');
    await look();
    assert.deepEqual(await pressed(), []);
    assert.deepEqual([await page.getByLabel('From', { exact: true }).inputValue(), await page.getByLabel('To', { exact: true }).inputValue()], ['2026-11-01', '2026-11-30']);
    assert.equal(await value(page, 'period', 'pnl'), '+$5.00');
  },

  async 'the month and the period add up, break-evens left out'() {
    const { page } = await open({
      '2026-12-01': [10000, 5000, 0], '2026-12-02': [-4000], '2026-12-03': [0], '2026-12-04': [null],
      '2026-11-20': [20000], '2026-01-05': [-1000], '2025-06-01': [700],
    });
    const sums = (part, names) => Promise.all(names.map((name) => value(page, part, name)));
    assert.deepEqual(await sums('overview', ['pnl', 'rate', 'trades', 'winning', 'losing', 'neutral']),
      ['+$110.00', '66.7%', '6', '1', '1', '1']);
    assert.equal(await note(page, 'overview', 'rate'), 'won 2 of 3 decided trades, break-even left out');
    assert.equal(await page.locator('.calendar-overview .is-rate dt').innerText(), 'Trade win rate');

    const period = () => sums('period', ['pnl', 'rate', 'trades']);
    const press = (name) => page.getByRole('button', { name, exact: true }).click();
    await press('This month');
    assert.deepEqual(await period(), ['+$110.00', '66.7%', '6']);
    await press('Last 3 months');
    assert.deepEqual(await period(), ['+$310.00', '75%', '7']);
    assert.equal(await page.getByLabel('From').inputValue(), '2026-10-01');
    await press('This year');
    assert.deepEqual(await period(), ['+$300.00', '60%', '8']);
    await press('All time');
    assert.deepEqual(await period(), ['+$307.00', '66.7%', '9']);

    await page.getByLabel('From').fill('2026-12-02');
    await page.getByLabel('To', { exact: true }).fill('2026-12-01');
    await page.clock.runFor(500);
    assert.match(await page.locator('.calendar-period .ui-error').last().innerText(), /must not be before/);
    assert.deepEqual(await period(), ['–', '–', '–']);
    await page.getByLabel('To', { exact: true }).fill('2026-12-02');
    await page.clock.runFor(500);
    assert.deepEqual(await period(), ['−$40.00', '0%', '1']);
    assert.equal(await page.locator('[data-period][aria-pressed="true"]').count(), 0);
  },

  async 'trades without a P&L are marked on their day and counted in both sums'() {
    const { other, page } = await open({
      '2026-12-01': [10000, null], '2026-12-02': [5000], '2026-12-03': [null, null], '2026-11-20': [null],
    });
    const marked = () => page.locator('.calendar-open').evaluateAll((all) => all.map((node) => node.closest('button').dataset.date));
    assert.deepEqual(await marked(), ['2026-12-01', '2026-12-03']);
    assert.match(await label(page, '2026-12-01'), /gain, \+\$100\.00, 2 trades, 1 trade without P&L$/);
    assert.match(await label(page, '2026-12-02'), /gain, \+\$50\.00, 1 trade$/);
    assert.equal(await value(page, 'overview', 'pnl'), '+$150.00'); // which figure counts has not changed
    assert.equal(await note(page, 'overview', 'pnl'), '1 journal without P&L left out, 3 trades without P&L');
    await page.getByRole('button', { name: 'Last 3 months' }).click();
    assert.equal(await note(page, 'period', 'pnl'), '2 journals without P&L left out, 4 trades without P&L');

    // A figure entered by hand stands, and its trades are still said to be unfinished.
    await other.evaluate(async () => store.journals.update((await store.journals.byDate('2026-12-03')).id, { pnlCents: 700 }));
    await shows(page, '2026-12-03', 'win');
    assert.match(await label(page, '2026-12-03'), /gain, \+\$7\.00, 2 trades, 2 trades without P&L$/);
    assert.equal(await note(page, 'overview', 'pnl'), '3 trades without P&L');

    await other.evaluate(async () => {
      for (const { id } of await store.journals.list()) {
        for (const trade of await store.trades.list(id)) await store.trades.update(trade.id, { pnlCents: 100 });
      }
    });
    await page.waitForFunction(() => !document.querySelector('.calendar-open'));
    assert.equal(await page.locator('.calendar-overview .is-pnl .calendar-note').isVisible(), false);
  },

  async 'a week adds up all its days, whichever month they are in, and opens below with its entries'() {
    const { other, page } = await open({
      '2026-11-30': [20000], '2026-12-01': [10000, -4000], '2026-12-04': [null], // one week, two months
      '2026-12-07': [0], '2026-12-14': [-5000, null], '2026-12-22': [null, null],
    }, '2026-12');
    const weeks = () => page.locator('tbody .calendar-week').evaluateAll((all) => all.map((cell) => (
      [...cell.querySelectorAll('.calendar-sum:not([hidden]) > span')].filter((node) => node.textContent).map((node) => node.textContent))));
    const split = ['Nov 29 – Dec 5', '+$260.00', '4 trades, 3 days', '1 journal, 1 trade without P&L'];
    assert.deepEqual(await weeks(), [split,
      ['Week', '$0.00', '1 trade, 1 day'],
      ['Week, so far', '−$50.00', '2 trades, 1 day', '1 trade without P&L'],
      ['Week, so far', '2 trades, 1 day', '1 journal, 2 trades without P&L'],
      []]);
    assert.equal(await value(page, 'overview', 'pnl'), '+$10.00'); // the month is only its own
    assert.ok(await page.locator('.calendar-whole').isVisible());
    assert.equal(await page.locator('.calendar-sum').first().getAttribute('aria-label'),
      `Week of Nov 29, 2026 to Dec 5, 2026, ${split.slice(1).join(', ')}`);

    await page.locator('.calendar-sum').first().press('Enter');
    assert.deepEqual([await page.getByLabel('From', { exact: true }).inputValue(), await page.getByLabel('To', { exact: true }).inputValue()], ['2026-11-29', '2026-12-05']);
    assert.equal(await value(page, 'period', 'pnl'), '+$260.00');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'calendar-period');
    const entries = () => page.locator('.calendar-entry').evaluateAll((all) => all.map((node) => node.ariaLabel));
    assert.deepEqual(await entries(), ['Mon, Nov 30, +$200.00, 1 trade', 'Tue, Dec 1, +$60.00, 2 trades',
      'Fri, Dec 4, P&L not recorded, 1 trade, 1 trade without P&L']);
    await page.locator('.calendar-entry').first().click();
    await journal(page, '2026-11-30');
    await page.goBack();
    await page.locator('.calendar-entry').first().waitFor();

    await other.evaluate(async () => store.journals.remove((await store.journals.byDate('2026-12-07')).id));
    await page.waitForFunction(() => document.querySelectorAll('.calendar-sum')[1].hidden);
    await page.click('[data-period="year"]');
    assert.equal(await page.locator('.calendar-entries').isVisible(), false);

    // The same week seen from the other month; the days keep their place where the week is a line below.
    await page.evaluate(() => { location.hash = '#calendar/2026-11'; });
    await month(page, 'November 2026');
    assert.deepEqual((await weeks()).at(-1), split);
    await page.setViewportSize({ width: 390, height: 844 });
    const [day, week] = await Promise.all([cell(page, '2026-11-30'), page.locator('.calendar-sum').last()].map((one) => one.boundingBox()));
    assert.ok(week.y >= day.y + day.height - 1 && week.width > 300 && week.height >= 40, JSON.stringify([day, week]));
  },

  async 'nothing recorded is said, not counted'() {
    const page = await calendar(await context());
    assert.equal(await value(page, 'overview', 'pnl'), 'Nothing recorded');
    assert.equal(await value(page, 'overview', 'rate'), '–');
    assert.ok(await page.getByText('No journals yet.').isVisible());
    assert.equal(await page.locator('.calendar-period').isVisible(), false);
  },

  async 'a day with a journal opens it, and Back returns'() {
    const { page } = await open({ [TENTH]: [100] });
    await cell(page, TENTH).click();
    await journal(page, TENTH);
    await page.goBack();
    await shows(page, TENTH, 'win');
  },

  async 'a day without one offers to create it'() {
    const { other, page } = await open({});
    await cell(page, '2026-12-24').click();
    await page.getByRole('dialog', { name: 'Thursday, December 24, 2026' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('dialog').count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.date), '2026-12-24');
    await cell(page, '2026-12-24').click();
    await page.getByRole('button', { name: 'Create journal' }).click();
    await journal(page, '2026-12-24');
    assert.equal((await other.evaluate(() => store.journals.list())).length, 1);
    await page.goBack();
    await shows(page, '2026-12-24', 'unrecorded');

    // Created in the other tab while the question stands: simply go to it.
    await cell(page, TENTH).click();
    await other.evaluate((date) => store.journals.create({ date }), TENTH);
    await shows(page, TENTH, 'unrecorded');
    await page.getByRole('button', { name: 'Create journal' }).click();
    await journal(page, TENTH);
    assert.equal((await other.evaluate(() => store.journals.list())).length, 2);
  },

  async 'no journal is offered in a year that nobody means'() {
    const page = await calendar(await context(), '0002-01');
    await month(page, 'December 2026');
    await page.evaluate(() => { location.hash = '#calendar/1900-01'; });
    await month(page, 'January 1900');
    assert.equal(await page.locator('.calendar-turn.is-back').isDisabled(), true);
    await cell(page, '1900-01-01').focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('PageUp');
    assert.match(page.url(), /1900-01$/);
  },

  async 'only what changes a day is read again'() {
    const { other, page } = await open({ [TENTH]: [100] });
    await page.evaluate(() => {
      window.reads = 0;
      const { getAll } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.getAll = function counted(...given) {
        if (this.name === 'journals') window.reads += 1;
        return getAll.apply(this, given);
      };
    });
    await other.evaluate(async () => {
      await store.transactions.create({ type: 'expense', amountCents: 100, date: '2026-12-10', category: 'Other' });
      await store.settings.update({ startingBalanceCents: 100 });
      await store.tags.add('New');
      await store.backtestBook.journals.create({});
    });
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.reads), 0);
    await other.evaluate(async (date) => store.trades.create((await store.journals.byDate(date)).id, { pnlCents: 100 }), TENTH);
    await page.waitForFunction(() => window.reads > 0);
  },

  async 'with text twice as large nothing overlaps or is cut'() {
    const { page } = await open({
      '2026-12-01': [35000], '2026-12-02': [-124000], '2026-12-03': [123456789], '2026-12-04': [40, null],
      '2026-12-05': [-99999999], '2026-12-07': [1235000], '2026-12-11': Array(12).fill(null).with(0, -99999999),
    });
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      for (const at of ['2026-12', '2026-09']) {
        await page.evaluate((to) => { location.hash = `#calendar/${to}`; }, at);
        await page.waitForSelector(`[data-date="${at}-01"]`);
        const wrong = await page.evaluate(() => {
          const written = [...document.querySelectorAll('.calendar-page :is(h1, h2, dt, dd, th, .calendar-sum > span, .calendar-entry > span, .calendar-whole, .calendar-number, .calendar-full, .calendar-short, .calendar-outside, .ui-button)')]
            .map((node) => { const range = document.createRange(); range.selectNodeContents(node); return { text: node.textContent, box: range.getBoundingClientRect() }; })
            .filter(({ box, text }) => text && box.width);
          const edge = document.querySelector('.calendar-page').getBoundingClientRect().right;
          const over = written.filter(({ box }) => box.right > edge + 2).map(({ text }) => text);
          const clash = written.flatMap((a, i) => written.slice(i + 1).filter((b) => Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 2
            && Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 8).map((b) => `${a.text} | ${b.text}`));
          return [...over, ...clash];
        });
        assert.deepEqual(wrong, [], `${at} at ${width}`);
      }
    }
  },

  async 'it fits every width, however large the amounts'() {
    const { page } = await open({
      '2026-12-01': [35000], '2026-12-02': [-124000], '2026-12-03': [123456789], '2026-12-04': [40],
      '2026-12-05': [-99999999], '2026-12-07': [1235000], '2026-12-08': [0], '2026-12-09': [null],
      '2026-12-10': [123456789, null], '2026-12-11': Array(12).fill(null).with(0, -99999999),
    });
    for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1024, 768], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      const over = await page.evaluate(() => {
        const sheet = document.querySelector('.shell-sheet');
        const bad = [...document.querySelectorAll('.calendar-day')].flatMap((day) => {
          const box = day.getBoundingClientRect();
          return [...day.querySelectorAll('.calendar-full, .calendar-short, .calendar-open')]
            .map((node) => node.getBoundingClientRect())
            .filter((r) => r.width && (r.left < box.left || r.right > box.right || r.bottom > box.bottom))
            .map(() => day.dataset.date);
        });
        // The sheet hides what sticks out, so its children are asked as well.
        const edge = sheet.getBoundingClientRect().right;
        const wide = [...document.querySelectorAll('.calendar-page *')]
          .filter((node) => node.getBoundingClientRect().right > edge).length;
        return [sheet.scrollWidth - sheet.clientWidth, wide, bad];
      });
      assert.deepEqual(over, [0, 0, []], `${width}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const short = (date) => cell(page, date).locator('.calendar-result').innerText();
    assert.deepEqual(await Promise.all(['01', '02', '03', '04', '05', '07', '08'].map((d) => short(`2026-12-${d}`))),
      ['+$350', '−$1.2k', '+$1.2m', '+$0.40', '−$1m', '+$12k', '$0.00']);
    assert.match(await label(page, '2026-12-02'), /−\$1,240\.00/);
  },
};

run(tests);
