// When writing is stored: node tests/autosave.test.cjs [words of a name]
// js/sections/journal/autosave.js alone, in a page whose clock only moves when it is told to.
// Needs Playwright, which only the tests use.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const server = http.createServer((request, response) => {
  const { pathname } = new URL(request.url, 'http://x');
  const isPage = pathname === '/';
  fs.readFile(path.join(ROOT, isPage ? 'index.html' : pathname), (error, body) => {
    response.writeHead(error ? 404 : 200, { 'content-type': isPage ? 'text/html' : 'text/javascript' });
    response.end(isPage ? '<title>blank</title><textarea></textarea>' : body);
  });
});

let browser;
let address;

/** A page with an autosave whose saves take `slow` ms. window.saves: { at, value, running } for each. */
async function open({ slow = 0 } = {}) {
  const page = await browser.newPage();
  await page.clock.install({ time: 0 });
  await page.goto(address);
  await page.clock.pauseAt(1000);
  await page.evaluate(async (takes) => {
    const { createAutosave } = await import('/js/sections/journal/autosave.js');
    window.saves = [];
    window.states = [];
    window.broken = false;
    let running = 0;
    const start = performance.now();
    window.now = () => Math.round(performance.now() - start);
    window.autosave = createAutosave({
      async save(patch) {
        running += 1;
        saves.push({ at: now(), value: patch.notes, running });
        if (takes) await new Promise((resolve) => { setTimeout(resolve, takes); });
        running -= 1;
        if (broken) throw new Error('No room');
      },
      onState: (state) => states.push(state),
    });
    const control = document.querySelector('textarea');
    autosave.bind({ control, setError() {} }, 'notes');
    window.type = (text, isComposing = false) => {
      control.value += text;
      control.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing }));
    };
    window.compose = (type) => control.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
  }, slow);
  return page;
}

/** One letter every `gap` ms, `count` times. */
async function typing(page, count, gap = 100, isComposing = false) {
  for (let i = 0; i < count; i += 1) {
    await page.evaluate((flag) => type('x', flag), isComposing);
    await page.clock.runFor(gap);
  }
}
const saves = (page) => page.evaluate(() => saves);
const lengths = (all) => all.map(({ value }) => value.length);

const tests = {
  async 'a pause of half a second stores, once'() {
    const page = await open();
    await typing(page, 3);
    await page.clock.runFor(350);
    assert.equal((await saves(page)).length, 0);
    await page.clock.runFor(5000);
    assert.deepEqual((await saves(page)).map(({ at, value }) => [at, value]), [[700, 'xxx']]);
    assert.equal(await page.evaluate(() => states.at(-1)), 'saved');
  },

  async 'typing without a pause is stored every two seconds all the same'() {
    const page = await open();
    await typing(page, 65);
    const all = await saves(page);
    assert.equal(all.length, 3);
    assert.ok(all[0].at >= 1900 && all[0].at <= 2050, `the first after ${all[0].at} ms`);
    for (const [i, { at }] of all.entries()) if (i) assert.ok(at - all[i - 1].at <= 2150, 'too long between two');
    await page.clock.runFor(600);
    assert.equal((await saves(page)).at(-1).value.length, 65);
  },

  async 'saves never overlap, stay in order, and what is typed meanwhile keeps its pause'() {
    const page = await open({ slow: 700 });
    await typing(page, 60);
    await page.clock.runFor(3000);
    const all = await saves(page);
    assert.ok(all.every(({ running }) => running === 1), 'two at once');
    assert.deepEqual(lengths(all), [...lengths(all)].sort((a, b) => a - b));
    assert.equal(all.at(-1).value.length, 60);
    assert.ok(all.length <= 4, `${all.length} saves in six seconds`);

    // Slower than the two seconds: the next one waits for it.
    const slow = await open({ slow: 3000 });
    await typing(slow, 80);
    await slow.clock.runFor(8000);
    const late = await saves(slow);
    assert.ok(late.every(({ running }) => running === 1), 'two at once');
    assert.equal(late.at(-1).value.length, 80);
  },

  async 'leaving in the middle of a save stores everything'() {
    const page = await open({ slow: 700 });
    await typing(page, 22);
    await page.evaluate(() => { type('yz'); window.left = autosave.flush().then((all) => { window.all = all; }); });
    await page.clock.runFor(2000);
    assert.equal(await page.evaluate(() => window.all), true);
    assert.match((await saves(page)).at(-1).value, /yz$/);
    assert.equal(await page.evaluate(() => autosave.pending), false);
    // And afterwards the pause counts again.
    const before = (await saves(page)).length;
    await typing(page, 5);
    assert.equal((await saves(page)).length, before);
  },

  async 'a word being put together is not stored in full flow, but right after it, or after a pause'() {
    const page = await open();
    await page.evaluate(() => compose('compositionstart'));
    await typing(page, 30, 100, true);
    assert.equal((await saves(page)).length, 0);
    await page.evaluate(() => compose('compositionend'));
    await page.clock.runFor(10);
    assert.deepEqual(lengths(await saves(page)), [30]);
    // Some keyboards never end the last word: a pause is enough, as it always was.
    await page.evaluate(() => compose('compositionstart'));
    await typing(page, 3, 100, true);
    await page.clock.runFor(500);
    assert.deepEqual(lengths(await saves(page)), [30, 33]);
  },

  async 'what could not be stored is kept and goes with the next change'() {
    const page = await open();
    await page.evaluate(() => { broken = true; });
    await typing(page, 1, 600);
    assert.equal(await page.evaluate(() => states.at(-1)), 'error');
    assert.equal(await page.evaluate(() => autosave.pending), true);
    await page.evaluate(() => { broken = false; autosave.set('other', 1); });
    await page.clock.runFor(10);
    assert.equal((await saves(page)).at(-1).value, 'x');
    assert.equal(await page.evaluate(() => states.at(-1)), 'saved');
  },

  async 'what others store is put into a followed text, and what is sent says what it was written on'() {
    const page = await open();
    await page.evaluate(async () => {
      const { createAutosave } = await import('/js/sections/journal/autosave.js');
      const control = document.body.appendChild(document.createElement('textarea'));
      window.sent = [];
      window.answer = null; // what the store makes of it, if not what it was sent
      window.slow = 0;
      window.followed = createAutosave({
        async save(patch, seen) {
          sent.push([patch.missed, seen.missed]);
          if (slow) await new Promise((resolve) => { setTimeout(resolve, slow); });
          if (broken) throw new Error('No room');
          return { missed: answer ?? patch.missed };
        },
      });
      followed.bind({ control, setError() {} }, 'missed', { value: 'one\ntwo' });
      control.focus();
      window.write = (text) => {
        control.setRangeText(text, control.selectionStart, control.selectionEnd, 'end');
        control.dispatchEvent(new InputEvent('input', { bubbles: true }));
      };
      window.field = control;
      control.setSelectionRange(7, 7);
    });
    const now = () => page.evaluate(() => [field.value, field.selectionStart]);
    const last = () => page.evaluate(() => sent.at(-1));

    // Before it is sent.
    await page.evaluate(() => { write(' a'); followed.take({ missed: 'ONE\nnew\ntwo' }); });
    assert.deepEqual(await now(), ['ONE\nnew\ntwo a', 13]);
    await page.clock.runFor(600);
    assert.deepEqual(await last(), ['ONE\nnew\ntwo a', 'ONE\nnew\ntwo']);

    // The store answers with more than was sent, while the typing goes on.
    await page.evaluate(() => { slow = 300; answer = 'ONE\ntwo ab'; write('b'); });
    await page.clock.runFor(600);
    await page.evaluate(() => write('c'));
    await page.evaluate(() => followed.take({ missed: 'read before it was stored' })); // not to be shown
    await page.clock.runFor(300);
    assert.deepEqual(await now(), ['ONE\ntwo abc', 11]);
    await page.evaluate(() => { answer = null; });
    await page.clock.runFor(1000);
    assert.deepEqual(await last(), ['ONE\ntwo abc', 'ONE\ntwo ab']);
    assert.deepEqual(await now(), ['ONE\ntwo abc', 11]);

    // A save that fails: the base stays, until something else is shown.
    await page.evaluate(() => { slow = 0; broken = true; write('d'); });
    await page.clock.runFor(600);
    await page.evaluate(() => { followed.take({ missed: 'two abc\nend' }); broken = false; });
    assert.deepEqual(await now(), ['two abcd\nend', 8]);
    await page.clock.runFor(600);
    assert.deepEqual(await last(), ['two abcd\nend', 'two abc\nend']);

    // The line someone is on gives way only once they have stopped; an older reading never counts.
    assert.equal(await page.evaluate(() => followed.take({ missed: 'old' }, followed.edition - 1)), false);
    await page.evaluate(() => followed.take({ missed: 'two ABCD\nend' }));
    await page.clock.runFor(1000);
    assert.deepEqual(await now(), ['two abcd\nend', 8]);
    await page.clock.runFor(4000);
    assert.deepEqual(await now(), ['two ABCD\nend', 8]);
  },
};

(async () => {
  const words = process.argv.slice(2).join(' ').toLowerCase().split(/\s+/);
  const chosen = Object.entries(tests).filter(([name]) => words.every((word) => name.toLowerCase().includes(word)));
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  address = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
  let failed = 0;
  for (const [name, run] of chosen) {
    try {
      await run();
      console.log(`ok    ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL  ${name}\n      ${error.stack.split('\n').slice(0, 14).join('\n      ')}`);
    }
  }
  await browser.close();
  server.close();
  console.log(chosen.length === 0 ? 'no test has that in its name' : failed ? `${failed} failed` : 'all passed');
  process.exitCode = failed || !chosen.length ? 1 : 0;
})();
