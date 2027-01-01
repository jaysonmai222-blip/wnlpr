// What every test file stands on: the site on a port of its own, browsers, pages that note their
// errors, and the running of the tests. Needs Playwright, which only the tests use.
//
//   node tests/x.test.cjs [words of a name]   only the tests with all of these words in their name
//   PICTURES=folder node tests/x.test.cjs     leaves pictures there, where a test takes any
//
// The files are served with the headers of vercel.json, so the site's own policy holds in every test.
// A test fails if a page reports an error that it did not announce with expect().

const assert = require('node:assert/strict');
const { AsyncLocalStorage } = require('node:async_hooks');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '../..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const BLANK = '<!doctype html><title>blank</title>'; // a page of the site's origin that shows nothing
const NOWHERE = 'https://accounts.invalid'; // stands for the account in tests that answer for it
// What day it is in the pages, so that no test depends on the day it is run. The clock goes on from there.
const NOW = new Date(2026, 11, 15, 12).getTime();

// ---------- The site ----------

const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const HEADERS = Object.fromEntries(JSON.parse(read('vercel.json')).headers[0].headers.map(({ key, value }) => [key, value]));
const [, ACCOUNTS] = read('js/config.js').match(/url: '(.+?)'/);
// The real account can be reached from no test; the one that stands for it can.
const SENT = { ...HEADERS, 'Content-Security-Policy': HEADERS['Content-Security-Policy'].replace(ACCOUNTS, NOWHERE) };

const noAccounts = () => ({ url: '', key: '' }); // everything stays in the browser
const served = { account: noAccounts, pages: { '/blank': BLANK }, answer: () => false, port: 0 };
let address;

/**
 * What a file wants served in another way, before run().
 * account: gives the url and key for js/config.js. pages: { path: html }. port: a certain one.
 * answer(request, response): true if it took care of the request itself.
 */
const serve = ({ pages, ...wishes }) => Object.assign(served, wishes, { pages: { ...served.pages, ...pages } });

const server = http.createServer((request, response) => {
  if (served.answer(request, response)) return;
  const name = new URL(request.url, 'http://x').pathname;
  const give = (type, body) => {
    response.writeHead(200, { ...SENT, 'content-type': type, 'cache-control': 'no-cache' });
    response.end(body);
  };
  if (name in served.pages) give('text/html', served.pages[name]);
  else if (name === '/js/config.js') give('text/javascript', `export const SUPABASE = ${JSON.stringify(served.account())};`);
  else {
    const file = path.join(ROOT, name === '/' ? 'index.html' : name);
    fs.readFile(file, (error, body) => {
      if (!error) give(TYPES[path.extname(file)] ?? 'text/plain', body);
      else { response.writeHead(404, SENT); response.end(); }
    });
  }
});

/** The address of something on the site: at('#journal'), at('blank'). */
const at = (rest = '') => address + rest;

// ---------- Pages ----------

const running = new AsyncLocalStorage(); // the test under way: { browser, contexts, errors, expected }

/** A browser of its own, with nothing kept. Each page notes its errors in page.errors.
 *  now: null for the real clock.
 *  ignore: a pattern for errors that are the test's own doing on every one of its pages. */
async function newContext({ size = [1440, 900], now = NOW, ignore, ...options } = {}) {
  const test = running.getStore();
  const context = await test.browser.newContext({ viewport: { width: size[0], height: size[1] }, ...options });
  test.contexts.push(context);
  context.setDefaultTimeout(15000);
  if (now) await context.addInitScript(moveClock, now - Date.now());
  context.on('page', (page) => {
    page.errors = [];
    const note = (text) => {
      if (ignore?.test(text)) return;
      page.errors.push(text);
      test.errors.push(text);
    };
    page.on('pageerror', (error) => note(String(error)));
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const text = message.text();
      note(text.startsWith('Failed to load resource') ? `${text} ${message.location().url}` : text);
    });
  });
  return context;
}
const newPage = async (options) => (await newContext(options)).newPage();

/** Runs in the page, before anything else there: its clock is so many ms away from the real one, and goes on as that does. */
function moveClock(away) {
  const Real = Date;
  window.Date = class Date extends Real {
    constructor(...given) { super(...(given.length ? given : [Real.now() + away])); }
    static now() { return Real.now() + away; }
    static [Symbol.hasInstance](value) { return value instanceof Real; }
  };
}

/** Errors that a test provokes on purpose: a pattern for their text. */
const expect = (pattern) => running.getStore().expected.push(pattern);
/** For page.route(): a script, or nothing at all if it is null. */
const script = (body) => (route) => (body === null ? route.abort() : route.fulfill({ contentType: 'text/javascript', body }));
/** A picture of the page, if PICTURES says where to. */
async function shot(page, name) {
  if (!process.env.PICTURES) return;
  await page.waitForTimeout(600); // what moves has arrived
  await page.screenshot({ path: path.join(process.env.PICTURES, `${name}.png`) });
}

// ---------- Waiting ----------

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Until the check passes; what it says after ten seconds is the failure. Gives what the check gives. */
async function eventually(check) {
  for (const end = Date.now() + 10000; ;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > end) throw error;
      await wait(50);
    }
  }
}
/** Until read() gives what is wanted. */
const becomes = (read_, wanted, why) => eventually(async () => assert.deepEqual(await read_(), wanted, why));

// ---------- Running ----------

const brief = (error) => String(error.stack ?? error).split('\n').slice(0, 16).join('\n      ');

/**
 * Runs { name: test } and leaves with 1 if one failed. What a test gives back is printed beside its name.
 * LANES says how many at a time, each with a browser of its own. before, after: around all of them.
 */
async function run(tests, { before, after } = {}) {
  const words = process.argv.slice(2).join(' ').toLowerCase().split(/\s+/);
  const queue = Object.entries(tests).filter(([name]) => words.every((word) => name.toLowerCase().includes(word)));
  if (!queue.length) {
    console.log('no test has that in its name');
    process.exitCode = 1;
    return;
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(served.port, served.port ? undefined : '127.0.0.1', resolve);
  });
  address = served.port ? `http://localhost:${served.port}/` : `http://127.0.0.1:${server.address().port}/`;
  await before?.();
  let failed = 0;
  const most = Math.max(1, Math.min(queue.length, Number(process.env.LANES) || os.availableParallelism() - 1));
  await Promise.all(Array.from({ length: most }, async () => {
    const browser = await chromium.launch();
    while (queue.length) {
      const [name, test] = queue.shift();
      const state = { browser, contexts: [], errors: [], expected: [] };
      const start = Date.now();
      try {
        const note = await running.run(state, test);
        const odd = state.errors.filter((text) => !state.expected.some((pattern) => pattern.test(text)));
        assert.deepEqual(odd, [], 'errors in the console');
        console.log(`ok    ${name} (${[note, `${((Date.now() - start) / 1000).toFixed(1)} s`].filter(Boolean).join(', ')})`);
      } catch (error) {
        failed += 1;
        console.log(`FAIL  ${name}\n      ${brief(error)}${[...new Set(state.errors)].map((text) => `\n      the page said: ${text}`).join('')}`);
      }
      await Promise.all(state.contexts.map((context) => context.close()));
    }
    await browser.close();
  }));
  await after?.();
  server.close();
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exitCode = failed ? 1 : 0;
}

module.exports = {
  ROOT, HEADERS, ACCOUNTS, NOWHERE, NOW, serve, at, newContext, newPage, script, expect, shot, wait, eventually, becomes, run,
};
