// Goes from the dashboard to every section and back in a real browser: node tests/navigation.test.cjs
// Sections are stand-ins, so this tests the way there and nothing else.
// Needs Playwright, as tests/entrance.test.cjs does; words after the name pick out tests.

const assert = require('node:assert/strict');
const { AsyncLocalStorage } = require('node:async_hooks');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const AT_ONCE = Math.max(1, Math.min(4, os.availableParallelism() - 1));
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

const SECTIONS = ['journal', 'calendar', 'expenses', 'refinement'];
const SMALL = [640, 460];

let browser;
let address;
const running = new AsyncLocalStorage();

const section = (name) => `
  export function createSection({ body, go, detail }) {
    const title = document.createElement('h1');
    title.className = 'stand-in';
    title.textContent = '${name}:' + detail;
    body.append(title);
    window.open_ = (window.open_ ?? 0) + 1;
    window.go = go;
    return { update(next) { title.textContent = '${name}:' + next; }, destroy() { window.open_--; } };
  }`;

// Every zoom is counted, and stands still where window.held says, in ms.
const HANDLE = () => {
  const { animate } = Element.prototype;
  window.zoom = [];
  Element.prototype.animate = function (frames, options) {
    const animation = animate.call(this, frames, options);
    if (options.duration !== 850) return animation;
    if (this.matches('.dashboard-sheet') && 'transform' in frames[0]) {
      window.zooms = (window.zooms ?? 0) + 1;
      window.zoom = [];
    }
    window.zoom.push(animation);
    if (window.held !== undefined) {
      animation.pause();
      animation.currentTime = window.held;
    }
    return animation;
  };
};

async function open({ size = SMALL, hash = '', sections = section, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, ...options });
  running.getStore().push(context);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && page.errors.push(message.text()));
  await page.addInitScript(HANDLE);
  const script = (body) => (route) => (body === null
    ? route.abort() : route.fulfill({ contentType: 'text/javascript', body }));
  for (const name of sections ? SECTIONS : []) {
    await page.route(new RegExp(`/js/sections/${name}\\.js`), script(sections(name)));
  }
  await page.goto(address + hash);
  return page;
}

const screenIs = (page, name) => page.waitForFunction(
  (wanted) => document.documentElement.dataset.screen === wanted, name, { timeout: 40000 },
);

/** Past the entrance the quick way, then with movement allowed again unless it is unwanted. */
async function toDashboard(page, { calm = false } = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('.scene.is-painted');
  await page.click('.enter');
  await onDashboard(page);
  if (!calm) await page.emulateMedia({ reducedMotion: 'no-preference' });
}

async function onDashboard(page) {
  await screenIs(page, 'dashboard');
  await page.waitForFunction(() => !document.getElementById('dashboard').inert, null, { timeout: 20000 });
  assert.equal(new URL(page.url()).hash, '');
  assert.equal(await page.title(), 'AEVUM');
}

async function onSection(page, name, detail = '') {
  await page.waitForFunction(([wanted, text]) => document.documentElement.dataset.screen === 'section'
    && document.querySelector('.stand-in')?.textContent === text
    && document.title.toLowerCase().startsWith(wanted), [name, `${name}:${detail}`], { timeout: 40000 });
  await page.waitForTimeout(450);
  const state = await page.evaluate(() => ({
    left: document.querySelectorAll('.is-chosen, .is-arriving').length,
    moving: [document.querySelector('.dashboard-sheet'), document.getElementById('shell')]
      .filter((el) => getComputedStyle(el).transform !== 'none').length,
    current: document.querySelector('.shell-nav [aria-current="page"]')?.textContent,
    shown: Number(getComputedStyle(document.getElementById('shell')).opacity),
    inert: [document.getElementById('dashboard').inert, document.getElementById('shell').inert],
    focus: document.getElementById('shell').contains(document.activeElement),
    open: window.open_,
  }));
  assert.deepEqual(state, {
    left: 0, moving: 0, current: name[0].toUpperCase() + name.slice(1), shown: 1, inert: [true, false], focus: true, open: 1,
  });
}

const card = (page, name) => page.locator(`.card[data-section="${name}"]`);
const count = (page, name) => page.evaluate((key) => window[key] ?? 0, name);
const focused = (page) => page.evaluate(() => document.activeElement.dataset.section);

async function press(page, name) {
  await card(page, name).click();
}

/** Presses a card and holds the zoom at one moment; go() lets it run on. */
async function hold(page, name, ms = 0) {
  await page.evaluate((at) => { window.held = at; window.zoom = []; }, ms);
  await press(page, name);
  await page.waitForFunction(() => window.zoom.length > 3);
}
/** Nothing of a zoom is left on the dashboard. */
const untouched = async (page) => assert.equal(await page.evaluate(() => (
  [...document.querySelectorAll('.dashboard-sheet, .dashboard-mist, .card-heading, .card-text')]
    .filter((el) => getComputedStyle(el).opacity !== '1' || getComputedStyle(el).transform !== 'none').length)), 0);
const seek = (page, ms) => page.evaluate((at) => window.zoom.forEach((each) => { each.currentTime = at; }), ms);
const go = (page) => page.evaluate(() => { delete window.held; window.zoom.forEach((each) => each.play()); });

async function checkFits(page, where) {
  const over = await page.evaluate(() => [...document.querySelectorAll('html, body, .shell, .shell-sheet')]
    .filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className || el.localName));
  assert.deepEqual(over, [], `${where} is wider than the screen`);
  const outside = await page.evaluate(() => [...document.querySelectorAll('.shell-header a')].filter((el) => {
    const { left, right } = el.getBoundingClientRect();
    return left < 0 || right > innerWidth;
  }).length);
  assert.equal(outside, 0, `${where}: part of the header is off the screen`);
  const lines = await page.evaluate(() => new Set([...document.querySelectorAll('.shell-link')].map((el) => el.offsetTop)).size);
  assert.equal(lines, 1, `${where}: the sections do not fit on one line`);
}

const tests = {
  async 'Back and Forward, links and typed addresses'() {
    const page = await open();
    await toDashboard(page, { calm: true });
    await press(page, 'journal');
    await onSection(page, 'journal');
    await page.getByRole('link', { name: 'Calendar' }).click();
    await onSection(page, 'calendar');
    await page.evaluate(() => window.go('calendar', '2026-12'));
    await onSection(page, 'calendar', '2026-12');
    assert.equal(new URL(page.url()).hash, '#calendar/2026-12');
    await page.goBack();
    await onSection(page, 'calendar');
    await page.goBack();
    await onSection(page, 'journal');
    await page.goBack();
    await onDashboard(page);
    assert.equal(await focused(page), 'journal');
    await page.goForward();
    await onSection(page, 'journal');
    await page.evaluate(() => { location.hash = '#expenses'; });
    await onSection(page, 'expenses');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await onSection(page, 'expenses');
    await page.evaluate(() => { location.hash = '#nonsense'; });
    await screenIs(page, 'dashboard');
    assert.equal(await count(page, 'open_'), 0);
    assert.equal(await count(page, 'zooms'), 0);
    assert.deepEqual(page.errors, []);
  },

  async 'the page comes out of its own card and fills the screen'() {
    for (const size of [[1440, 900], [844, 390], [390, 844], [320, 568]]) {
      const page = await open({ size });
      await toDashboard(page);
      for (const name of SECTIONS) {
        await card(page, name).scrollIntoViewIfNeeded();
        const box = await card(page, name).boundingBox();
        await hold(page, name);
        const places = [];
        for (const ms of [0, 300, 500, 849]) {
          await seek(page, ms);
          places.push(await page.evaluate((id) => {
            const [a, b] = [document.getElementById('shell'), document.querySelector(`.card[data-section="${id}"]`)]
              .map((el) => el.getBoundingClientRect());
            // Where the page lies within the card, as shares of the card.
            return { width: a.width, x: (a.x - b.x) / b.width, y: (a.y - b.y) / b.height, w: a.width / b.width, h: a.height / b.height };
          }, name));
        }
        const where = `${name} at ${size.join('x')}`;
        assert.ok(Math.abs(places[0].width - places[0].w * box.width) < 1, `${where}: the card jumps`);
        for (const { x, y, w, h } of places) {
          assert.ok(x > -0.01 && y > -0.01 && x + w < 1.01 && y + h < 1.01, `${where}: outside its card`);
          assert.ok(Math.abs(x - places[0].x) < 0.01 && Math.abs(y - places[0].y) < 0.01, `${where}: slides within its card`);
        }
        assert.ok(places[1].width > places[0].width && Math.abs(places[3].width - size[0]) < 2, `${where}: does not fill the screen`);
        await go(page);
        await onSection(page, name);
        await page.goBack();
        await onDashboard(page);
      }
      assert.deepEqual(page.errors, []);
      await page.context().close();
    }
  },

  async 'a second press is ignored, and the page is locked meanwhile'() {
    const page = await open();
    await toDashboard(page);
    await hold(page, 'journal');
    assert.deepEqual(await page.evaluate(() => [document.documentElement.dataset.screen,
      document.getElementById('dashboard').inert, document.getElementById('shell').inert]), ['leaving', true, true]);
    const { x, y } = await card(page, 'calendar').boundingBox();
    await page.mouse.click(x + 20, y + 20);
    await page.evaluate(() => document.querySelector('.card[data-section="expenses"]').click());
    await go(page);
    await onSection(page, 'journal');
    assert.equal(await count(page, 'zooms'), 1);
    assert.deepEqual(page.errors, []);
  },

  async 'again and again, with nothing left behind'() {
    const page = await open();
    await toDashboard(page);
    for (const [i, name] of ['journal', 'refinement', 'journal'].entries()) {
      await press(page, name);
      await onSection(page, name);
      if (i % 2) await page.goBack();
      else await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
      await onDashboard(page);
      assert.equal(await focused(page), name);
      await untouched(page);
    }
    assert.equal(await count(page, 'zooms'), 3);
    assert.equal(await count(page, 'open_'), 0);
    assert.deepEqual(page.errors, []);
  },

  async 'Back on the way returns to the dashboard'() {
    const page = await open();
    await toDashboard(page);
    await hold(page, 'calendar', 400);
    await page.evaluate(() => { delete window.held; });
    await page.goBack(); // it turns round where it is
    await onDashboard(page);
    await page.waitForTimeout(450);
    assert.equal(await page.locator('.is-chosen, .is-arriving').count(), 0);
    assert.equal(await page.locator('#shell').isVisible(), false);
    assert.equal(await count(page, 'open_'), 0);
    await untouched(page);
    await press(page, 'expenses'); // and it all works again
    await onSection(page, 'expenses');
    assert.deepEqual(page.errors, []);
  },

  async 'turning the screen on the way still arrives'() {
    const page = await open();
    await toDashboard(page);
    await hold(page, 'journal');
    await page.setViewportSize({ width: 460, height: 640 });
    await go(page);
    await onSection(page, 'journal');
    assert.deepEqual(page.errors, []);
  },

  async 'less motion means a plain fade'() {
    const page = await open();
    await toDashboard(page, { calm: true });
    for (const name of SECTIONS) {
      await press(page, name);
      await onSection(page, name);
      await page.getByRole('link', { name: 'AEVUM, back to the dashboard' }).click();
      await onDashboard(page);
    }
    assert.equal(await count(page, 'zooms'), 0);
    assert.deepEqual(page.errors, []);
  },

  async 'if the zoom breaks, the section still comes'() {
    const page = await open();
    await toDashboard(page);
    await page.evaluate(() => {
      const { animate } = Element.prototype;
      Element.prototype.animate = function (frames, options) {
        if (options.duration === 850) throw new Error('broken');
        return animate.call(this, frames, options);
      };
    });
    await press(page, 'journal');
    await onSection(page, 'journal');
    assert.ok(page.errors.some((text) => text.startsWith('AEVUM: the way to the page')), 'not noted');
  },

  async 'a missing section says so, and lets one try again'() {
    let broken = true;
    const page = await open({ hash: '#journal', sections: null });
    await page.route(/\/js\/sections\/journal\.js/, (route) => (broken
      ? route.abort() : route.fulfill({ contentType: 'text/javascript', body: section('journal') })));
    await page.reload();
    await page.getByRole('alert').waitFor();
    broken = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.waitForFunction(() => document.querySelector('.stand-in')?.textContent === 'journal:');
  },

  async 'an address opens its section directly'() {
    const page = await open({ hash: '#journal/2026-12-10' });
    await onSection(page, 'journal', '2026-12-10');
    assert.equal(await page.locator('.scene').isVisible(), false);
    assert.equal(await page.locator('.scene.is-painted').count(), 0, 'the tree was painted');
    await page.getByRole('link', { name: 'Dashboard', exact: true }).click();
    await onDashboard(page);
    assert.equal(await card(page, 'journal').isVisible(), true);
    assert.equal(await focused(page), 'journal');
    await press(page, 'calendar');
    await onSection(page, 'calendar');
    assert.equal(await count(page, 'zooms'), 1);
    await page.reload();
    await onSection(page, 'calendar');
    assert.deepEqual(page.errors, []);
  },

  async 'index.html knows every section of the router'() {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const [, names] = /\^#\(([a-z|]+)\)/.exec(html);
    const page = await open();
    const known = await page.evaluate(async () => Object.keys((await import('/js/router.js')).TITLES));
    assert.deepEqual(names.split('|').sort(), known.sort());
  },

  async 'an unknown address is as none'() {
    for (const hash of ['#nowhere', '#journalist', '#constructor', '#dashboard']) {
      const page = await open({ hash, reducedMotion: 'reduce' });
      await page.waitForSelector('.scene.is-painted');
      assert.equal(await page.evaluate(() => document.documentElement.dataset.screen), 'entrance', hash);
      await page.click('.enter');
      await screenIs(page, 'dashboard');
      assert.deepEqual(page.errors, []);
      await page.context().close();
    }
  },

  async 'the header fits every width'() {
    for (const size of [[320, 568], [390, 844], [844, 390], [1440, 900]]) {
      const phone = size[0] < 1000;
      const page = await open({ size, hash: '#refinement', hasTouch: phone, isMobile: phone });
      await onSection(page, 'refinement');
      await checkFits(page, size.join('x'));
      await page.context().close();
    }
  },

};

(async () => {
  // Words after the file name pick out the tests that contain all of them.
  const words = process.argv.slice(2).join(' ').toLowerCase().split(/\s+/);
  const queue = Object.entries(tests)
    .filter(([name]) => words.every((word) => name.toLowerCase().includes(word)));
  if (!queue.length) {
    console.log('no test has that in its name');
    process.exitCode = 1;
    return;
  }
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  address = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
  let failed = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (queue.length) {
      const [name, run] = queue.shift();
      const start = Date.now();
      const contexts = [];
      try {
        await running.run(contexts, run);
        console.log(`ok    ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
      } catch (error) {
        failed++;
        console.log(`FAIL  ${name}\n      ${error.stack.split('\n').slice(0, 14).join('\n      ')}`);
      }
      await Promise.all(contexts.map((context) => context.close()));
    }
  }));
  await browser.close();
  server.close();
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exitCode = failed ? 1 : 0;
})();
