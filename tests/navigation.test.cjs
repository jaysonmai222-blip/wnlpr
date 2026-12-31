// Goes from the dashboard to every section and back in a real browser: node tests/navigation.test.cjs
// Sections and most objects are stand-ins, so this tests the way there and nothing else.
// Needs Playwright, as tests/entrance.test.cjs does; words after the name pick out tests.

const assert = require('node:assert/strict');
const { AsyncLocalStorage } = require('node:async_hooks');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
// The drawing is done by the processor here, and is slow: two at once are the most.
const AT_ONCE = Math.max(1, Math.min(2, os.availableParallelism() - 1));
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

// A door that opens on blank paper: the least an object can be. See docs/PLATFORM.md.
const OBJECT = `
  import { THREE, PALETTE, release, smooth } from './studio.js';
  export function createStandIn() {
    window.made = (window.made ?? 0) + 1;
    const group = new THREE.Group();
    const box = (w, h, d, color) => new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color }));
    const hinge = new THREE.Group();
    const leaf = box(0.74, 0.98, 0.04, '#ff0000');
    leaf.position.x = 0.37;
    hinge.add(leaf);
    hinge.position.set(-0.37, 0, 0.1);
    const page = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.94), new THREE.MeshBasicMaterial({ color: PALETTE.page }));
    page.position.z = 0.081;
    group.add(box(0.76, 1, 0.16, '#ff0000'), hinge, page);
    const position = new THREE.Vector3();
    const normal = new THREE.Vector3(0, 0, 1);
    const up = new THREE.Vector3(0, 1, 0);
    return {
      group, width: 0.76, duration: 2400,
      seek(ms) { hinge.rotation.y = -2 * smooth(300, 2400, ms); },
      focus() { page.getWorldPosition(position); return { position, normal, up, width: 0.7, height: 0.94 }; },
      approach(p) { page.material.color.set(PALETTE.page).lerp(new THREE.Color(PALETTE.paper), p); },
      dispose() { window.freed = (window.freed ?? 0) + 1; release(group); },
    };
  }`;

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

// The voyage as it is, with a hand on it.
const HANDLE = `
  import * as real from './voyage.js?real';
  export function createVoyages(options) {
    const voyages = window.voyages = real.createVoyages(options);
    const { play } = voyages;
    voyages.play = (...given) => {
      window.plays = (window.plays ?? 0) + 1;
      return play(...given).then((covered) => {
        if (covered) window.covered = (window.covered ?? 0) + 1;
        return covered;
      });
    };
    return voyages;
  }`;

/** object: the source of every object's module, null for a missing one, undefined for the real ones. */
async function open({ size = SMALL, hash = '', object = OBJECT, sections = section, init, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, ...options });
  running.getStore().push(context);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && page.errors.push(message.text()));
  if (init) await page.addInitScript(init);
  const script = (body) => (route) => (body === null
    ? route.abort() : route.fulfill({ contentType: 'text/javascript', body }));
  await page.route(/\/js\/voyage\.js$/, script(HANDLE));
  if (object !== undefined) await page.route(/\/js\/objects\/(book|calendar|vault|forge)\.js/, script(object));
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
    voyage: document.querySelectorAll('canvas.voyage').length,
    left: document.querySelectorAll('.voyage-shade, .is-chosen, [aria-busy]').length,
    dimmed: [...document.querySelectorAll('#dashboard *')].filter((el) => el.style.opacity).length,
    current: document.querySelector('.shell-nav [aria-current="page"]')?.textContent,
    shown: Number(getComputedStyle(document.getElementById('shell')).opacity),
    inert: [document.getElementById('dashboard').inert, document.getElementById('shell').inert],
    focus: document.getElementById('shell').contains(document.activeElement),
    open: window.open_,
  }));
  assert.deepEqual(state, {
    voyage: 0, left: 0, dimmed: 0, current: name[0].toUpperCase() + name.slice(1), shown: 1, inert: [true, false], focus: true, open: 1,
  });
}

const card = (page, name) => page.locator(`.card[data-section="${name}"]`);
const count = (page, name) => page.evaluate((key) => window[key] ?? 0, name);
const focused = (page) => page.evaluate(() => document.activeElement.dataset.section);

async function press(page, name) {
  await card(page, name).click();
}

/** Presses a card and holds the voyage at its first moment. */
async function hold(page, name) {
  await page.waitForFunction(() => window.voyages);
  await page.evaluate(() => window.voyages.seek(0));
  await press(page, name);
  await page.waitForSelector('canvas.voyage', { state: 'attached', timeout: 20000 });
}

/** Where the red of the object is on screen at a moment, in CSS px; and one corner's colour. */
const look = (page, ms) => page.evaluate((at) => {
  voyages.seek(at === 'end' ? voyages.length : at);
  const canvas = document.querySelector('canvas.voyage');
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const context = copy.getContext('2d', { willReadFrequently: true });
  context.drawImage(canvas, 0, 0);
  const { data } = context.getImageData(0, 0, copy.width, copy.height);
  const box = { left: Infinity, top: Infinity, right: -1, bottom: -1 };
  let paper = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = data.subarray(i, i + 4);
    if (Math.abs(r - 242) < 2 && Math.abs(g - 236) < 2 && Math.abs(b - 224) < 2 && a === 255) paper++;
    if (a < 200 || r < g * 2 || r < 40) continue;
    const x = (i / 4) % copy.width;
    const y = Math.floor(i / 4 / copy.width);
    box.left = Math.min(box.left, x);
    box.right = Math.max(box.right, x);
    box.top = Math.min(box.top, y);
    box.bottom = Math.max(box.bottom, y);
  }
  return { box, paper: paper / (data.length / 4) };
}, ms);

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
    assert.equal(await count(page, 'plays'), 0);
    assert.deepEqual(page.errors, []);
  },

  async 'the object comes out of its own card, and ends as paper'() {
    for (const name of SECTIONS) {
      const page = await open();
      await toDashboard(page);
      const box = await card(page, name).boundingBox();
      await hold(page, name);
      for (const ms of [250, 500, 700]) {
        const { box: red } = await look(page, ms);
        assert.ok(red.right > red.left, `${name}: nothing is seen at ${ms} ms`);
        assert.ok(red.left >= box.x && red.right <= box.x + box.width && red.top >= box.y
          && red.bottom <= box.y + box.height, `${name}: outside its card at ${ms} ms`);
      }
      const { box: big } = await look(page, 2200);
      assert.ok(big.bottom - big.top > box.height * 1.1, `${name}: no larger than its card`);
      assert.ok(big.left >= 0 && big.right < SMALL[0] && big.top >= 0 && big.bottom < SMALL[1], `${name}: off the screen`);
      const { paper } = await look(page, 'end');
      assert.equal(paper, 1, `${name}: the end is not all paper`);
      await page.evaluate(() => voyages.seek(null));
      await onSection(page, name);
      assert.equal(await count(page, 'covered'), 1);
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
    await page.evaluate(() => voyages.seek(null));
    await onSection(page, 'journal');
    assert.equal(await count(page, 'plays'), 1);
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
    }
    assert.equal(await count(page, 'covered'), 3);
    await page.evaluate(() => voyages.rest()); // the pointer over a card has one more made ready
    await page.waitForFunction(() => window.made === window.freed);
    assert.equal(await page.locator('canvas:not(.scene canvas)').count(), 0);
    assert.equal(await count(page, 'open_'), 0);
    assert.deepEqual(page.errors, []);
  },

  async 'Back on the way returns to the dashboard'() {
    const page = await open();
    await toDashboard(page);
    await hold(page, 'calendar');
    await look(page, 1500);
    await page.goBack();
    await onDashboard(page);
    await page.waitForTimeout(450);
    assert.equal(await page.locator('canvas.voyage, .voyage-shade, .is-chosen').count(), 0);
    assert.equal(await page.locator('#shell').isVisible(), false);
    assert.equal(await count(page, 'open_'), 0);
    assert.equal(await card(page, 'journal').evaluate((el) => getComputedStyle(el.parentElement).opacity), '1');
    await page.evaluate(() => voyages.seek(null));
    await press(page, 'expenses'); // and it all works again
    await onSection(page, 'expenses');
    assert.deepEqual(page.errors, []);
  },

  async 'turning the screen on the way ends it early'() {
    const page = await open();
    await toDashboard(page);
    await hold(page, 'journal');
    await page.setViewportSize({ width: 460, height: 640 });
    await onSection(page, 'journal');
    assert.equal(await count(page, 'covered'), 0);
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
    assert.equal(await count(page, 'plays'), 0);
    assert.equal(await count(page, 'made'), 0);
    assert.deepEqual(page.errors, []);
  },

  async 'whatever breaks, the section still comes'() {
    const noWebGL = () => {
      const { getContext } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return kind.startsWith('webgl') ? null : getContext.call(this, kind, ...rest);
      };
    };
    const cases = {
      'no WebGL': { init: noWebGL },
      'missing object': { object: null },
      'object that throws': { object: 'export function createX() { throw new Error("broken"); }' },
      'object that breaks midway': { object: OBJECT.replace('seek(ms) {', 'seek(ms) { if (ms > 600 && document.querySelector("canvas.voyage")) throw new Error("broken");') },
    };
    for (const [kind, options] of Object.entries(cases)) {
      const page = await open(options);
      await toDashboard(page);
      await press(page, 'journal');
      await onSection(page, 'journal');
      assert.equal(await count(page, 'covered'), 0, kind);
      assert.ok(page.errors.some((text) => text.startsWith('AEVUM: the way to the page')), `${kind}: not noted`);
      await page.context().close();
    }
  },

  async 'losing the drawing context midway still arrives'() {
    const page = await open();
    await toDashboard(page);
    await hold(page, 'journal');
    await page.evaluate(() => document.querySelector('canvas.voyage').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
    await onSection(page, 'journal');
    assert.equal(await count(page, 'covered'), 0);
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
    assert.equal(await count(page, 'covered'), 1);
    await page.reload();
    await onSection(page, 'calendar');
    assert.deepEqual(page.errors, []);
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

  async 'the real objects play to the end'() {
    const names = { journal: 'book', calendar: 'calendar', expenses: 'vault', refinement: 'forge' };
    for (const [name, file] of Object.entries(names)) {
      if (!fs.existsSync(path.join(ROOT, `js/objects/${file}.js`))) continue;
      const page = await open({ size: [360, 300], object: undefined });
      await toDashboard(page);
      await hold(page, name);
      const { paper } = await look(page, 'end');
      assert.equal(paper, 1, `${name}: the end is not all paper`);
      await page.evaluate(() => voyages.seek(null));
      await onSection(page, name);
      assert.equal(await count(page, 'covered'), 1, name);
      assert.deepEqual(page.errors, []);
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
