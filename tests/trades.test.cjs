// Trades, tags, lists and screenshots, as the visitor uses them: node tests/trades.test.cjs

const assert = require('node:assert/strict');
const { serve, at, newPage, expect, eventually, shot, run } = require('./helpers/web.cjs');

const HARNESS = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><title>harness</title>
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/css/shell.css"><link rel="stylesheet" href="/css/ui.css">
<body><div class="shell"><div class="shell-sheet"><main class="shell-main" id="main"></main></div></div></body></html>`;

serve({ pages: { '/harness': HARNESS } });

async function visit(page) {
  await page.goto(at('harness'));
  await page.evaluate(async () => {
    const ui = await import('/js/app/ui.js');
    const parts = await Promise.all(['trades', 'gallery', 'tags', 'listfield', 'books'].map((name) => import(`/js/sections/journal/${name}.js`)));
    Object.assign(window, { store: await import('/js/data/store.js'), calls: [], ui }, ...parts);
    await Promise.all([ui.useStyles('trades'), document.fonts.ready]);
    window.day = async () => (await store.journals.byDate('2026-12-10')) ?? store.journals.create({ date: '2026-12-10' });
    window.mount = async (make, options = {}) => {
      const { id } = await day();
      window.part = window[make]({ book: JOURNAL, journalId: id, onCount: (n) => calls.push(n), onchange: (list) => calls.push(list), ...options });
      document.getElementById('main').replaceChildren(part.node);
    };
    window.recorded = async () => store.trades.list((await day()).id);
  });
  return page;
}

const open = async (options) => visit(await newPage(options));
const openTrades = async (options) => {
  const page = await open(options);
  await page.evaluate(() => mount('createTrades'));
  await page.getByText('No trades recorded.').waitFor();
  return page;
};
const addTrade = async (page) => {
  const before = await page.locator('.trade-row').count();
  await page.getByRole('button', { name: 'Add trade' }).click();
  const row = page.locator('.trade-row').nth(before);
  await row.locator('.trade-panel').waitFor();
  await details(row);
  return row;
};
// What few trades need is folded away.
const details = (row) => row.locator('.trade-details > summary').click();
const recorded = (page) => page.evaluate(() => recorded());
const flush = (page) => page.evaluate(() => part.flush());
async function picture(page, name, width = 320, height = 200, colour = '#35593c') {
  const data = await page.evaluate(([w, h, fill]) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#e9e2d2';
    pen.fillRect(0, 0, w, h);
    pen.fillStyle = fill;
    for (let i = 0; i < 24; i += 1) pen.fillRect((i * w) / 24, h * (0.4 + 0.25 * Math.sin(i / 3)), w / 40, h / 6);
    return canvas.toDataURL('image/png').split(',')[1];
  }, [width, height, colour]);
  return { name, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
}

const overflow = (page) => page.evaluate(() => {
  const sheet = document.querySelector('dialog[open]') ?? document.querySelector('.shell-sheet');
  const right = sheet.getBoundingClientRect().left + sheet.clientWidth + 1;
  const wide = [...sheet.querySelectorAll('*')].filter((node) => {
    const box = node.getBoundingClientRect();
    return box.width && box.right > right;
  }).map((node) => node.className || node.localName);
  return { by: Math.max(0, sheet.scrollWidth - sheet.clientWidth), wide };
});

const tests = {
  async 'several trades in a day are written, kept after a reload, and deleted'() {
    const page = await openTrades();
    const add = page.getByRole('button', { name: 'Add trade' });
    await add.evaluate((node) => { node.click(); node.click(); }); // a double press
    const first = page.locator('.trade-row').first();
    await first.getByLabel('Instrument').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.previousSibling.textContent), 'Instrument');
    assert.equal(await first.getByLabel('Setup').isVisible(), false);
    await details(first);
    await first.getByLabel('Instrument').fill('NQ');
    await first.getByLabel('Direction').selectOption('long');
    await first.getByLabel('Session').fill('London');
    await first.getByLabel('Setup').fill('<b>MMXM</b>');
    await first.getByLabel('Realized P&L').fill('$1,250.50');
    await first.getByLabel('Execution quality').fill('Patient');
    const second = await addTrade(page);
    await second.getByLabel('Instrument').fill('ES');
    await second.getByLabel('Realized P&L').fill('-200');
    const third = await addTrade(page);
    await third.getByLabel('Realized P&L').fill('0');
    assert.equal(await page.locator('.trade-toggle[aria-expanded="true"]').count(), 3);
    assert.equal(await flush(page), true);
    assert.deepEqual((await recorded(page)).map((t) => [t.instrument, t.direction, t.pnlCents, t.quality]),
      [['NQ', 'long', 125050, 'Patient'], ['ES', '', -20000, ''], ['', '', 0, '']]);

    await visit(page);
    await page.evaluate(() => mount('createTrades'));
    const lines = page.locator('.trade-toggle');
    await lines.nth(2).waitFor();
    assert.equal((await lines.first().innerText()).replace(/\s+/g, ' '), '1 NQ Long London <b>MMXM</b> +$1,250.50');
    assert.deepEqual(await page.locator('.trade-pnl').evaluateAll((all) => all.map((node) => node.className.split(' ')[1])),
      ['is-gain', 'is-loss', 'is-flat']);

    await lines.nth(1).click();
    const row = page.locator('.trade-row').nth(1);
    await row.getByRole('button', { name: 'Delete trade' }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await details(row);
    await row.getByLabel('Mistakes', { exact: true }).fill('Never stored');
    await row.getByRole('button', { name: 'Delete trade' }).click();
    await page.locator('dialog').getByRole('button', { name: 'Delete trade' }).click();
    await eventually(async () => assert.equal(await lines.count(), 2));
    assert.match(await page.evaluate(() => document.activeElement.innerText), /^2\b/);
    assert.deepEqual((await recorded(page)).map((t) => t.instrument), ['NQ', '']);
    assert.deepEqual(await page.evaluate(() => calls), [3, 2]);
  },

  async 'what waits to be saved is dropped with a deleted trade'() {
    const page = await openTrades();
    const row = await addTrade(page);
    await row.getByLabel('Notes', { exact: true }).pressSequentially('gone');
    await page.evaluate(async () => {
      const [trade] = await recorded();
      await store.trades.remove(trade.id); // as another tab would
    });
    await page.getByText('No trades recorded.').waitFor();
    await page.waitForTimeout(700);
    assert.deepEqual(await recorded(page), []);
  },

  async 'a slow typist loses nothing to a quick close'() {
    const page = await openTrades();
    const row = await addTrade(page);
    await row.getByLabel('Notes', { exact: true }).pressSequentially('Waited for the sweep', { delay: 25 });
    const stored = await page.evaluate(async () => {
      const done = part.flush();
      part.destroy();
      part.node.remove();
      return done;
    });
    assert.equal(stored, true);
    assert.equal((await recorded(page))[0].notes, 'Waited for the sweep');
    // Closed by its own line, straight after the last key.
    await page.evaluate(() => mount('createTrades'));
    await page.locator('.trade-toggle').click();
    await page.getByLabel('Mistakes', { exact: true }).pressSequentially('Late');
    await page.locator('.trade-toggle').click();
    await eventually(async () => assert.equal((await recorded(page))[0].mistakes, 'Late'));
  },

  async 'a wrong amount is pointed out and not stored, and the rest is'() {
    const page = await openTrades();
    const row = await addTrade(page);
    const pnl = row.getByLabel('Realized P&L');
    await pnl.fill('350');
    await pnl.fill('350 or so');
    await row.getByLabel('Entry', { exact: true }).fill('abc');
    await row.getByLabel('Exit', { exact: true }).fill('21,450.25');
    await row.getByLabel('Setup').fill('AMD');
    await row.getByLabel('Setup').blur();
    assert.equal(await flush(page), false);
    assert.equal(await pnl.getAttribute('aria-invalid'), 'true');
    await row.getByText('Enter an amount like 350').waitFor();
    await row.getByText('Entry must be a plain number').waitFor();
    const [trade] = await recorded(page);
    assert.deepEqual([trade.pnlCents, trade.entry, trade.exit, trade.setup], [null, '', '21450.25', 'AMD']);
    assert.equal(await pnl.inputValue(), '350 or so');
    await pnl.fill('350');
    await row.getByLabel('Entry', { exact: true }).fill('');
    assert.equal(await flush(page), true);
    assert.equal((await recorded(page))[0].pnlCents, 35000);
    await pnl.fill('');
    await flush(page);
    assert.equal((await recorded(page))[0].pnlCents, null);
    await row.locator('.trade-pnl').getByText('Not recorded').waitFor();
  },

  async 'R is suggested, and stored only when it is taken'() {
    const page = await openTrades();
    const row = await addTrade(page);
    await row.getByLabel('Entry', { exact: true }).fill('100');
    await row.getByLabel('Stop loss').fill('90');
    await row.getByLabel('Exit', { exact: true }).fill('121');
    // Without a direction it could as well be a loss.
    assert.equal(await row.locator('.trade-suggested').isVisible(), false);
    // Once the P&L agrees it counts in the figures, so it is shown, and how it was read.
    await row.getByLabel('Realized P&L').fill('50');
    await row.getByText('Worked out from prices: 2.1R. Taken for a long, as the stop is below the entry').waitFor();
    await row.getByLabel('Realized P&L').fill('');
    await row.getByLabel('Direction').selectOption('long');
    await row.getByText('Worked out from prices: 2.1R', { exact: true }).waitFor();
    await flush(page);
    assert.equal((await recorded(page))[0].r, '');
    await row.getByRole('button', { name: 'Use the R' }).click();
    assert.equal(await row.getByLabel('Realized R', { exact: true }).inputValue(), '2.1');
    assert.equal(await row.locator('.trade-suggested').isVisible(), false);
    await flush(page);
    assert.equal((await recorded(page))[0].r, '2.1');
  },

  async 'an R that disagrees with the prices or the P&L is pointed out, and nothing else is'() {
    const page = await openTrades();
    const row = await addTrade(page);
    const r = row.getByLabel('Realized R', { exact: true });
    const pnl = row.getByLabel('Realized P&L');
    const says = (text) => eventually(async () => assert.deepEqual(
      await row.locator('[id$="-doubt"]:visible').allTextContents(), text ? [text] : [],
    ));
    const put = async (control, text) => { await control.fill(text); await control.blur(); };
    await put(row.getByLabel('Entry', { exact: true }), '100');
    await put(row.getByLabel('Initial stop loss'), '90');
    await put(pnl, '50');
    await put(r, '3');
    await says(null); // without an exit there is nothing to hold it against
    await put(row.getByLabel('Exit', { exact: true }), '105'); // 5 / 10
    await says('The prices give 0.5R. The R written here is the one that counts.');
    assert.match(await r.evaluate((node) => node.getAttribute('aria-describedby')), /-doubt/);
    await put(r, '0.55'); // rounding
    await says(null);
    await put(r, '0.56');
    await says('The prices give 0.5R. The R written here is the one that counts.');

    await put(r, '-1');
    await says('−1R does not count, because the P&L is a gain. The 0.5R the prices give counts instead.');
    await put(pnl, '-50');
    await says(null); // which way round it was is not said, and the stop may have been moved past the entry
    await row.getByLabel('Direction').selectOption('long');
    await says('The prices give 0.5R. The R written here is the one that counts.');
    await put(r, '');
    await says('The prices give 0.5R, but the P&L is a loss. This trade is left out of the R figures.');
    await put(row.getByLabel('Exit', { exact: true }), '');
    await put(r, '2');
    await says('Left out of the R figures: this says 2R, but the P&L is a loss.');
    await put(pnl, '0'); // a break-even is 0R whatever is written
    await says(null);
    await put(pnl, '');
    await says(null);

    await put(row.getByLabel('Exit', { exact: true }), '120');
    await r.fill('');
    await r.pressSequentially('-'); // not while it is being typed
    await says(null);
    await flush(page);
    assert.equal((await recorded(page))[0].r, '2'); // what was typed is never changed
  },

  async 'a number is shown as it was read once the field is left'() {
    const page = await openTrades();
    const row = await addTrade(page);
    for (const [name, typed, shown] of [['Entry', '1,105', '1105'], ['Realized R', '+2.00R', '2.00'], ['Realized P&L', '—1,200', '-1200']]) {
      const control = row.getByLabel(name, { exact: true });
      await control.fill(typed);
      await control.blur();
      await eventually(async () => assert.equal(await control.inputValue(), shown));
    }
  },

  async 'trades are moved up and down by keyboard, and keep the focus and what is typed'() {
    const page = await openTrades();
    const first = await addTrade(page);
    await first.getByLabel('Instrument').fill('A');
    assert.equal(await first.getByRole('button', { name: 'Move down' }).isVisible(), false);
    for (const name of ['B', 'C']) await (await addTrade(page)).getByLabel('Instrument').fill(name);
    await flush(page);
    const order = async () => (await recorded(page)).map(({ instrument }) => instrument).join('');
    const last = page.locator('.trade-row', { has: page.getByText('C', { exact: true }) });
    await last.getByLabel('Notes', { exact: true }).fill('Not stored yet');
    const up = last.getByRole('button', { name: 'Move up: trade' });
    await up.focus();
    for (const wanted of ['ACB', 'CAB', 'CAB']) {
      await page.keyboard.press('Enter');
      await eventually(async () => assert.equal(await order(), wanted));
      await eventually(async () => assert.equal(await up.evaluate((node) => node === document.activeElement), true));
    }
    assert.equal(await up.getAttribute('aria-label'), 'Move up: trade 1 of 3');
    assert.equal(await up.getAttribute('aria-disabled'), 'true');
    await last.getByRole('button', { name: 'Move down' }).press('Enter');
    await eventually(async () => assert.equal(await order(), 'ACB'));
    await flush(page);
    assert.equal((await recorded(page))[1].notes, 'Not stored yet');
  },

  async 'a hypothetical never changes the result'() {
    const page = await openTrades();
    const row = await addTrade(page);
    await row.getByLabel('Realized P&L').fill('0');
    await row.getByLabel('Hypothetical').fill('It would have made $5,000 and 8R');
    await flush(page);
    const [trade] = await recorded(page);
    assert.deepEqual([trade.pnlCents, trade.r, trade.hypothetical], [0, '', 'It would have made $5,000 and 8R']);
    assert.equal(await row.locator('.trade-pnl').innerText(), '$0.00');
    const result = await page.evaluate(async () => (await store.journals.list())[0].result);
    assert.deepEqual([result.pnlCents, result.status, result.breakeven], [0, 'neutral', 1]);
  },

  async 'another tab updates a trade without touching what is being typed'() {
    const page = await openTrades();
    const row = await addTrade(page);
    await row.getByLabel('Instrument').fill('NQ');
    await flush(page);
    const other = await page.context().newPage();
    await visit(other);
    await row.getByLabel('Notes', { exact: true }).focus();
    await page.keyboard.type('Mine');
    await other.evaluate(async () => {
      const [trade] = await recorded();
      await store.trades.update(trade.id, { instrument: 'ES', setup: 'PO3', notes: 'Theirs', tags: ['AMD'] });
    });
    await eventually(async () => assert.equal(await row.getByLabel('Instrument').inputValue(), 'ES'));
    assert.equal(await row.getByLabel('Setup').inputValue(), 'PO3');
    await eventually(async () => assert.equal(await row.getByLabel('Notes', { exact: true }).inputValue(), 'Mine\nTheirs'));
    await row.locator('.tag-chip', { hasText: 'AMD' }).waitFor();
    await flush(page);
    const [trade] = await recorded(page);
    assert.deepEqual([trade.instrument, trade.notes], ['ES', 'Mine\nTheirs']);
  },

  async 'a text of a trade keeps what two tabs write in it'() {
    const page = await openTrades();
    await page.evaluate(async () => store.trades.create((await day()).id, { setup: 'First lnog\nSecond\nThird' }));
    const other = await page.context().newPage();
    await visit(other);
    await other.evaluate(() => mount('createTrades'));
    for (const each of [page, other]) await each.locator('.trade-toggle').click();
    const [a, b] = [page, other].map((each) => each.getByLabel('Setup', { exact: true }));
    await a.evaluate((node) => { node.focus(); node.setSelectionRange(17, 17); });
    const typing = page.keyboard.type(' chance at the open because of news that came late', { delay: 75 });
    await page.waitForTimeout(500);
    await b.fill('First long\nSecond');
    await typing;
    const wanted = 'First long\nSecond chance at the open because of news that came late';
    for (const field of [a, b]) await eventually(async () => assert.equal(await field.inputValue(), wanted));
    assert.equal(await a.evaluate((node) => node.selectionStart), wanted.length);
    await flush(page);
    assert.equal((await recorded(page))[0].setup, wanted);
  },

  async 'a failed save says so and can be tried again'() {
    const page = await openTrades();
    const row = await addTrade(page);
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      window.mend = () => { IDBObjectStore.prototype.put = put; };
      IDBObjectStore.prototype.put = () => { throw new DOMException('Full', 'QuotaExceededError'); };
    });
    await row.getByLabel('Setup').fill('OTE');
    await row.getByLabel('Setup').blur();
    await row.getByText('Not saved.').waitFor();
    assert.equal(await flush(page), false);
    await page.evaluate(() => mend());
    await row.getByRole('button', { name: 'Try again' }).click();
    await row.getByText('Saved', { exact: true }).waitFor();
    assert.equal((await recorded(page))[0].setup, 'OTE');
  },

  async 'tags are chosen, added once and taken off the list'() {
    const page = await openTrades();
    const row = await addTrade(page);
    const chip = (name) => row.locator('.tag-chip').getByText(name, { exact: true });
    await row.getByRole('button', { name: 'Choose tags' }).click();
    await chip('AMD').press('Space');
    assert.equal(await chip('AMD').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'AMD');
    await row.getByLabel('New tag').fill('amd');
    await row.getByLabel('New tag').press('Enter');
    // Entered while the one before is still being stored.
    await row.getByLabel('New tag').evaluate((node) => {
      for (const name of ['amd', 'ote']) {
        node.value = name;
        node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
    });
    await row.getByLabel('New tag').fill('Turtle soup');
    await row.getByRole('button', { name: 'Add tag' }).click();
    await eventually(async () => assert.equal(await chip('Turtle soup').getAttribute('aria-pressed'), 'true'));
    await flush(page);
    assert.deepEqual((await recorded(page))[0].tags, ['AMD', 'OTE', 'Turtle soup']);
    assert.equal(await page.evaluate(async () => (await store.tags.list()).length), 17);
    await chip('OTE').click();
    await row.getByRole('button', { name: 'Edit list' }).click();
    await row.getByRole('button', { name: 'Take AMD off the list' }).click();
    await eventually(async () => assert.equal(await chip('AMD').count(), 0));
    await row.getByRole('button', { name: 'Finish editing' }).click();
    await row.getByRole('button', { name: 'Done choosing tags' }).click();
    assert.deepEqual(await row.locator('.tag-chip').allInnerTexts(), ['AMD', 'Turtle soup']);
    await flush(page);
    assert.deepEqual((await recorded(page))[0].tags, ['AMD', 'Turtle soup']);
    assert.equal(await page.evaluate(async () => (await store.tags.list()).includes('AMD')), false);
  },

  async 'a list field takes words by Enter, comma, leaving and suggestion'() {
    const page = await open();
    await page.evaluate(() => mount('createListField', { label: 'Instruments', value: ['CL'], suggestions: ['NQ', 'ES'] }));
    const box = page.getByLabel('Instruments', { exact: true });
    await box.pressSequentially('nq,');
    await box.pressSequentially('Gold');
    await box.press('Enter');
    await box.fill('gold');
    await box.press('Enter');
    await box.fill('YM');
    await box.blur();
    await box.fill('E');
    await page.getByRole('button', { name: 'ES', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => calls.at(-1)), ['CL', 'NQ', 'Gold', 'YM', 'ES']);
    assert.equal(await page.getByRole('button', { name: 'NQ', exact: true }).getAttribute('aria-pressed'), 'true');
    await page.getByRole('button', { name: 'Remove Gold' }).press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), 'Remove YM');
    await page.getByRole('button', { name: 'NQ', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => calls.at(-1)), ['CL', 'YM', 'ES']);
    await page.evaluate(() => { calls.length = 0; part.set(['ES']); });
    assert.equal(await page.getByRole('button', { name: /Remove/ }).count(), 0);
    assert.deepEqual(await page.evaluate(() => calls), []);
  },

  async 'screenshots are added, refused, sorted, captioned and deleted'() {
    const page = await open();
    await page.evaluate(() => mount('createGallery', { title: 'Screenshots' }));
    const files = page.locator('input[type=file]');
    const add = async (kind, ...list) => {
      await page.getByLabel('Kind of the images being added').selectOption(kind);
      await files.setInputFiles(list);
    };
    await add('exit', await picture(page, 'x.png'));
    await add('premarket', await picture(page, 'a.png'), await picture(page, 'b.png', 200, 300),
      { name: 'evil.svg', mimeType: 'image/png', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') },
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }, await picture(page, 'c.png'));
    const thumbs = page.locator('.gallery-thumb');
    await eventually(async () => assert.equal(await thumbs.count(), 4));
    await page.getByText('evil.svg was not added. Only PNG').waitFor();
    await page.getByText('notes.txt was not added.').waitFor();
    assert.deepEqual(await page.locator('.gallery-kind').allInnerTexts(), ['Premarket', 'Exit']);
    await eventually(async () => assert.equal(await page.locator('.gallery-image[src^="blob:"]').count(), 4));
    const sizes = await page.locator('.gallery-frame').evaluateAll((all) => all.map((n) => `${n.offsetWidth}x${n.offsetHeight}`));
    assert.equal(new Set(sizes).size, 1);
    await page.waitForTimeout(300);

    const list = () => page.evaluate(async () => (await store.images.list({ journalId: (await day()).id })).map((i) => [i.id, i.kind, i.caption]));
    const before = await list();
    const ofKind = (all, kind) => all.filter((i) => i[1] === kind).map((i) => i[0]);
    const [a, b, c] = ofKind(before, 'premarket');

    // The keyboard: open, walk, name, move.
    await thumbs.first().press('Enter');
    const dialog = page.locator('dialog');
    await dialog.getByText('Premarket 1 of 3').waitFor();
    await page.keyboard.press('ArrowRight');
    await dialog.getByText('Premarket 2 of 3').waitFor();
    await dialog.getByLabel('Caption').fill('Draw on liquidity');
    await dialog.getByLabel('Caption').press('ArrowLeft'); // moves the cursor, not the image
    await dialog.getByText('Premarket 2 of 3').waitFor();
    await dialog.getByRole('button', { name: 'Earlier' }).press('Enter');
    await dialog.getByText('Premarket 1 of 3').waitFor();
    assert.deepEqual(ofKind(await list(), 'premarket'), [b, a, c]);
    await shot(page, 'preview-1440');
    await dialog.getByRole('button', { name: 'Previous' }).click(); // round to the last, the exit
    assert.equal(await dialog.getByLabel('Kind', { exact: true }).inputValue(), 'exit');
    await dialog.getByLabel('Kind', { exact: true }).selectOption('post-trade');
    await dialog.locator('.gallery-where').getByText('Post-trade analysis').waitFor();
    await dialog.getByRole('button', { name: 'Delete image' }).click();
    await page.locator('dialog').last().getByRole('button', { name: 'Delete', exact: true }).click();
    await eventually(async () => assert.equal(await thumbs.count(), 3));
    await dialog.getByText('Premarket 3 of 3').waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.match(await page.evaluate(() => document.activeElement.ariaLabel), /^Open Premarket image 3 of 3/);
    assert.equal((await list()).find(([id]) => id === b)[2], 'Draw on liquidity');

    // By dragging: the last before the first.
    await page.locator('.gallery-item').nth(2).dragTo(page.locator('.gallery-item').first(), { targetPosition: { x: 10, y: 40 } });
    await eventually(async () => assert.deepEqual(ofKind(await list(), 'premarket'), [c, b, a]));

    // Dropped and pasted files.
    for (const type of ['drop', 'paste']) {
      await page.locator('.gallery').evaluate(async (node, name) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 9, height: 9 });
        canvas.getContext('2d').fillRect(0, 0, 9, 9);
        const blob = await new Promise((resolve) => { canvas.toBlob(resolve); });
        const data = new DataTransfer();
        data.items.add(new File([blob], `${name}.png`, { type: 'image/png' }));
        node.querySelector('button').dispatchEvent(name === 'drop'
          ? new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })
          : new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      }, type);
      await eventually(async () => assert.equal(await thumbs.count(), type === 'drop' ? 4 : 5));
    }

    // Every address given out is taken back.
    // A thumbnail is given its address once it is seen, which may be a moment after it is there.
    await page.waitForFunction(() => [...document.querySelectorAll('.gallery-image')].every((img) => img.src));
    const left = await page.evaluate(async () => {
      const src = [...document.querySelectorAll('.gallery-image')].map((img) => img.src);
      const alive = async () => (await Promise.all(src.map((url) => new Promise((resolve) => {
        Object.assign(new Image(), { onload: () => resolve(1), onerror: () => resolve(0), src: url });
      })))).reduce((sum, n) => sum + n, 0);
      const before = await alive();
      part.destroy();
      return [before === src.length && before > 0, await alive()];
    });
    assert.deepEqual(left, [true, 0]);
    expect(/ERR_FILE_NOT_FOUND/);
  },

  async 'images of a trade are its own, and go with it'() {
    const page = await openTrades();
    const row = await addTrade(page);
    await row.locator('input[type=file]').setInputFiles([await picture(page, 'a.png'), await picture(page, 'b.png')]);
    assert.equal(await flush(page), true);
    assert.equal(await row.locator('.gallery-thumb').count(), 2);
    const found = () => page.evaluate(async () => {
      const journalId = (await day()).id;
      const [trade] = await recorded();
      const all = await store.images.list({ journalId });
      return [all.length, all.every((image) => image.tradeId === trade?.id && image.kind === 'entry'),
        (await store.images.list({ journalId, tradeId: null })).length];
    });
    assert.deepEqual(await found(), [2, true, 0]);
    // Images that nothing is written beside are not folded away either.
    await visit(page);
    await page.evaluate(() => mount('createTrades'));
    await page.locator('.trade-toggle').click();
    await row.locator('.gallery-thumb').nth(1).waitFor();
    await row.getByRole('button', { name: 'Delete trade' }).click();
    await page.locator('dialog').getByRole('button', { name: 'Delete trade' }).click();
    await page.getByText('No trades recorded.').waitFor();
    assert.deepEqual(await found(), [0, true, 0]);
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Add trade');
  },

  async 'an image pasted while writing about a trade is one of its screenshots'() {
    const context = { permissions: ['clipboard-read', 'clipboard-write'] };
    for (const more of [{}, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]) {
      const page = await openTrades({ ...context, ...more });
      const row = await addTrade(page);
      const copy = (others = {}) => page.evaluate(async (all) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 60, height: 40 });
        canvas.getContext('2d').fillRect(0, 0, 60, 40);
        const png = await new Promise((resolve) => { canvas.toBlob(resolve); });
        const items = Object.entries(all).map(([type, text]) => [type, new Blob([text], { type })]);
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png, ...Object.fromEntries(items) })]);
      }, others);
      await copy();
      const notes = row.getByLabel('Notes', { exact: true });
      await notes.focus();
      await page.keyboard.press('Control+v');
      await page.getByText('Image added to trade 1.').waitFor();
      const count = () => page.evaluate(async () => {
        const [trade] = await recorded();
        return (await store.images.list({ journalId: trade.journalId, tradeId: trade.id })).length;
      });
      assert.equal(await count(), 1);
      await copy({ 'text/plain': 'a b', 'text/html': '<table><tr><td>a b</td></tr></table>' });
      await page.keyboard.press('Control+v');
      await page.getByText('The words were pasted and the picture left out.').waitFor();
      assert.deepEqual([await notes.inputValue(), await count()], ['a b', 1]);
      await notes.evaluate((node) => {
        const data = new DataTransfer();
        data.items.add(new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' }));
        node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      });
      await page.locator('.ui-notice', { hasText: 'report.pdf was not added. Only PNG' }).waitFor();
      assert.equal(await count(), 1);
      // An image of a page here comes as its id, without a file.
      const html = (id) => notes.evaluate((node, image) => {
        const data = new DataTransfer();
        data.setData('text/html', `<figure data-image="${image}"></figure>`);
        node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      }, id);
      const shown = await page.evaluate(async () => (await store.images.list({ journalId: (await day()).id }))[0].id);
      await html(shown);
      await eventually(async () => assert.equal(await count(), 2));
      await html('not-here');
      await page.getByText('That could not be pasted.').waitFor();
      assert.equal(await count(), 2);
    }
  },

  async 'the parts work together on the page of a day'() {
    const page = await open();
    const id = await page.evaluate(async () => (await day()).id);
    await page.goto(at('index.html#journal/2026-12-10'));
    await page.getByRole('button', { name: 'Add trade' }).click();
    await page.locator('.trade-row').getByLabel('Instrument').pressSequentially('NQ');
    await page.locator('.trade-row').getByLabel('Realized P&L').pressSequentially('350');
    await page.evaluate(() => { location.hash = '#journal'; }); // away at once
    await eventually(async () => {
      const [trade] = await page.evaluate(async (key) => (await import('/js/data/store.js')).trades.list(key), id);
      assert.deepEqual([trade.instrument, trade.pnlCents], ['NQ', 35000]);
    });
    await page.evaluate(() => { location.hash = '#journal/2026-12-10'; });
    await page.locator('.trade-toggle').scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    await shot(page, 'page-1440');
    assert.equal(await page.getByRole('textbox', { name: 'Journal page' }).count(), 1);
    assert.equal(await page.getByRole('heading', { name: 'Done for the day?' }).count(), 1);
  },

  async 'nothing is wider than the page, and touch targets are large enough'() {
    for (const width of [320, 390, 768, 1440]) {
      const touch = width < 1000;
      const page = await openTrades({ viewport: { width, height: width < 700 ? 844 : 900 }, hasTouch: touch, isMobile: touch });
      await page.evaluate(async () => {
        const { id } = await day();
        const long = 'Accumulation, manipulation and distribution into the New York open';
        const first = await store.trades.create(id, {
          instrument: 'NQ', direction: 'long', session: 'New York AM', setup: long, pnlCents: 125050, r: '2.1',
          entry: '21450.25', stop: '21430', target: '21500', exit: '21492.75', size: '2', tags: ['AMD', 'Judas swing', 'W'.repeat(90)],
          trigger: 'One-minute shift after the sweep of the London low.', hypothetical: 'Held to the target, 2.5R.',
        });
        await store.trades.create(id, { instrument: 'ES', direction: 'short', session: 'London', setup: 'OTE', pnlCents: -20000, r: '-1' });
        await store.trades.create(id, { instrument: 'M'.repeat(60), pnlCents: 0, session: 'S'.repeat(60) });
        await store.trades.create(id, {});
        window.first = first.id;
      });
      await eventually(async () => assert.equal(await page.locator('.trade-row').count(), 4));
      await shot(page, `rows-${width}`);
      await page.locator('.trade-toggle').first().click();
      const row = page.locator('.trade-row').first();
      await row.locator('input[type=file]').setInputFiles([await picture(page, 'a.png', 1600, 900), await picture(page, 'b.png', 900, 1600, '#8e1b1f')]);
      await flush(page);
      await row.getByLabel('Kind of').selectOption('exit');
      await row.locator('input[type=file]').setInputFiles([await picture(page, 'c.png', 1600, 900)]);
      await flush(page);
      await shot(page, `form-${width}`);
      assert.deepEqual(await overflow(page), { by: 0, wide: [] }, `${width}`);
      await row.getByRole('button', { name: 'Choose tags' }).click();
      await row.locator('.gallery-add').scrollIntoViewIfNeeded();
      await eventually(async () => assert.ok(await row.locator('.gallery-image').first().evaluate((img) => img.naturalWidth > 0)));
      await page.waitForTimeout(150);
      await shot(page, `form-end-${width}`);
      assert.deepEqual(await overflow(page), { by: 0, wide: [] }, `${width} with tags`);
      if (touch) {
        const small = await page.locator('.trade-day button:visible, .trade-day input:visible, .trade-day select:visible')
          .evaluateAll((all) => all.filter((n) => n.getBoundingClientRect().height < 43.5).map((n) => n.outerHTML.slice(0, 120)));
        assert.deepEqual(small, []);
      }
      await row.locator('.gallery-thumb').first().click();
      await page.locator('.gallery-large').waitFor();
      await page.waitForTimeout(450);
      await shot(page, `preview-${width}`);
      assert.deepEqual(await overflow(page), { by: 0, wide: [] }, `${width} preview`);
    }
  },

  async 'what cannot be stored is there again on the same trade, marked, and never in the record'() {
    const page = await openTrades();
    const long = 'x'.repeat(20001);
    const row = await addTrade(page);
    await row.getByLabel('Entry', { exact: true }).fill('20000');
    await flush(page);
    await row.getByLabel('Entry', { exact: true }).fill('bad');
    await row.getByLabel('Mistakes', { exact: true }).fill(long);
    await row.getByLabel('Setup').fill('AMD');
    const again = async () => {
      await page.evaluate(async () => { const old = part; await old.flush(); old.destroy(); await mount('createTrades'); });
      await page.locator('.trade-row.is-wrong').waitFor(); // also before it is opened
      await page.locator('.trade-toggle').click();
    };
    await again();
    const entry = page.getByLabel('Entry', { exact: true });
    assert.ok(await entry.isVisible(), 'not folded away');
    assert.equal(await entry.inputValue(), 'bad');
    assert.equal(await entry.getAttribute('aria-invalid'), 'true');
    assert.equal(await page.getByLabel('Mistakes', { exact: true }).inputValue(), long);
    await page.getByText('Mistakes is too long').waitFor();
    const now = async () => (await recorded(page)).map((t) => [t.entry, t.mistakes, t.setup]);
    assert.deepEqual(await now(), [['20000', '', 'AMD']]);
    // And after a reload, until each is put right.
    await visit(page);
    await page.evaluate(() => mount('createTrades'));
    await page.locator('.trade-row.is-wrong .trade-toggle').click();
    assert.equal(await entry.inputValue(), 'bad');
    await entry.fill('20,001');
    await page.getByLabel('Mistakes', { exact: true }).fill('Short');
    await flush(page);
    assert.deepEqual(await now(), [['20001', 'Short', 'AMD']]);
    assert.equal(await page.locator('.trade-row.is-wrong').count(), 0);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('aevum-drafts')), null);
    // A deleted trade takes them with it.
    await entry.fill('bad');
    await page.getByRole('button', { name: 'Delete trade' }).click();
    await page.locator('dialog').getByRole('button', { name: 'Delete trade' }).click();
    await page.getByText('No trades recorded.').waitFor();
    assert.equal(await page.evaluate(() => sessionStorage.getItem('aevum-drafts')), null);
  },
};

run(tests);
