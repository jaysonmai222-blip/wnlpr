// Finding days on the wall, in both books: node tests/search.test.cjs [words of a name]

const assert = require('node:assert/strict');
const { becomes, run } = require('./helpers/web.cjs');
const { open: openWith, arrived, wall } = require('./helpers/days.cjs');

const SIZES = [[320, 568], [390, 844], [768, 1024], [1440, 900]];

/** What is read of the days and of the trades. */
const countReads = () => {
  window.reads = {};
  const { getAll } = IDBObjectStore.prototype;
  IDBObjectStore.prototype.getAll = function counted(...given) {
    window.reads[this.name] = (window.reads[this.name] ?? 0) + 1;
    return getAll.apply(this, given);
  };
};
const open = (hash = '#journal', options = {}) => openWith(hash, { init: countReads, ...options });

const words = (page) => page.getByRole('searchbox');
const head = (page) => page.locator('.journal-totals').innerText();
const shown = (page) => page.$$eval('.journal-cell:not([hidden]) > .journal-card[data-id]', (all) => all.map((node) => (
  node.offsetParent ? (node.querySelector('.journal-card-day') ?? node.querySelector('.journal-card-weekday')).textContent : '')).filter(Boolean).join(' '));
const finds = async (page, text, wanted) => {
  await words(page).fill(text);
  await becomes(() => shown(page), wanted, text);
};
const press = (page, name) => page.getByRole('button', { name, exact: true }).click();

const DAYS = [
  { date: '2026-12-10', pnlCents: 35000, page: [{ text: 'Waited.\nSwept the Low, and it didn’t look back' }], tags: ['AMD'], sessions: ['London'] },
  { date: '2026-12-09', notes: 'Old notes', premarket: { bias: 'long', draw: 'Equal highs' }, actual: { happened: 'Ran overnight' } },
  { date: '2026-12-08', missed: 'A short at ten', hypothetical: 'Plus a thousand, had I held', violations: 'Moved the stop' },
  { date: '2026-11-10', instruments: ['ES'],
    trades: [{ instrument: 'nq', pnlCents: -10000, direction: 'short', setup: 'Breaker', tags: ['amd'], session: 'london', notes: 'Too early. See dec 10.' }] },
  { date: '2025-12-03', pnlCents: 500, page: [{ text: 'Ten points, low volume: 10' }], instruments: ['NQ'] },
];

const tests = {
  async 'a day is found by anything written on it, and all the words must be there'() {
    const page = await open('#journal', { days: DAYS });
    assert.equal(await head(page).then((text) => text.replace(/\s+/g, ' ')), '5 entries +$255.00 realized');
    for (const [text, wanted] of [
      ['swept LOW', '10'], ["didn't", '10'], ['low', '10 3'], ['low ten', '3'], ['equal', '9'], ['overnight notes', '9'], ['bias: long', '9'],
      ['short at', '8'], ['moved stop', '8'], ['thousand', '8'], ['breaker', '10'], ['nq', '10 3'], ['amd', '10 10'],
      ['breaker early', '10'], ['old breaker', ''], ['', '10 9 8 10 3'],
    ]) await finds(page, text, wanted);
    assert.deepEqual(page.errors, []);
  },

  async 'the date is found as people write it'() {
    const page = await open('#journal', { days: DAYS });
    for (const [text, wanted] of [
      ['dec 10 2026', '10'], ['december 10, 2026', '10'], ['10 dec 2026', '10'], ['Dec. 10th 2026', '10'], ['2026-12-10', '10'], ['12/10/2026', '10'],
      ['10.12.2026', '10'], ['12/10', '10'], ['dec 9', '9'], ['dec 3', '3'], ['december', '10 9 8 3'], ['december 2026', '10 9 8'], ['2026-12', '10 9 8'],
      ['nov', '10'], ['2025', '3'], ['thursday', '10'], ['dec 10', '10 10'], ['dec 10 swept', '10'], ['dec 31', ''], ['2026-02-30', ''],
    ]) await finds(page, text, wanted);
  },

  async 'the head speaks of what is shown, and a card says where'() {
    const page = await open('#journal', { days: DAYS });
    const said = () => head(page).then((text) => text.replace(/\s+/g, ' '));
    await finds(page, 'low', '10 3');
    assert.equal(await said(), '2 of 5 entries +$355.00 realized on the days shown');
    await page.getByRole('button', { name: /December 10, 2026, Win.*found in Swept the Low/ }).waitFor();
    assert.equal(await page.locator('.journal-cell:not([hidden]) mark').first().textContent(), 'Low');
    await finds(page, 'thousand', '8');
    assert.equal(await said(), '1 of 5 entries No results recorded on the days shown');
    assert.match(await page.locator('.journal-cell:not([hidden]) .journal-card-found').textContent(), /^Hypothetical: .*thousand/);
    await finds(page, 'nowhere', '');
    await page.getByText('Nothing found.').waitFor();
    assert.equal(await said(), '0 of 5 entries');
    await press(page, 'Clear the search');
    await becomes(() => shown(page), '10 9 8 10 3');
    assert.equal(await said(), '5 entries +$255.00 realized');
    assert.equal(await page.locator('.journal-card mark').count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement.type), 'search');
  },

  async 'the names that are used filter, however they were written'() {
    const page = await open('#journal', { days: DAYS });
    await press(page, 'Filter');
    await page.getByRole('group', { name: 'Tags' }).waitFor();
    assert.deepEqual(await page.$$eval('.journal-search .tag-chip', (all) => all.map((node) => node.textContent)), ['AMD', 'London', 'ES', 'nq']);
    await press(page, 'AMD');
    await becomes(() => shown(page), '10 10');
    await press(page, 'ES');
    await becomes(() => shown(page), '10');
    await press(page, 'Filter'); // folded, what is chosen stays in sight
    assert.deepEqual(await page.$$eval('.journal-search .tag-chip', (all) => all.map((node) => node.textContent)), ['AMD', 'ES']);
    await finds(page, 'swept', '');
    await press(page, 'Clear');
    await becomes(() => shown(page), '10 9 8 10 3');
  },

  async 'Back finds the search again, also after a reload, and no letter is a step'() {
    const page = await open('#journal', { days: DAYS });
    const steps = () => page.evaluate(() => history.length);
    const before = await steps();
    await words(page).pressSequentially('low');
    await becomes(() => shown(page), '10 3');
    assert.equal(await steps(), before);
    assert.equal(await page.evaluate(() => location.hash), '#journal');
    await page.getByRole('button', { name: /December 3, 2025/ }).click();
    await page.waitForSelector('.journal-day');
    await page.goBack();
    await wall(page);
    assert.equal(await words(page).inputValue(), 'low');
    assert.equal(await shown(page), '10 3');
    assert.match(await page.evaluate(() => document.activeElement.ariaLabel), /December 3, 2025/);
    await page.goForward();
    await page.waitForSelector('.journal-day');
    await page.reload();
    await page.waitForSelector('.journal-day');
    await arrived(page);
    await page.goBack();
    await wall(page);
    await becomes(() => shown(page), '10 3');
    assert.equal(await words(page).inputValue(), 'low');
    await page.getByRole('link', { name: 'Expenses' }).click();
    await page.getByRole('heading', { level: 1, name: 'Expenses' }).waitFor();
    await page.goBack();
    await wall(page);
    await becomes(() => shown(page), '10 3');
    assert.deepEqual(page.errors, []);
  },

  async 'a slash leads to it, unless someone is writing'() {
    const page = await open('#journal', { days: DAYS });
    await page.keyboard.press('/');
    assert.equal(await words(page).evaluate((node) => node === document.activeElement && node.value), '');
    await page.keyboard.type('12/10');
    assert.equal(await words(page).inputValue(), '12/10');
    await page.keyboard.press('Escape');
    assert.equal(await words(page).inputValue(), '');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'ADD NEW JOURNAL' }).click();
    await page.keyboard.press('/');
    assert.equal(await page.getByRole('dialog').count(), 1);
    assert.equal(await words(page).evaluate((node) => node === document.activeElement), false);
  },

  async 'the wall behind a day is read once, when it is shown again'() {
    const page = await open('#journal/2026-12-10', { days: DAYS });
    await page.waitForSelector('.page-sheet[contenteditable="true"]');
    await page.waitForTimeout(300);
    await page.evaluate(() => { window.reads = {}; });
    for (const text of ['one', 'one two', 'one two three']) {
      await page.getByRole('textbox', { name: 'Journal page' }).fill(text);
      await page.waitForSelector('.journal-save[data-state="saved"]', { state: 'attached' });
      await page.waitForTimeout(900);
    }
    assert.equal(await page.evaluate(() => window.reads.journals ?? 0), 0);
    await press(page, 'All journals');
    await wall(page);
    assert.equal(await page.evaluate(() => window.reads.journals), 1);
    await finds(page, 'two three', '10');
  },

  async 'a change elsewhere is followed while something is looked for'() {
    const page = await open('#journal', { days: DAYS });
    await finds(page, 'equal', '9');
    await page.evaluate(async () => {
      const { journals, trades } = await import('/js/data/store.js');
      await trades.create((await journals.byDate('2026-12-08')).id, { notes: 'Equal lows taken' });
    });
    await becomes(() => shown(page), '9 8');
  },

  async 'while records are coming, it says that this is a part'() {
    const page = await open('#journal', { days: DAYS });
    await page.evaluate(async (days) => {
      const { BRINGING } = await import('/js/data/arrival.js');
      const { setAccount } = await import('/js/data/whose.js');
      const { ask, write } = await import('/js/data/database.js');
      const { journals } = await import('/js/data/store.js');
      setAccount({ id: 'x', email: 'a@b.c' }); // whose records are kept apart
      for (const { date, page: written } of days) await journals.create({ date, page: written ?? null });
      await write(['meta'], async (store, changed) => {
        await ask(store('meta').put({ key: BRINGING }));
        changed({ store: 'meta', id: BRINGING });
      });
    }, DAYS);
    await finds(page, 'low', '10 3');
    await becomes(() => head(page), '2 of 5 entries so far');
    await finds(page, 'nowhere', '');
    await page.getByText('Nothing found in what is here so far.').waitFor();
  },

  async 'backtests are searched alone, and keep their numbers'() {
    const page = await open('#backtest', { days: [DAYS[0], ...['Clean sweep', 'Nothing', 'Swept twice'].map((text) => ({ test: true, pnlCents: 1000, page: [{ text }] }))] });
    await finds(page, 'swe', 'Backtest 3 Backtest 1');
    assert.match(await head(page), /2 of 3 backtests\s+\+\$20\.00 backtested in those shown/);
    assert.equal(await page.getByRole('button', { name: 'Export' }).isVisible(), false);
    await finds(page, 'swept low', '');
  },

  async 'it stays quick with a thousand days and three thousand trades'() {
    const page = await open('#journal', { days: [DAYS[0]] });
    await page.evaluate(async () => {
      const { ask, write } = await import('/js/data/database.js');
      const { journals, trades } = await import('/js/data/store.js');
      const [day] = await journals.list();
      const trade = await trades.create(day.id, { instrument: 'NQ', pnlCents: 100 });
      const text = 'Waited for the open and took nothing until the gap had filled, then the second entry. '.repeat(20);
      await write(['journals', 'trades'], async (store, changed) => {
        for (let i = 0; i < 1000; i += 1) {
          const date = new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10);
          ask(store('journals').put({ ...day, id: `d${i}`, date, page: [{ text: `${text}${i % 50 ? '' : 'pearl'}` }] }));
          for (let n = 0; n < 3; n += 1) ask(store('trades').put({ ...trade, id: `t${i}-${n}`, journalId: `d${i}`, order: n, notes: text.slice(0, 400) }));
        }
        changed({ store: 'journals', id: null });
      });
    });
    await page.getByText('1,001 entries').waitFor();
    const took = (text, wanted) => page.evaluate(async ([value, count]) => {
      const box = document.querySelector('.journal-search-words');
      const start = performance.now();
      box.value = value;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      const handled = performance.now() - start;
      while (!document.querySelector('.journal-totals').textContent.startsWith(count)) await new Promise(requestAnimationFrame);
      document.body.getBoundingClientRect();
      return [Math.round(handled), Math.round(performance.now() - start)];
    }, [text, wanted]);
    const times = { first: await took('p', '1,001 of'), next: await took('pearl', '20 of'), all: await took('pea', '20 of'), wide: await took('open', '1,000 of'), none: await took('qq', '0 of') };
    assert.ok(times.first[1] < 2000 && Object.values(times).slice(1).every(([, all]) => all < 500), JSON.stringify(times));
    return `ms in the handler, and until it stands: ${JSON.stringify(times)}`;
  },

  async 'Today opens the day there is, and makes none by looking'() {
    const page = await open('#journal', { days: DAYS });
    const days = () => page.evaluate(async () => (await (await import('/js/data/store.js')).journals.list()).map(({ date }) => date));
    const today = page.getByRole('button', { name: 'Today', exact: true });
    await today.focus();
    await page.keyboard.press('Enter');
    await page.getByText('This day has no journal yet.').waitFor();
    assert.equal(await page.evaluate(() => location.hash), '#journal/2026-12-15');
    await press(page, 'All journals');
    await wall(page);
    assert.equal((await days()).length, DAYS.length);
    await today.click();
    await page.waitForFunction(() => document.activeElement.matches('.journal-day-title'));
    await page.keyboard.press('Tab'); // from the date straight to the way to begin
    await page.keyboard.press('Enter');
    await page.waitForSelector('.page-sheet[contenteditable="true"]');
    await page.goBack();
    await wall(page);
    await page.getByText('6 entries').waitFor();
    await today.click();
    await page.waitForSelector('.page-sheet[contenteditable="true"]');
    assert.equal((await days()).filter((date) => date === '2026-12-15').length, 1);
    assert.deepEqual(page.errors, []);
    const other = await open('#backtest');
    assert.equal(await other.getByRole('button', { name: 'Today', exact: true }).count(), 0);
  },

  async 'a long wall has its length at once, is drawn to its end, and prints whole'() {
    const page = await open('#journal', { days: [DAYS[0]] });
    await page.evaluate(async () => {
      const { ask, write } = await import('/js/data/database.js');
      const { journals } = await import('/js/data/store.js');
      const [day] = await journals.list();
      await write(['journals'], async (store) => {
        for (let i = 0; i < 1000; i += 1) ask(store('journals').put({ ...day, id: `d${i}`, date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10) }));
      });
    });
    // Nothing is drawn later until the test says so.
    await page.addInitScript(() => {
      const real = window.setTimeout;
      const kept = [];
      window.setTimeout = (work, ms, ...rest) => (work.name === 'draw' ? kept.push(work) : real(work, ms, ...rest));
      window.drawOn = () => kept.splice(0).forEach((work) => work());
    });
    await page.reload();
    await arrived(page);
    await page.getByText('1,001 entries').waitFor();
    const now = () => page.evaluate(() => [document.querySelectorAll('.journal-card[data-id]').length, document.querySelector('.shell-sheet').scrollHeight]);
    const [few, height] = await now();
    assert.equal(few, 60);
    await page.evaluate(() => window.drawOn());
    assert.ok((await now())[0] > few);
    await finds(page, 'jan 1 2020', '1'); // the last of them, which has still to be drawn
    await words(page).fill('');
    await page.getByText('1,001 entries').waitFor();
    await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
    assert.deepEqual(await now(), [1001, height]);
    const order = await page.$$eval('.journal-card[data-id]', (all) => all.slice(-2).map((node) => node.ariaLabel.slice(0, 27)));
    assert.deepEqual(order, ['Thursday, January 2, 2020, ', 'Wednesday, January 1, 2020,']);
    assert.deepEqual(page.errors, []);
  },

  async 'the connection going and coming reads nothing again'() {
    const page = await open('#journal', { days: DAYS });
    const said = (...whats) => page.evaluate(async (all) => {
      const { hinder } = await import('/js/data/arrival.js');
      for (const what of all) { hinder(what); await new Promise((resolve) => { setTimeout(resolve, 200); }); }
      return window.reads.journals ?? 0;
    }, whats);
    await page.evaluate(() => { window.reads = {}; });
    assert.equal(await said('offline', null, 'trouble', null), 0);
  },

  async 'it fits every width, with the names unfolded'() {
    const page = await open('#journal', { days: [...DAYS, { date: '2026-10-01', tags: ['w'.repeat(190)], page: [{ text: `low${'x'.repeat(300)}` }] }] });
    await press(page, 'Filter');
    await finds(page, 'low', '10 1 3');
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      const over = await page.evaluate(() => {
        const sheet = document.querySelector('.shell-sheet');
        const wide = [...sheet.querySelectorAll('.journal-search *, .journal-card')].filter((node) => node.getBoundingClientRect().right > innerWidth + 0.5);
        return [sheet.scrollWidth - sheet.clientWidth, wide.map((node) => node.className)];
      });
      assert.deepEqual(over, [0, []], `${width}`);
    }
  },
};

run(tests);
