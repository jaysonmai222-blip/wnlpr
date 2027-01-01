// Walks from the entrance to the dashboard in a real browser: node tests/entrance.test.cjs

const assert = require('node:assert/strict');
const { NOWHERE, at, newPage, script, expect, becomes, run } = require('./helpers/web.cjs');

const CARDS = [
  ['Journal', 'Trades and daily observations.'],
  ['Calendar', 'Trading history and daily activity.'],
  ['Expenses', 'Prop firms, fees, subscriptions, and payouts.'],
  ['Refinement', 'Execution and discipline. Still being prepared.'],
];
const SIZES = [[1440, 900], [390, 844], [844, 390], [320, 568]];

// Counts the descents as they are played, without changing them.
const COUNTED = `
  import * as real from './descent.js?real';
  export function createDescent(options) {
    const descent = real.createDescent(options);
    const { play } = descent;
    descent.play = (...given) => {
      window.plays = (window.plays ?? 0) + 1;
      return play.apply(descent, given);
    };
    return descent;
  }`;

async function open({ descent = COUNTED, wait = 'painted', accounts, search = '', ...options } = {}) {
  const page = await newPage(options);
  await page.route(/\/js\/entrance\/descent\.js$/, script(descent));
  // What lies behind the cards is fetched ahead, and has a test of its own.
  await page.route(/\/js\/sections\//, script('export const createSection = () => ({ destroy() {} });'));
  if (accounts) await turnOnAccounts(page, accounts);
  await page.goto(at(search), { waitUntil: wait === 'commit' ? 'commit' : 'load' });
  if (wait === 'painted') await page.waitForSelector('.scene.is-painted');
  return page;
}

// Accounts at an address that does not exist. `door` is what openDoor() resolves to, `who` is
// somebody signed in already. The popup and the syncing are stood in for, and only counted.
async function turnOnAccounts(page, { door = false, who = null }) {
  await page.route(/\/js\/config\.js$/, script(`export const SUPABASE = { url: '${NOWHERE}', key: 'x' };`));
  await page.route(/accounts\.invalid/, (route) => route.abort());
  await page.route(/\/js\/account\/sync\.js$/, script('export const startSync = () => { window.syncs = (window.syncs ?? 0) + 1; };'));
  await page.route(/\/js\/account\/door\.js$/, script(`
    import { setAccount } from '../data/whose.js';
    export const accountLink = () => null;
    export async function openDoor({ view }) {
      (window.doors ??= []).push(view);
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (${door}) setAccount({ id: 'x', email: 'a@b.c' });
      return ${door};
    }`));
  if (who) await page.addInitScript((given) => localStorage.setItem('aevum-account', JSON.stringify(given)), who);
}

const WHO = { id: 'x', email: 'a@b.c' };
const doors = (page) => page.evaluate(() => window.doors ?? []);

const screenIs = (page, name) => page.waitForFunction(
  (wanted) => document.documentElement.dataset.screen === wanted, name, { timeout: 20000 },
);

async function arrived(page) {
  await screenIs(page, 'dashboard');
  await page.waitForFunction(() => !document.getElementById('dashboard').inert, null, { timeout: 8000 });
  await becomes(() => page.evaluate(() => ({
    scene: getComputedStyle(document.querySelector('.scene')).display,
    canvases: [...document.querySelectorAll('.scene canvas')].reduce((sum, c) => sum + c.width, 0),
    focus: document.getElementById('dashboard').contains(document.activeElement),
  })), { scene: 'none', canvases: 0, focus: true });
}

async function checkCards(page) {
  const text = (await page.locator('#dashboard').innerText()).replace(/\s+/g, ' ').toLowerCase();
  let from = 0;
  for (const [title, line] of CARDS) {
    const at = text.indexOf(title.toLowerCase(), from);
    assert.ok(at >= 0, `${title} is missing, or out of order`);
    from = text.indexOf(line.toLowerCase(), at);
    assert.ok(from >= 0, `the description of ${title} is missing`);
    // Faded in, not merely present.
    await becomes(() => page.getByText(line).first().evaluate((el) => {
      let opacity = 1;
      for (let e = el; e; e = e.parentElement) opacity *= getComputedStyle(e).opacity;
      return opacity > 0.3;
    }), true, `${title} was not revealed`);
  }
}

async function checkFits(page, where) {
  const over = await page.evaluate(() => {
    const boxes = [document.documentElement, document.body, document.getElementById('dashboard')];
    const wide = boxes.some((box) => box.scrollWidth > box.clientWidth + 1);
    const text = [...document.querySelectorAll('.enter, .signup, .name, #dashboard *')].filter((el) => {
      const { left, right, width } = el.getBoundingClientRect();
      return width && el.innerText?.trim() && (left < -1 || right > innerWidth + 1);
    });
    return wide || text.length > 0;
  });
  assert.equal(over, false, `${where} is wider than the screen`);
}

const plays = (page) => page.evaluate(() => window.plays ?? 0);

const tests = {
  async 'the entrance is as it was'() {
    const page = await open();
    const parts = await page.evaluate(() => [...document.querySelector('main.scene').children]
      .map((el) => `${el.localName}.${el.className}#${el.id}`));
    assert.deepEqual(parts, [
      'canvas.art art-far#far', 'canvas.art art-back#back', 'div.entrance#', 'canvas.art art-front#front',
    ]);
    assert.equal(await page.getByRole('heading', { name: 'AEVUM' }).count(), 1);
    assert.equal(await page.getByRole('button').count(), 1);
    assert.equal(await page.locator('#dashboard').isVisible(), false);
    await page.waitForTimeout(3500); // past the painting of the descent in advance
    assert.equal(await page.locator('.scene').isVisible(), true);
    assert.deepEqual(page.errors, []);
  },

  async 'ENTER leads down to the dashboard, over paper all the way'() {
    const page = await open();
    await page.waitForTimeout(3500);
    const shots = [];
    const shoot = async () => {
      shots.push(await page.screenshot({ clip: { x: 0, y: 860, width: 40, height: 40 } }));
    };
    await shoot();
    await page.click('.enter');
    const there = screenIs(page, 'dashboard').then(() => true);
    while (!(await Promise.race([there, false]))) await shoot();
    await shoot();
    await arrived(page);
    await shoot();
    await checkCards(page);
    assert.equal(await plays(page), 1);
    assert.deepEqual(page.errors, []);

    // The brightest pixels are bare paper: neither white, nor grey, nor (for long) absent.
    const tones = await page.evaluate(async (images) => {
      const context = new OffscreenCanvas(40, 40).getContext('2d', { willReadFrequently: true });
      const out = [];
      for (const image of images) {
        const blob = new Blob([Uint8Array.from(atob(image), (char) => char.charCodeAt(0))]);
        context.drawImage(await createImageBitmap(blob), 0, 0);
        const { data } = context.getImageData(0, 0, 40, 40);
        const pixels = [];
        for (let i = 0; i < data.length; i += 4) pixels.push([data[i], data[i + 1], data[i + 2]]);
        pixels.sort((a, b) => (b[0] + b[1] + b[2]) - (a[0] + a[1] + a[2]));
        out.push(pixels[160]);
      }
      return out;
    }, shots.map((shot) => shot.toString('base64')));
    const paper = ([r, g, b]) => Math.abs(r - 242) < 18 && Math.abs(g - 236) < 24 && Math.abs(b - 224) < 28; // bare, or under mist
    const ink = ([r, g, b]) => r < 226 && r >= g - 2 && g >= b - 6;
    const odd = tones.filter((tone) => !paper(tone) && !ink(tone));
    assert.deepEqual(odd, [], 'a frame was neither paper nor ink');
    assert.ok(tones.length > 5, `only ${tones.length} frames were seen`);
    assert.ok(tones.filter(paper).length > tones.length / 2, 'the corner lost its paper');
    assert.ok([tones[0], ...tones.slice(-2)].every(paper), 'a screen is not on paper');
  },

  async 'many clicks start one descent'() {
    const page = await open();
    const { x, y, width, height } = await page.locator('.enter').boundingBox();
    for (let i = 0; i < 12; i++) await page.mouse.click(x + width / 2, y + height / 2);
    await page.evaluate(() => document.querySelector('.enter').click());
    await arrived(page);
    assert.equal(await plays(page), 1);
    assert.deepEqual(page.errors, []);
  },

  async 'the keyboard alone is enough, and holding Enter starts one descent'() {
    const page = await open();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'enter');
    for (let i = 0; i < 15; i++) await page.keyboard.down('Enter'); // repeats, as when held
    await screenIs(page, 'dashboard');
    await page.keyboard.up('Enter');
    await arrived(page);
    assert.equal(await plays(page), 1);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => !document.activeElement.closest('.scene')), true);
    assert.deepEqual(page.errors, []);
  },

  async 'ENTER works before anything is ready'() {
    const page = await open({ wait: 'commit' });
    await page.waitForSelector('.enter', { state: 'attached' });
    await page.evaluate(() => document.querySelector('.enter').click());
    await arrived(page);
    await checkCards(page);
    assert.deepEqual(page.errors, []);
  },

  async 'less motion means no descent'() {
    const page = await open({ reducedMotion: 'reduce' });
    await page.click('.enter');
    await arrived(page);
    await checkCards(page);
    assert.equal(await plays(page), 0);
    assert.deepEqual(page.errors, []);
  },

  async 'asking for less motion on the way down ends the descent'() {
    const page = await open();
    await page.click('.enter');
    await page.waitForFunction(() => window.plays === 1, null, { timeout: 15000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await arrived(page);
    await checkCards(page);
    assert.deepEqual(page.errors, []);
  },

  async 'a broken descent still arrives'() {
    expect(/descent/);
    const broken = {
      missing: null,
      throwing: 'export function createDescent() { throw new Error("broken"); }',
      rejecting: `export const createDescent = () => ({ duration: 100, prepare() {}, dispose() {},
        play: () => Promise.reject(new Error("broken")) });`,
      stalling: `export const createDescent = () => ({ duration: 100, prepare() {}, dispose() {},
        play: () => new Promise(() => {}) });`,
    };
    await Promise.all(Object.entries(broken).map(async ([kind, descent]) => {
      const page = await open({ descent });
      await page.click('.enter');
      await arrived(page);
      await checkCards(page);
      assert.ok(page.errors.some((text) => text.startsWith('AEVUM: the descent')), `${kind}: not noted`);
      await page.context().close();
    }));
  },

  async 'without a dashboard, ENTER stays at the entrance'() {
    expect(/dashboard\.js/);
    const bare = await (await open()).context().newPage();
    await bare.route(/\/js\/app\/dashboard\.js$/, (route) => route.abort());
    await bare.goto(at());
    await bare.waitForSelector('.scene.is-painted');
    await bare.click('.enter');
    await bare.waitForTimeout(1000);
    assert.equal(await bare.evaluate(() => document.documentElement.dataset.screen), 'entrance');
    assert.equal(await bare.locator('.enter').isVisible(), true);
    assert.equal(await bare.locator('#dashboard').isVisible(), false);
  },

  async 'resizing on the way down or afterwards brings nothing back'() {
    const page = await open();
    await page.click('.enter');
    await page.waitForFunction(() => window.plays === 1, null, { timeout: 15000 });
    await page.setViewportSize({ width: 900, height: 700 });
    await arrived(page);
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.mouse.move(100, 100);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(700);
    await arrived(page);
    await checkFits(page, 'the dashboard');
    assert.deepEqual(page.errors, []);
  },

  async 'a reload returns to the entrance'() {
    const page = await open({ reducedMotion: 'reduce' });
    await page.click('.enter');
    await arrived(page);
    await page.reload();
    await page.waitForSelector('.scene.is-painted');
    assert.equal(await page.locator('.enter').isVisible(), true);
    assert.equal(await page.locator('#dashboard').isVisible(), false);
  },

  async 'signing up goes down to the dashboard without another press'() {
    const page = await open({ accounts: { door: true } });
    await page.click('.signup');
    await arrived(page);
    await checkCards(page);
    assert.deepEqual(await doors(page), ['create']);
    assert.equal(await plays(page), 1);
    assert.deepEqual(page.errors, []);
  },

  async 'closing the popup leaves the entrance working'() {
    const page = await open({ accounts: { door: false } });
    await page.click('.signup');
    await page.waitForFunction(() => window.doors?.length === 1);
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForFunction(() => document.activeElement.className === 'signup');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.screen), 'entrance');
    await page.click('.enter');
    await arrived(page);
    assert.equal(await plays(page), 1);
    assert.deepEqual(page.errors, []);
  },

  async 'sign up pressed before anything is ready is remembered'() {
    const page = await open({ accounts: { door: true }, wait: 'commit' });
    await page.waitForSelector('.signup', { state: 'attached' });
    await page.evaluate(() => document.querySelector('.signup').click());
    await arrived(page);
    assert.deepEqual(await doors(page), ['create']);
    assert.deepEqual(page.errors, []);
  },

  async 'sign up is hidden from whoever is signed in, and their records are synced'() {
    const page = await open({ accounts: { who: WHO }, wait: 'commit' });
    await page.waitForSelector('.enter', { state: 'attached' });
    assert.equal(await page.locator('.signup').isVisible(), false); // nor before the scripts
    await page.waitForFunction(() => window.syncs === 1, null, { timeout: 15000 });
    assert.equal(await page.locator('.signup').isVisible(), false);
    assert.equal(await page.locator('.enter').isVisible(), true);

    const direct = await open({ accounts: { who: WHO }, search: '#journal', wait: 'load' });
    await direct.waitForFunction(() => window.syncs === 1, null, { timeout: 15000 });
    assert.deepEqual([...page.errors, ...direct.errors], []);
  },

  async 'a link from a message opens the popup over the entrance, then goes in'() {
    const failed = await open({ accounts: { door: false }, search: '#error=access_denied&error_code=otp_expired' });
    await failed.waitForFunction(() => window.doors?.length === 1);
    await failed.waitForTimeout(500);
    assert.deepEqual(await doors(failed), ['link']);
    assert.equal(await failed.locator('.enter').isVisible(), true);

    const page = await open({ accounts: { door: true }, search: '?code=abc' });
    await arrived(page);
    assert.deepEqual(await doors(page), ['link']);
    assert.deepEqual([...failed.errors, ...page.errors], []);
  },

  async 'the ink is as sharp as the screen up to 5K, and bounded beyond'() {
    const page = await open({ deviceScaleFactor: 2 });
    const sharpness = await page.evaluate(async () => {
      const { computeLayout } = await import('/js/entrance/layout.js');
      return [[1440, 900], [1920, 1080], [2576, 1440], [3840, 2160]].map(([w, h]) => {
        const { dpr } = computeLayout(w, h);
        return [dpr, w * h * dpr * dpr <= 16.01e6];
      });
    });
    assert.deepEqual(sharpness.slice(0, 3), [[2, true], [2, true], [2, true]]);
    assert.ok(sharpness[3][0] >= 1 && sharpness[3][1]);
  },

  async 'the cards hold their words with text twice as large'() {
    for (const size of SIZES) {
      const page = await open({ size, reducedMotion: 'reduce' });
      await page.click('.enter');
      await arrived(page);
      await page.addStyleTag({ content: 'html { font-size: 200%; }' });
      await checkFits(page, `the dashboard at ${size.join('x')}`);
      const out = await page.evaluate(() => [...document.querySelectorAll('.card-title, .card-text')].filter((el) => {
        const words = el.getBoundingClientRect();
        const card = el.closest('.card').getBoundingClientRect();
        return words.left < card.left || words.right > card.right || words.top < card.top || words.bottom > card.bottom
          || el.scrollWidth > el.clientWidth + 1;
      }).map((el) => el.textContent));
      assert.deepEqual(out, []);
      const last = page.locator('.card').last();
      await last.scrollIntoViewIfNeeded();
      const { y, height } = await last.boundingBox();
      assert.ok(y + height <= size[1] + 1, 'the last card cannot be reached');
    }
  },
};

for (const size of [[1440, 900], [390, 844], [360, 640], [844, 390]]) {
  tests[`sign up sits under ENTER at ${size.join('x')}`] = async () => {
    const small = size[0] < 1000;
    const options = { size, hasTouch: small, isMobile: small };
    const measure = (page) => page.evaluate(() => ['.name', '.enter', '.signup', '.signup span']
      .map((what) => document.querySelector(what).getBoundingClientRect().toJSON()));
    const page = await open({ ...options, accounts: {} });
    const without = await open(options);
    await Promise.all([page, without].map((each) => each.waitForTimeout(3000)));
    const [name, enter, button, words] = await measure(page);
    assert.equal(await page.getByRole('button', { name: 'or sign up', exact: true }).isVisible(), true);
    assert.ok(button.top >= enter.bottom + 7 && button.bottom <= size[1], 'it is not under ENTER');
    assert.ok(button.height >= 44 && button.width >= 44, 'it is too small to touch');
    const middle = (box) => box.left + box.width / 2;
    assert.ok(Math.abs(middle(words) - middle(enter)) < 1.5, 'it is not centred');
    await checkFits(page, 'the entrance');
    assert.equal(await without.locator('.signup').isVisible(), false); // no accounts, no way to make one
    assert.deepEqual((await measure(without)).slice(0, 2), [name, enter], 'ENTER or the name moved');
    assert.deepEqual([...page.errors, ...without.errors], []);
  };
}

for (const size of SIZES) {
  tests[`both screens fit ${size.join('x')}`] = async () => {
    const page = await open({ size, hasTouch: size[0] < 1000, isMobile: size[0] < 1000 });
    await checkFits(page, 'the entrance');
    await (size[0] < 1000 ? page.tap('.enter') : page.click('.enter'));
    await arrived(page);
    await checkFits(page, 'the dashboard');
    await checkCards(page);
    assert.equal(await plays(page), 1);
    assert.deepEqual(page.errors, []);
  };
}

run(tests);
