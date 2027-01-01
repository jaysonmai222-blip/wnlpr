// Days in a book and the page of a day, for the tests of the Journal, the backtests and the search.

const { at, newContext } = require('./web.cjs');

/** Everything loaded, and the focus where the shell places it on arrival; typing before that would go astray. */
const arrived = (page) => page.waitForFunction(() => document.activeElement?.matches('.shell-main'));

/** Written from a page that shows nothing. days: the fields of each, with its trades; test: a backtest. */
async function store(page, days) {
  await page.goto(at('blank'));
  await page.evaluate(async (all) => {
    const { journalBook, backtestBook } = await import('/js/data/store.js');
    for (const { test, trades: deals = [], ...fields } of all) {
      const { journals, trades } = test ? backtestBook : journalBook;
      const { id } = await journals.create(fields);
      await new Promise((resolve) => { setTimeout(resolve, 2); }); // two of one day go by when they were made
      for (const deal of deals) await trades.create(id, deal);
    }
  }, days);
}

/** A page of the site with these days in it. */
async function open(hash, { days = [], init, ...options } = {}) {
  const page = await (await newContext(options)).newPage();
  if (init) await page.addInitScript(init);
  if (days.length) await store(page, days);
  await page.goto(at(hash));
  await page.waitForSelector(':is(.journal-library:not([hidden]), .journal-day, .calendar-day, .ui-state)');
  await arrived(page);
  return page;
}

/** work(store, given), run in the page. */
const inStore = (page, work, given) => page.evaluate(`(async () => {
  const store = await import('/js/data/store.js');
  return (${work})(store, ${JSON.stringify(given) ?? 'undefined'});
})()`);

const card = (page, name) => page.getByRole('button', { name });
const dayShown = (page, spoken) => page.getByRole('heading', { level: 1, name: spoken }).waitFor();
const wall = (page) => page.waitForSelector('.journal-library:not([hidden])');
const money = (page) => page.locator('.journal-overview').getByRole('textbox', { name: 'Realized P&L' });
const sheet = (page) => page.getByRole('textbox', { name: 'Journal page' });
const writable = (page) => page.waitForSelector('.page-sheet[contenteditable="true"]');
const write = async (page, text) => { await writable(page); await sheet(page).fill(text); };

/** As the browser hands it over on Ctrl+V. things: { image: [w, h] | text | html } */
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

/** What is wider than the screen: by how much all of it, and which parts. */
const overflow = (page) => page.evaluate(() => {
  const all = document.querySelector('.shell-sheet');
  const wide = [...all.querySelectorAll('.shell-main *')].filter((node) => {
    const { left, right, width } = node.getBoundingClientRect();
    return width > 1 && (right > innerWidth + 0.5 || left < -0.5);
  });
  return { by: all.scrollWidth - all.clientWidth, wide: wide.map((node) => node.className || node.tagName).slice(0, 5) };
});

const SIZES = [[320, 568], [390, 844], [768, 1024], [1024, 768], [1440, 900]];

module.exports = { arrived, open, inStore, card, dayShown, wall, money, sheet, writable, write, paste, overflow, SIZES };
