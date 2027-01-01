// Accounts and two devices, against a real Supabase on this computer:
//   tests/supabase.sh && node tests/accounts.test.cjs [words of a name]
// Never speaks to the real project.

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const { serve, newContext, script, expect, shot, wait, becomes, run } = require('./helpers/web.cjs');

const SITE = 'http://localhost:8787'; // known to the sign-in service, so that its links lead here
const PASSWORD = 'correct horse battery';

// The public key of the stack that tests/supabase.sh starts.
const KEY = (() => {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const text = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ role: 'anon', iss: 'supabase', iat: 1700000000, exp: 2200000000 })}`;
  const secret = 'super-secret-jwt-token-with-at-least-32-characters';
  return `${text}.${crypto.createHmac('sha256', secret).update(text).digest('base64url')}`;
})();

// ---------- The site, with Supabase behind it ----------

const ports = { rest: 3001, storage: 5000, atOnce: 9998, byMail: 9999 };
// Sent along by the browsers of the tests where a new address has to be confirmed by mail.
const BY_MAIL = { extraHTTPHeaders: { 'x-sign-in': 'by-mail' } };

function passOn(request, response, port, url) {
  // A connection of its own each time: one kept from before may just be closed at the other end.
  const onward = http.request({ host: '127.0.0.1', port, path: url, method: request.method, headers: request.headers, agent: false }, (answer) => {
    response.writeHead(answer.statusCode, answer.headers);
    answer.pipe(response);
  });
  onward.on('error', () => { response.writeHead(502); response.end(); });
  request.pipe(onward);
}

const blank = '<!doctype html><title>blank</title>';
serve({
  port: 8787,
  account: () => ({ url: SITE, key: KEY }),
  pages: { '/': blank },
  answer(request, response) {
    const [, service, rest] = /^\/(auth|rest|storage)\/v1(\/.*)$/.exec(request.url) ?? [];
    const auth = request.headers['x-sign-in'] ? ports.byMail : ports.atOnce;
    if (service) passOn(request, response, { ...ports, auth }[service], rest);
    return Boolean(service);
  },
});

// ---------- The post ----------

const letters = []; // { to, link }
const post = net.createServer((socket) => {
  let text = '';
  let inLetter = false;
  let to = '';
  socket.on('error', () => {});
  socket.write('220 here\r\n');
  socket.on('data', (chunk) => {
    text += chunk;
    for (;;) {
      const end = text.indexOf(inLetter ? '\r\n.\r\n' : '\r\n');
      if (end < 0) return;
      const said = text.slice(0, end);
      text = text.slice(end + (inLetter ? 5 : 2));
      if (inLetter) {
        inLetter = false;
        // Quoted-printable: long lines are folded with "=", and "=" itself is written "=3D".
        const plain = said.replace(/=\r\n/g, '').replace(/=3D/g, '=').replace(/&amp;/g, '&');
        letters.push({ to, link: /http:\/\/localhost:8787\/auth\/v1\/verify\?[^\s"'<>)]+/.exec(plain)?.[0] });
        socket.write('250 ok\r\n');
      } else if (/^DATA/i.test(said)) {
        inLetter = true;
        socket.write('354 go on\r\n');
      } else {
        if (/^RCPT TO/i.test(said)) to = /<(.*?)>/.exec(said)[1];
        socket.write(/^QUIT/i.test(said) ? '221 bye\r\n' : '250 ok\r\n');
      }
    }
  });
});

async function letterTo(email) {
  for (let i = 0; i < 100; i += 1) {
    const at = letters.findIndex((letter) => letter.to === email);
    if (at >= 0) return letters.splice(at, 1)[0].link;
    await wait(50);
  }
  throw new Error(`No letter came for ${email}`);
}

// ---------- Devices ----------

let people = 0;
const newEmail = () => `person-${Date.now()}-${people += 1}@example.com`;

async function visit(page, address = '/blank') {
  await page.goto(SITE + address);
  await page.evaluate(async () => {
    const [store, session, syncing, adopt, whose, database, server] = await Promise.all([
      'data/store', 'account/session', 'account/sync', 'account/adopt', 'data/whose', 'data/database', 'account/server',
    ].map((name) => import(`/js/${name}.js`)));
    Object.assign(window, store, { session, syncing, adopt, whose, database, server });
    window.refusal = async (call) => {
      try {
        await call();
        return null;
      } catch (error) {
        return { code: error.code, message: error.message, name: error.name };
      }
    };
    window.picture = (color = 'black', width = 6, height = 4) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const brush = canvas.getContext('2d');
      brush.fillStyle = color;
      brush.fillRect(0, 0, 3, 3);
      return new Promise((resolve) => { canvas.toBlob(resolve, 'image/png'); });
    };
    /** Everything in a database, with a sum in place of an image's bytes, in an order of its own. */
    window.everything = async (name) => {
      const sorted = (value) => (value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value);
      const out = {};
      const db = name && await database.openDatabase(name);
      for (const store of EVERYTHING) {
        const records = name ? await database.ask(db.transaction(store).objectStore(store).getAll())
          : await database.read([store], (open) => database.ask(open(store).getAll()));
        out[store] = records.map(({ bytes, ...record }) => sorted({
          ...record, ...(/images$/i.test(store) && { sum: bytes ? new Uint8Array(bytes).reduce((sum, byte) => (sum * 31 + byte) % 1e9, 7) : null }),
        }));
      }
      db?.close();
      return out;
    };
    window.wordsOf = (journal) => (journal.page ?? []).map(({ text, image }) => text ?? `[${image}]`).join('\n');
  });
  return page;
}

/** The same browser on a page of the tests again. */
const visitAgain = (page) => visit(page);

// What the account refuses, and what a test keeps from reaching it, is for the test to look at.
const REFUSED = /^Failed to load resource.*localhost:8787\/(auth|rest|storage)\/v1/;

async function device(options) {
  return visit(await (await newContext({ now: null, ignore: REFUSED, ...options })).newPage());
}
/** The site as it was before there were accounts, or as it is again. */
const accounts = (page, on) => (on ? page.context().unroute('**/js/config.js')
  : page.context().route('**/js/config.js', script("export const SUPABASE = { url: '', key: '' };")));
const offline = (page, off = true) => page.context().setOffline(off);

/** The next rows that the device asks for have left the account, and come in only on release(). */
async function holdRows(page) {
  let [reached, release] = [];
  const there = new Promise((resolve) => { reached = resolve; });
  const held = new Promise((resolve) => { release = resolve; });
  await page.context().route('**/rest/v1/records*', async (route) => {
    const response = await route.fetch();
    reached();
    await held;
    await route.fulfill({ response }).catch(() => {}); // nobody may be waiting any more
  }, { times: 1 });
  return { there, release };
}

/** Until everything here is sent and everything there has come in. */
async function sync(...pages) {
  for (const page of pages) {
    const status = await page.evaluate(async () => { await syncing.sync(); return syncing.getStatus(); });
    assert.deepEqual([status.state, status.left], ['saved', 0], status.message);
  }
}
async function same(...pages) {
  const [first, ...others] = await Promise.all(pages.map((page) => page.evaluate(() => everything())));
  for (const other of others) assert.deepEqual(other, first);
  assert.ok(first.images.every(({ sum }) => sum), 'an image is without its bytes');
  return first;
}

/** How many bases are left at each device: none, once all is sent. */
const leftOver = (...pages) => Promise.all(pages.map((page) => page.evaluate(() => (
  database.read(['bases'], (store) => database.ask(store('bases').count()))))));
const wordsOfPage = (page) => (page ?? []).map(({ text, image }) => text ?? `[${image}]`).join('\n');

const signUp = (page, email) => page.evaluate(([e, p]) => session.signUp(e, p), [email, PASSWORD]);
const signIn = (page, email) => page.evaluate(([e, p]) => session.signIn(e, p), [email, PASSWORD]);

/** Two devices of one new person, both up to date. */
async function pair() {
  const email = newEmail();
  const [a, b] = [await device(), await device()];
  await signUp(a, email);
  await signIn(b, email);
  await sync(a, b);
  return { a, b, email };
}

/** A day with words, a trade and an image on its page. Gives the ids. */
const makeDay = (page, date, words, color = 'red') => page.evaluate(async ([day, text, ink]) => {
  const journal = await journals.create({ date: day });
  const trade = await trades.create(journal.id, { instrument: 'NQ', pnlCents: 100, notes: text });
  const image = await images.add({ journalId: journal.id, kind: 'page', file: await picture(ink) });
  await journals.update(journal.id, { page: [{ text }, { image: image.id }] });
  return { id: journal.id, trade: trade.id, image: image.id };
}, [date, words, color]);

const write = (page, id, text) => page.evaluate(async ([which, added]) => {
  const { page: blocks } = await journals.get(which);
  await journals.update(which, { page: [...(blocks ?? []), { text: added }] });
}, [id, text]);
const dayOf = (page, date) => page.evaluate(async (day) => {
  const journal = await journals.byDate(day);
  return journal && {
    journal, words: wordsOf(journal), trades: await trades.list(journal.id),
    images: (await images.list({ journalId: journal.id })).map(({ id }) => id),
  };
}, date);

// ---------- Straight to the service, past the site ----------

async function direct(url, { token = KEY, method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(SITE + url, {
    method, headers: { connection: 'close', apikey: KEY, authorization: `Bearer ${token}`, ...(body && !headers['content-type'] && { 'content-type': 'application/json' }), ...headers },
    body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
  });
  const text = await response.text();
  let said = text;
  try { said = JSON.parse(text); } catch { /* not JSON: an image */ }
  return { ok: response.ok, status: response.status, said, text };
}
async function person() {
  const { said } = await direct('/auth/v1/signup', { method: 'POST', body: { email: newEmail(), password: PASSWORD } });
  return { id: said.user.id, token: said.access_token };
}
/** Past every rule, in the database itself. Gives the rows, one a line. */
const sql = (text) => execFileSync('docker', ['exec', '-i', '-e', 'PGPASSWORD=postgres', 'db', 'psql', '-qAt', '-v', 'ON_ERROR_STOP=1',
  '-h', '127.0.0.1', '-U', 'supabase_admin', '-d', 'postgres'], { input: text, encoding: 'utf8' }).trim();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const sendAs = (token, name, type = 'image/png') => direct(`/storage/v1/object/images/${name}`, { token, method: 'POST', body: PNG, headers: { 'content-type': type } });
/** As many records as it takes, none of which the site has to send. */
const fill = (id, many) => sql(`insert into public.records (user_id, store, id, data, device, rev)
  select '${id}', 'tags', 'fill' || n, '{}', 'x', nextval('public.records_rev') from generate_series(1, ${many}) n`);
/** Images that are only said to be there. */
const fillImages = (id, many, size = 10) => sql(`insert into storage.objects (bucket_id, name, metadata)
  select 'images', '${id}/fill' || n, '{"size": ${size}}' from generate_series(1, ${many}) n`);
const standing = (page) => page.evaluate(async () => { await syncing.sync(); return syncing.getStatus(); });
const databases = (page) => page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name));

const pushAs = (token, changes) => direct('/rest/v1/rpc/push_records', { token, method: 'POST', body: { device: 'x', changes } });

// The real page, not a blank one. PICTURES=folder keeps what it looked like.
async function site({ width, height, ...options }, hash = '') {
  expect(REFUSED);
  const page = await (await newContext({ size: [width, height], now: null, hasTouch: width < 600, deviceScaleFactor: 2, ...options })).newPage();
  await page.goto(`${SITE}/index.html${hash}`);
  if (!hash) await page.waitForSelector('.scene.is-painted');
  return { page, errors: page.errors };
}
const arrived = (page) => page.waitForFunction(() => document.documentElement.dataset.screen === 'dashboard'
  && !document.getElementById('dashboard').inert, null, { timeout: 30000 });
const tests = {
  async 'security: nobody reaches the records of another, or any without an account'() {
    const [ann, bob] = [await person(), await person()];
    const day = { store: 'journals', id: 'secret', base: null, data: { id: 'secret', date: '2026-01-05' } };
    assert.equal((await pushAs(ann.token, [day])).said.length, 1);
    const rowsOf = async ({ token }) => (await direct('/rest/v1/records?select=user_id,id,data,device,rev', { token })).said;
    const before = await rowsOf(ann);
    assert.equal(before.length, 1);

    assert.deepEqual(await rowsOf(bob), []);
    assert.deepEqual((await direct(`/rest/v1/records?user_id=eq.${ann.id}`, { token: bob.token })).said, []);
    const row = { user_id: ann.id, store: 'trades', id: 'forged', data: {}, device: 'x', rev: 999999 };
    for (const token of [bob.token, KEY]) {
      const post = (body, headers) => direct('/rest/v1/records', { token, method: 'POST', body, headers });
      assert.equal((await post(row)).ok, false, 'a forged owner');
      assert.equal((await post({ ...row, store: 'journals', id: 'secret' }, { prefer: 'resolution=merge-duplicates' })).ok, false, 'an upsert');
      const patch = await direct('/rest/v1/records?id=eq.secret', { token, method: 'PATCH', body: { data: null }, headers: { prefer: 'return=representation' } });
      assert.ok(!patch.ok || patch.said.length === 0, 'a change');
      assert.equal((await direct('/rest/v1/records?id=eq.secret', { token, method: 'DELETE' })).ok, false, 'a deletion');
    }
    // One's own row cannot be given away, nor made to look like another's.
    assert.equal((await pushAs(bob.token, [{ ...day, id: 'mine' }])).said.length, 1);
    assert.equal((await direct('/rest/v1/records?id=eq.mine', { token: bob.token, method: 'PATCH', body: { user_id: ann.id } })).ok, false);
    // The same id in another account is another record.
    assert.equal((await pushAs(bob.token, [{ ...day, data: { id: 'secret', date: '2026-01-06' } }])).said.length, 1);
    assert.deepEqual(await rowsOf(ann), before);

    assert.equal((await direct('/rest/v1/records')).ok, false);
    assert.equal((await pushAs(KEY, [day])).ok, false);
    assert.equal((await direct('/rest/v1/rpc/push_records', { token: '', method: 'POST', body: { device: 'x', changes: [] } })).ok, false);
    const [head, , tail] = bob.token.split('.');
    const forged = `${head}.${Buffer.from(JSON.stringify({ sub: ann.id, role: 'authenticated', exp: 2200000000 })).toString('base64url')}.${tail}`;
    assert.equal((await direct('/rest/v1/records', { token: forged })).ok, false, 'a forged token');
  },

  async 'security: nobody reaches the images of another, or any without an account'() {
    const [ann, bob] = [await person(), await person()];
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const send = (token, name, method = 'POST', headers = {}) => direct(`/storage/v1/object/images/${name}`, { token, method, body: png, headers: { 'content-type': 'image/png', ...headers } });
    const list = (token, prefix) => direct('/storage/v1/object/list/images', { token, method: 'POST', body: { prefix, limit: 100 } });
    const mine = `${ann.id}/chart`;
    assert.equal((await send(ann.token, mine)).ok, true);
    assert.equal((await list(ann.token, ann.id)).said.length, 1);

    for (const token of [bob.token, KEY]) {
      for (const way of ['object/authenticated/images', 'object/images', 'object/public/images', 'object/info/authenticated/images']) {
        assert.equal((await direct(`/storage/v1/${way}/${mine}`, { token })).ok, false, way);
      }
      for (const prefix of [ann.id, '', `${ann.id}/`]) {
        const { ok, said } = await list(token, prefix);
        assert.ok(!ok || said.every(({ name }) => !name.includes(ann.id) && name !== 'chart'), `a list of "${prefix}"`);
      }
      assert.equal((await send(token, `${ann.id}/planted`)).ok, false);
      assert.equal((await send(token, mine, 'POST', { 'x-upsert': 'true' })).ok, false);
      assert.equal((await send(token, mine, 'PUT')).ok, false);
      assert.equal((await send(token, 'loose')).ok, false);
      assert.equal((await direct(`/storage/v1/object/sign/images/${mine}`, { token, method: 'POST', body: { expiresIn: 60 } })).ok, false);
      for (const [verb, to] of [['move', `${bob.id}/taken`], ['copy', `${bob.id}/taken`]]) {
        const body = { bucketId: 'images', sourceKey: mine, destinationKey: to };
        assert.equal((await direct(`/storage/v1/object/${verb}`, { token, method: 'POST', body })).ok, false, verb);
      }
      await direct('/storage/v1/object/images', { token, method: 'DELETE', body: { prefixes: [mine] } });
      await direct(`/storage/v1/object/images/${mine}`, { token, method: 'DELETE' });
    }
    // Nor can one's own be put among another's.
    assert.equal((await send(bob.token, `${bob.id}/own`)).ok, true);
    const away = { bucketId: 'images', sourceKey: `${bob.id}/own`, destinationKey: `${ann.id}/own` };
    assert.equal((await direct('/storage/v1/object/move', { token: bob.token, method: 'POST', body: away })).ok, false);
    assert.equal((await direct(`/storage/v1/object/authenticated/images/${mine}`, { token: ann.token })).ok, true);
    assert.equal((await list(ann.token, ann.id)).said.length, 1);
  },

  async 'security: limits for a push, for the records and for the images of an account'() {
    const [ann, bob] = [await person(), await person()];
    const tag = (id, data = { key: id, name: id }, base = null) => ({ store: 'tags', id, base, data });
    const noise = (length) => crypto.randomBytes(length / 2).toString('hex');
    // The longest page there can be, and a whole push of the site, in a script of three bytes a letter.
    const long = { id: 'long', date: '2026-01-05', page: [{ text: '漢'.repeat(600000) }] };
    assert.equal((await pushAs(ann.token, [{ store: 'journals', id: 'long', base: null, data: long }, ...[1, 2, 3, 4, 5].map((n) => tag(`t${n}`, { x: noise(900000) }))])).said.length, 6);
    assert.equal((await pushAs(ann.token, [tag('huge', { x: noise(2100000) })])).said.code, '23514');
    const flood = await pushAs(ann.token, Array.from({ length: 20 }, (_, n) => tag(`f${n}`, { x: 'x'.repeat(1800000) })));
    assert.deepEqual([flood.status, flood.said.message], [413, 'push too large']);
    const row = (n) => ({ user_id: ann.id, store: 'tags', id: `d${n}`, data: { x: 'x'.repeat(1800000) }, device: 'x', rev: 900000000 + n });
    assert.equal((await direct('/rest/v1/records', { token: ann.token, method: 'POST', body: Array.from({ length: 20 }, (_, n) => row(n)) })).ok, false, 'past push_records');
    assert.equal(sql(`select count(*) from public.records where user_id = '${ann.id}'`), '6');

    sql(`set session_replication_role = replica; -- no triggers
      insert into public.records (user_id, store, id, data, device, rev)
      select '${ann.id}', 'tags', 'big' || n, x.data, 'x', nextval('public.records_rev') from generate_series(1, 54) n,
        (select jsonb_build_object('x', string_agg(md5(m::text), '')) as data from generate_series(1, 55000) m) x`);
    const isFull = ({ status, said }) => assert.deepEqual([status, said.message], [413, 'records full']);
    isFull(await pushAs(ann.token, [tag('more', { x: noise(1900000) })]));
    fill(bob.id, 100000);
    isFull(await pushAs(bob.token, [tag('one more')]));
    isFull(await direct('/rest/v1/records', { token: bob.token, method: 'POST', body: { user_id: bob.id, store: 'tags', id: 'z', data: {}, device: 'x', rev: 900000001 } }));
    // A full account can be tidied, and tells nobody else that it is full.
    const rev = Number(sql(`select rev from public.records where user_id = '${bob.id}' and id = 'fill7'`));
    assert.equal((await pushAs(bob.token, [tag('fill7', null, rev)])).said.length, 1);
    const cat = await person();
    assert.equal((await pushAs(cat.token, [tag('mine')])).said.length, 1);

    assert.equal((await sendAs(cat.token, `${cat.id}/one`)).ok, true);
    for (const type of ['text/html', 'image/svg+xml', 'application/pdf']) assert.equal((await sendAs(cat.token, `${cat.id}/${type.length}`, type)).ok, false, type);
    assert.equal((await sendAs(cat.token, `${cat.id}/a/b`)).ok, false, 'a folder inside');
    assert.equal((await direct(`/storage/v1/object/upload/sign/images/${cat.id}/later`, { token: cat.token, method: 'POST', body: {} })).ok, false, 'an address for later');
    fillImages(cat.id, 9999);
    const refused = await sendAs(cat.token, `${cat.id}/two`);
    assert.match(refused.said.message, /row-level security/);
    fillImages(ann.id, 1, 2000000000);
    assert.match((await sendAs(ann.token, `${ann.id}/two`)).said.message, /row-level security/);
    assert.equal((await sendAs(bob.token, `${bob.id}/one`)).ok, true);
  },

  async 'security: an account is deleted by its owner alone, and whole'() {
    const [ann, bob] = [await person(), await person()];
    const day = { store: 'journals', id: 'day', base: null, data: { id: 'day', date: '2026-01-05' } };
    for (const { id, token } of [ann, bob]) {
      assert.equal((await pushAs(token, [day])).said.length, 1);
      assert.equal((await sendAs(token, `${id}/chart`)).ok, true);
    }
    const erase = (token, body = {}) => direct('/rest/v1/rpc/delete_account', { token, method: 'POST', body });
    const left = ({ id }) => sql(`select (select count(*) from auth.users where id = '${id}'), (select count(*) from public.records where user_id = '${id}'),
      (select count(*) from storage.objects where name like '${id}/%'), (select count(*) from auth.sessions where user_id = '${id}'), (select count(*) from auth.identities where user_id = '${id}')`);
    const whole = '1|1|1|1|1';

    assert.equal((await erase(KEY)).ok, false, 'without an account');
    for (const name of ['who', 'me', 'id', 'user_id']) assert.equal((await erase(bob.token, { [name]: ann.id })).ok, false, 'naming somebody else');
    const drop = (token, prefixes) => direct('/storage/v1/object/images', { token, method: 'DELETE', body: { prefixes } });
    await drop(bob.token, [`${ann.id}/chart`, ann.id, `${ann.id}/`]);
    assert.deepEqual([left(ann), left(bob)], [whole, whole]);

    const early = await erase(bob.token); // the files first
    assert.deepEqual([early.status, early.said.message], [409, 'images left']);
    assert.equal(left(bob), whole);
    await drop(bob.token, [`${bob.id}/chart`]);
    assert.equal((await erase(bob.token)).ok, true);
    assert.deepEqual([left(ann), left(bob)], [whole, '0|0|0|0|0']);
    assert.equal((await erase(bob.token)).ok, true, 'again, as the sign-in lasts a little longer');
    assert.equal(left(ann), whole);
    // Nothing of a deleted account can be made again with what is left of its sign-in.
    assert.equal((await pushAs(bob.token, [day])).said.code, '23503');
    assert.equal((await sendAs(bob.token, `${bob.id}/chart`)).ok, false);
    const isGone = async (id) => (await direct(`/rest/v1/rpc/account_is_gone?who=${id}`)).said;
    assert.deepEqual([await isGone(ann.id), await isGone(bob.id)], [false, true]);

    // Every function here: where it looks for names, and who may call it.
    assert.deepEqual(sql(`select p.proname, p.prosecdef, p.proconfig::text, has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'),
        exists (select from aclexplode(p.proacl) a where a.grantee = 0)
      from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`).split('\n'), [
      'account_is_gone|t|{"search_path=\\"\\""}|t|t|f', 'delete_account|t|{"search_path=\\"\\""}|f|t|f',
      'has_image_room|t|{"search_path=\\"\\""}|f|t|f', 'limit_push|f|{"search_path=\\"\\""}|f|f|f',
      'limit_records|f|{"search_path=\\"\\""}|f|f|f', 'push_records|f|{"search_path=\\"\\""}|f|t|f']);
  },

  async 'a full account says so, keeps what is new here, and goes on with the rest'() {
    const { a, b } = await pair();
    const day = await makeDay(a, '2026-04-01', 'before');
    const old = await makeDay(a, '2026-04-02', 'to go', 'blue');
    await sync(a, b);
    const id = await a.evaluate(() => whose.account.id);
    fillImages(id, 9998);
    await a.evaluate(async ([d]) => { await images.add({ journalId: d, kind: 'page', file: await picture('green') }); }, [day.id]);
    await write(a, day.id, 'beside a full shelf');
    let now = await standing(a);
    assert.deepEqual([now.state, now.code, now.left], ['trouble', 'full', 1]);
    assert.match(now.message, /no room for more images/);
    await sync(b);
    assert.match((await dayOf(b, '2026-04-01')).words, /beside a full shelf/);
    let asked = 0;
    a.on('request', (request) => { asked += /object\/images\//.test(request.url()); });
    await standing(a);
    assert.equal(asked, 0, 'not tried in vain each time');
    await a.evaluate((which) => images.remove(which), old.image); // room again
    await standing(a);
    await sync(a, b);
    assert.equal((await same(a, b)).images.length, 2);

    const count = Number(sql(`select count(*) from public.records where user_id = '${id}'`));
    fill(id, 100000 - count);
    await b.evaluate(async () => { // never there, so its deletion is nobody's business
      const passing = await transactions.create({ type: 'expense', amountCents: 5, date: '2026-04-05', category: 'Other' });
      await transactions.remove(passing.id);
    });
    const fresh = await makeDay(a, '2026-04-03', 'no room');
    await write(a, day.id, 'still');
    await a.evaluate((which) => trades.update(which, { notes: 'shorter' }), day.trade);
    now = await standing(a);
    assert.deepEqual([now.state, now.code, now.left], ['trouble', 'full', 3]);
    assert.match(now.message, /no room for anything new/);
    assert.equal(await a.evaluate((which) => journals.get(which).then(wordsOf), fresh.id).then((w) => /no room/.test(w)), true);
    const sent = sql(`select data ->> 'page' from public.records where user_id = '${id}' and id = '${day.id}'`);
    assert.match(sent, /still/);
    sql(`delete from public.records where user_id = '${id}' and id like 'fill%';
      delete from storage.objects where name like '${id}/fill%' and name <> '${id}/fill1'`);
    // An image that got there although its answer was lost is not turned away by a full shelf.
    await a.context().route('**/storage/v1/object/images/**', async (route) => { await route.fetch(); await route.abort(); }, { times: 1 });
    await a.evaluate(() => syncing.tryAgain());
    fillImages(`${id}/more`, 10000);
    await sync(a);
    sql(`delete from storage.objects where name like '${id}/%fill%'`);
    await sync(b);
    assert.match((await dayOf(b, '2026-04-03')).words, /no room/);
  },

  async 'deleting an account: broken off and finished, and what another device says'() {
    const { a, b, email } = await pair();
    const day = await makeDay(a, '2026-05-01', 'first');
    await makeDay(a, '2026-05-02', 'second', 'blue');
    await sync(a, b);
    const id = await a.evaluate(() => whose.account.id);
    const files = () => Number(sql(`select count(*) from storage.objects where name like '${id}/%'`));
    const erase = (page) => page.evaluate(() => refusal(() => session.deleteAccount(() => {})));

    // Before supabase/limits.sql has been run.
    const missing = (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{"code":"PGRST202"}' });
    await a.context().route('**/rpc/account_is_gone*', missing);
    assert.match((await erase(a)).message, /not available here yet/);
    assert.equal(files(), 2);
    await sync(a);
    await a.context().unroute('**/rpc/account_is_gone*', missing);

    const broken = (route) => route.abort();
    await a.context().route('**/rpc/delete_account', broken);
    assert.equal((await erase(a)).code, 'offline');
    assert.equal(files(), 0);
    await visitAgain(a); // the page was closed
    await write(a, day.id, 'meanwhile');
    await a.evaluate(() => syncing.lookAtFiles(0)).catch(() => {});
    assert.equal((await standing(a)).code, 'leaving');
    assert.equal(files(), 0, 'nothing is put back');
    // A change of mind: all is as it was.
    await a.evaluate(() => session.keepAccount());
    await sync(a, a);
    assert.equal(files(), 2);
    await sync(b);
    assert.match((await dayOf(b, '2026-05-01')).words, /meanwhile/);

    // It went through, and only the answer was lost.
    await a.context().unroute('**/rpc/delete_account', broken);
    await a.context().route('**/rpc/delete_account', async (route) => { await route.fetch(); await route.abort(); });
    assert.equal(await erase(a), null);
    assert.equal(sql(`select count(*) from public.records where user_id = '${id}'`), '0');
    const here = await a.evaluate(() => [whose.isVisitor(), localStorage.getItem('aevum-session'), localStorage.getItem('aevum-leaving'), localStorage.getItem('aevum-account')]);
    assert.deepEqual(here, [true, null, null, null]);
    assert.ok(!(await databases(a)).includes(`aevum-${id}`));
    assert.match((await a.evaluate(([e, p]) => refusal(() => session.signIn(e, p)), [email, PASSWORD])).message, /do not match/);

    // The other device, while its sign-in lasts and after, and with something to send or not.
    const before = await b.evaluate(() => everything());
    await visitAgain(b);
    let now = await standing(b);
    assert.deepEqual([now.state, now.left], ['gone', 0]);
    assert.match(now.message, /no longer exists/);
    await visitAgain(b);
    await makeDay(b, '2026-05-03', 'after');
    now = await standing(b);
    assert.deepEqual([now.state, now.left > 0], ['gone', true]);
    await visitAgain(b);
    await b.evaluate(() => {
      const kept = JSON.parse(localStorage.getItem('aevum-session'));
      localStorage.setItem('aevum-session', JSON.stringify({ ...kept, expires_at: 1 }));
    });
    await visitAgain(b);
    assert.equal((await standing(b)).state, 'gone');
    const after = await b.evaluate(() => everything());
    assert.equal(after.journals.length, before.journals.length + 1, 'nothing is taken from it');
  },

  async 'signing in as somebody else asks what becomes of the records that are here'() {
    for (const how of ['back', 'remove', 'keep']) {
      const page = await device();
      const [first, second] = [newEmail(), newEmail()];
      const other = await device();
      await signUp(other, second);
      await signUp(page, first);
      await makeDay(page, '2026-06-01', 'of the first');
      await sync(page);
      await offline(page);
      await write(page, (await dayOf(page, '2026-06-01')).journal.id, 'never sent');
      await offline(page, false);
      const ids = await page.evaluate(async ([e, p, choice]) => {
        const mine = whose.account.id;
        localStorage.removeItem('aevum-session'); // dead
        const met = await session.signIn(e, p);
        window.met = met;
        return { mine, other: met.other, still: whose.account.id === mine, choice };
      }, [second, PASSWORD, how]);
      assert.deepEqual([ids.other, ids.still], [{ email: first, left: 1, isGone: false }, true]);
      await page.evaluate((choice) => window.met.settle(choice), how);
      const state = await page.evaluate(async () => ({ email: whose.account.email, session: Boolean(localStorage.getItem('aevum-session')), left: await session.leftHere() }));
      const names = await databases(page);
      assert.equal(names.includes(`aevum-${ids.mine}`), how !== 'remove', how);
      assert.deepEqual([state.email, state.session], how === 'back' ? [first, false] : [second, true]);
      assert.deepEqual(state.left.map(({ email, left }) => [email, left]), how === 'keep' ? [[first, 1]] : []);
      if (how === 'back') {
        assert.deepEqual(await signIn(page, first), { brought: 0 });
        await sync(page);
        assert.match((await dayOf(page, '2026-06-01')).words, /never sent/);
      } else {
        await sync(page);
        assert.ok(!(await dayOf(page, '2026-06-01')));
      }
      if (how === 'keep') {
        await page.evaluate(async () => session.removeOther((await session.leftHere())[0]));
        assert.ok(!(await databases(page)).includes(`aevum-${ids.mine}`));
      }
    }
  },

  async 'signing up at once, wrong password, taken address, a reload, signing out'() {
    const email = newEmail();
    const page = await device();
    assert.deepEqual(await signUp(page, email), { brought: 0 });
    const { id } = await makeDay(page, '2026-02-02', 'kept');
    await sync(page);
    await visit(page);
    assert.equal(await page.evaluate(() => whose.account.email), email);
    assert.equal(await page.evaluate((which) => journals.get(which).then(wordsOf), id).then((w) => w.startsWith('kept')), true);
    await write(page, id, 'after the reload');
    await sync(page);

    const other = await device();
    assert.match(await other.evaluate(([e]) => refusal(() => session.signIn(e, 'something else')), [email]).then((r) => r.message), /do not match/);
    assert.match(await other.evaluate(([e, p]) => refusal(() => session.signUp(e, p)), [email, PASSWORD]).then((r) => r.message), /already an account/);
    assert.equal(await other.evaluate(() => whose.isVisitor()), true);
    await offline(other);
    assert.match(await other.evaluate(([e, p]) => refusal(() => session.signIn(e, p)), [email, PASSWORD]).then((r) => r.message), /no connection/);

    const uid = await page.evaluate(() => whose.account.id);
    await Promise.all([page.waitForEvent('load'), page.evaluate(() => { session.signOut(); })]);
    await visit(page);
    const left = await page.evaluate(async () => ({ names: (await indexedDB.databases()).map(({ name }) => name), visitor: whose.isVisitor(), days: (await journals.list()).length, session: localStorage.getItem('aevum-session') }));
    assert.ok(!left.names.includes(`aevum-${uid}`), left.names.join());
    assert.deepEqual([left.visitor, left.days, left.session], [true, 0, null]);
    await signIn(page, email);
    await sync(page);
    assert.match((await dayOf(page, '2026-02-02')).words, /after the reload/);
  },

  async 'signing up by mail, and a new password by mail'() {
    const email = newEmail();
    const page = await device(BY_MAIL);
    assert.deepEqual(await signUp(page, email), { confirm: true });
    assert.equal(await page.evaluate(() => whose.isVisitor()), true);
    assert.match(await page.evaluate(([e, p]) => refusal(() => session.signIn(e, p)), [email, PASSWORD]).then((r) => r.message), /Confirm your email/);
    const link = await letterTo(email);
    const stray = await device(BY_MAIL);
    await page.goto(link);
    assert.match(page.url(), /\?code=/);
    await visit(page, new URL(page.url()).pathname + new URL(page.url()).search);
    assert.equal(await page.evaluate(() => session.cameByLink()), true);
    assert.deepEqual(await page.evaluate(() => session.followLink()), { brought: 0 });
    assert.equal(await page.evaluate(() => location.search), '');
    assert.equal(await page.evaluate(() => whose.account.email), email);
    await makeDay(page, '2026-02-03', 'by mail');
    await sync(page);
    assert.match(await stray.evaluate(([e, p]) => refusal(() => session.signUp(e, p)), [email, PASSWORD]).then((r) => r.message), /already an account/);

    // The same link again is of no use.
    await stray.goto(link);
    await visit(stray, new URL(stray.url()).pathname + new URL(stray.url()).search + new URL(stray.url()).hash);
    assert.match(await stray.evaluate(() => refusal(() => session.followLink())).then((r) => r.message), /expired|did not work/);

    // Forgotten, on a device where nobody is signed in; and on one where somebody still is.
    for (const [on, wanted] of [[stray, 'another good password'], [page, 'and yet another one']]) {
      await wait(1100); // one letter a second
      await on.evaluate((e) => session.askForReset(e), email);
      await on.goto(await letterTo(email));
      const back = new URL(on.url());
      await visit(on, back.pathname + back.search);
      await on.evaluate(() => { if (whose.account) syncing.startSync(); }); // as main.js does
      await on.waitForTimeout(400);
      assert.deepEqual(await on.evaluate(() => session.followLink()), { recovery: true });
      await on.evaluate((p) => session.setPassword(p), wanted);
      await sync(on);
      assert.match((await dayOf(on, '2026-02-03')).words, /by mail/);
      const fresh = await device(BY_MAIL);
      assert.match(await fresh.evaluate(([e, p]) => refusal(() => session.signIn(e, p)), [email, PASSWORD]).then((r) => r.message), /do not match/);
      await fresh.evaluate(([e, p]) => session.signIn(e, p), [email, wanted]);
    }
  },

  async 'a visitor can look and write nothing'() {
    const page = await device();
    const codes = await page.evaluate(async () => Promise.all([
      () => journals.create({ date: '2026-02-01' }), () => tags.add('x'), () => tags.remove('AMD'),
      () => transactions.create({ type: 'expense', amountCents: 1, date: '2026-02-01', category: 'Other' }),
      () => journals.remove('x'), () => trades.create('x'),
      async () => images.add({ journalId: 'x', kind: 'entry', file: await picture() }),
      () => database.writeQuietly(['tags'], async (store) => { await database.ask(store('tags').put({ key: 'q', name: 'q' })); }),
    ].map(async (call) => (await refusal(call))?.code)));
    assert.deepEqual(new Set(codes), new Set(['signed-out']));
    assert.equal(await page.evaluate(() => journals.list().then((all) => all.length)), 0);
  },

  async 'records of every kind go both ways, edited and deleted'() {
    const { a, b } = await pair();
    const day = await makeDay(a, '2026-03-02', 'from A 📈');
    const pay = await a.evaluate(async () => {
      await tags.add('Mine');
      await tags.remove('AMD');
      return (await transactions.create({ type: 'income', amountCents: 5000, date: '2026-03-02', category: 'Refunds' })).id;
    });
    await sync(a, b);
    let all = await same(a, b);
    assert.deepEqual([all.journals.length, all.trades.length, all.images.length, all.transactions.length], [1, 1, 1, 1]);
    assert.ok(all.tags.some(({ name }) => name === 'Mine') && !all.tags.some(({ name }) => name === 'AMD'));

    await write(b, day.id, 'from B');
    await b.evaluate(async ([d, p]) => {
      await trades.update(d.trade, { pnlCents: -500 });
      await images.update(d.image, { caption: 'seen by B' });
      await transactions.update(p, { amountCents: 7000 });
      await tags.remove('Mine');
      await tags.add('amd');
    }, [day, pay]);
    await sync(b, a);
    all = await same(a, b);
    assert.deepEqual([all.trades[0].pnlCents, all.images[0].caption, all.transactions[0].amountCents], [-500, 'seen by B', 7000]);
    assert.match((await dayOf(a, '2026-03-02')).words, /from A 📈[^]*from B/);

    const second = await makeDay(b, '2026-03-03', 'second', 'blue');
    await a.evaluate(async ([d, p]) => {
      await images.remove(d.image);
      await trades.remove(d.trade);
      await transactions.remove(p);
    }, [day, pay]);
    await sync(a, b, a);
    all = await same(a, b);
    assert.deepEqual([all.trades.map(({ id }) => id), all.images.map(({ id }) => id), all.transactions], [[second.trade], [second.image], []]);
    await a.evaluate((id) => journals.remove(id), second.id);
    await sync(a, b);
    all = await same(a, b);
    assert.deepEqual([all.journals.length, all.trades.length, all.images.length], [1, 0, 0]);
    // The files are gone as well.
    const files = await a.evaluate(async (ids) => Promise.all(ids.map((id) => refusal(() => server.fetchImage(id)))), [day.image, second.image]);
    assert.deepEqual(files.map((each) => each?.code), ['gone', 'gone']);
  },

  async 'backtests go both ways, several of one day, and never into the Journal'() {
    const { a, b } = await pair();
    await makeDay(a, '2026-04-01', 'the real day');
    const made = await a.evaluate(async () => {
      const { journals: days, trades: deals, images: charts } = backtestBook;
      const ids = [];
      for (const text of ['first try', 'second try']) {
        const { id } = await days.create(ids.length ? {} : { date: '2026-04-01' });
        const trade = await deals.create(id, { pnlCents: -500 });
        const image = await charts.add({ journalId: id, kind: 'page', file: await picture() });
        await charts.add({ journalId: id, tradeId: trade.id, kind: 'entry', file: await picture('blue') });
        await days.update(id, { page: [{ text }, { image: image.id }] });
        ids.push(id);
      }
      return ids;
    });
    await sync(a, b);
    const there = await same(a, b);
    assert.deepEqual([there.journals, there.trades, there.images, there.backtests, there.backtestTrades, there.backtestImages]
      .map((records) => records.length), [1, 1, 1, 2, 2, 4]);
    assert.ok(there.backtestImages.every(({ sum }) => sum), 'a chart is without its bytes');

    // Written on at both, then one deleted here while the other device writes on it.
    const add = (page, id, text) => page.evaluate(async ([which, more]) => {
      const { page: blocks } = await backtestBook.journals.get(which);
      await backtestBook.journals.update(which, { page: [...blocks, { text: more }] });
    }, [id, text]);
    await add(a, made[0], 'from a');
    await add(b, made[0], 'from b');
    await sync(a, b, a);
    const both = (await same(a, b)).backtests.find(({ id }) => id === made[0]);
    assert.ok(['first try', 'from a', 'from b'].every((text) => both.page.some((part) => part.text?.includes(text))));
    await a.evaluate((id) => backtestBook.journals.remove(id), made[0]);
    await add(b, made[0], 'still wanted');
    await sync(a, b, a, b);
    const back = await same(a, b);
    assert.deepEqual([back.backtests.length, back.backtestTrades.length, back.backtestImages.length], [2, 2, 4]);
    assert.deepEqual([back.journals, back.trades, back.images], [there.journals, there.trades, there.images]);

    for (const id of made) await b.evaluate((which) => backtestBook.journals.remove(which), id);
    await sync(b, a);
    const left = await same(a, b);
    assert.deepEqual([left.backtests.length, left.backtestTrades.length, left.backtestImages.length, left.journals.length], [0, 0, 0, 1]);
  },

  async 'the starting balance goes to the other device, the newer one counts, and no other account sees it'() {
    const { a, b } = await pair();
    const set = (page, startingBalanceCents) => page.evaluate(async (cents) => {
      const { settings } = await import('/js/data/store.js');
      await settings.update({ startingBalanceCents: cents });
    }, startingBalanceCents);
    const held = (page) => page.evaluate(async () => (await (await import('/js/data/store.js')).settings.get()).startingBalanceCents);
    await set(a, 5000000);
    await sync(a, b);
    assert.equal(await held(b), 5000000);
    await set(a, 100);
    await set(b, 200);
    await sync(a, b, a);
    assert.deepEqual([await held(a), await held(b)], [200, 200]);
    await same(a, b);
    const { a: stranger } = await pair();
    await sync(stranger);
    assert.equal(await held(stranger), null);
  },

  async 'more rows than one answer or one push holds'() {
    const { a, b } = await pair();
    await a.evaluate(async () => {
      for (let i = 0; i < 450; i += 1) await transactions.create({ type: 'expense', amountCents: i + 1, date: '2026-03-02', category: 'Other' });
      const { id } = await journals.create({ date: '2026-03-02' });
      await journals.update(id, { page: [{ text: 'é'.repeat(200000) }] });
    });
    await sync(a, b);
    assert.equal((await same(a, b)).transactions.length, 450);
  },

  async 'what is written offline goes out later'() {
    const { a, b } = await pair();
    const first = await makeDay(a, '2026-03-04', 'online');
    await sync(a, b);
    await offline(a);
    await write(a, first.id, 'offline words');
    await makeDay(a, '2026-03-05', 'offline day', 'green');
    const state = await a.evaluate(async () => { await syncing.sync(); return syncing.getStatus(); });
    assert.equal(state.state, 'offline');
    assert.ok(state.left > 3);
    await offline(a, false);
    await sync(a, b);
    await same(a, b);
    assert.match((await dayOf(b, '2026-03-04')).words, /offline words/);
    assert.equal((await dayOf(b, '2026-03-05')).images.length, 1);
  },

  async 'an answer that is lost does no harm'() {
    const { a, b } = await pair();
    let lost = 0;
    const lose = async (route) => { await route.fetch(); lost += 1; await route.abort(); };
    for (const what of ['**/rpc/push_records', '**/storage/v1/object/images/**']) {
      await a.context().route(what, lose, { times: 2 });
    }
    const day = await makeDay(a, '2026-03-06', 'once');
    for (let i = 0; i < 6; i += 1) await a.evaluate(() => syncing.sync());
    // Lost again, and written over by B before A has heard.
    await a.context().route('**/rpc/push_records', lose, { times: 1 });
    await write(a, day.id, 'unheard');
    await a.evaluate(() => syncing.sync());
    await sync(b);
    await write(b, day.id, 'by B');
    await sync(b, a, b);
    const all = await same(a, b);
    assert.deepEqual([all.journals.length, all.trades.length, all.images.length], [1, 1, 1]);
    const { words } = await dayOf(b, '2026-03-06');
    for (const text of ['once', 'unheard', 'by B']) assert.equal(words.split(text).length, 2, words);
    await a.context().route('**/storage/v1/object/images', lose, { times: 1 });
    await a.evaluate((id) => journals.remove(id), day.id);
    for (let i = 0; i < 2; i += 1) await a.evaluate(() => syncing.sync());
    await sync(a, b);
    assert.equal((await same(a, b)).images.length, 0);
    assert.ok(lost >= 5, `only ${lost} were lost`);
  },

  async 'the same day begun on two devices becomes one'() {
    const { a, b } = await pair();
    await Promise.all([offline(a), offline(b)]);
    await makeDay(a, '2026-03-09', 'morning on A');
    const onB = await makeDay(b, '2026-03-09', 'evening on B', 'blue');
    await b.evaluate((id) => journals.update(id, { pnlCents: 4200, missed: 'a long one', tags: ['OTE'] }), onB.id);
    await Promise.all([offline(a, false), offline(b, false)]);
    await sync(a, b, a, b);
    const all = await same(a, b);
    assert.deepEqual([all.journals.length, all.trades.length, all.images.length], [1, 2, 2]);
    const day = await dayOf(a, '2026-03-09');
    assert.match(day.words, /morning on A/);
    assert.match(day.words, /evening on B/);
    for (const { id } of all.images) assert.ok(day.words.includes(`[${id}]`));
    assert.deepEqual([day.trades.length, day.journal.pnlCents, day.journal.missed, day.journal.tags], [2, 4200, 'a long one', ['OTE']]);
  },

  async 'the same day begun on two devices that sync at the same moment'() {
    for (let i = 0; i < 3; i += 1) {
      const { a, b } = await pair();
      await Promise.all([makeDay(a, '2026-03-09', 'AAA'), makeDay(b, '2026-03-09', 'BBB', 'blue')]);
      await Promise.all([a, b].map((page) => page.evaluate(() => syncing.sync())));
      await sync(a, b, a, b);
      const all = await same(a, b);
      assert.deepEqual([all.journals.length, all.trades.length, all.images.length], [1, 2, 2]);
      assert.match((await dayOf(a, '2026-03-09')).words, /AAA[^]*BBB|BBB[^]*AAA/);
    }
  },

  async 'the same day edited on two devices keeps both'() {
    const { a, b } = await pair();
    const day = await makeDay(a, '2026-03-10', 'both know this');
    await sync(a, b);
    await Promise.all([offline(a), offline(b)]);
    for (const [page, name] of [[a, 'A'], [b, 'B']]) {
      await write(page, day.id, `only ${name} wrote this`);
      await page.evaluate(async ([d, who]) => {
        await journals.update(d.id, { missed: `missed by ${who}`, pnlCents: who === 'A' ? 100 : 200 });
        await trades.update(d.trade, { management: `managed by ${who}`, ...(who === 'A' ? { setup: 'A only' } : { r: '2' }) });
        await trades.create(d.id, { instrument: who });
      }, [day, name]);
    }
    await Promise.all([offline(a, false), offline(b, false)]);
    await sync(a, b, a, b);
    await same(a, b);
    const got = await dayOf(a, '2026-03-10');
    for (const text of ['both know this', 'only A wrote this', 'only B wrote this']) assert.equal(got.words.split(text).length, 2, got.words);
    assert.match(got.words, /P&L also entered: \+\$1\.00/);
    assert.match(got.journal.missed, /missed by A/);
    assert.match(got.journal.missed, /missed by B/);
    assert.equal(got.trades.length, 3);
    const trade = got.trades.find(({ id }) => id === day.trade);
    assert.match(trade.management, /managed by A/);
    assert.match(trade.management, /managed by B/);
    assert.deepEqual([trade.setup, trade.r], ['A only', '2']);
  },

  async 'a change to one part of a record survives an unrelated change on a device that is behind'() {
    const { a, b } = await pair();
    const ids = await a.evaluate(async () => {
      const day = await journals.create({ date: '2026-12-10', pnlCents: 10000 });
      const trade = await trades.create(day.id, { instrument: 'NQ', exit: '100', pnlCents: 10000, notes: 'n', tags: ['AMD', 'OTE'] });
      const image = await images.add({ journalId: day.id, tradeId: trade.id, kind: 'entry', file: await picture() });
      const test = await backtestBook.journals.create({});
      const tested = await backtestBook.trades.create(test.id, { exit: '100', pnlCents: 10000 });
      const payment = await transactions.create({ type: 'expense', amountCents: 5000, date: '2026-12-10', category: 'Resets' });
      return { day: day.id, trade: trade.id, image: image.id, test: test.id, tested: tested.id, payment: payment.id };
    });
    await sync(a, b);
    await offline(b);
    await a.evaluate(async (d) => {
      await journals.update(d.day, { pnlCents: -25000, tags: ['MMXM'], premarket: { bias: 'down' } });
      await trades.update(d.trade, { exit: '200', pnlCents: -25000, tags: ['AMD'] });
      await images.update(d.image, { caption: 'corrected' });
      await backtestBook.trades.update(d.tested, { exit: '200', pnlCents: -25000 });
      await transactions.update(d.payment, { amountCents: 9900, type: 'income', category: 'Refunds' });
    }, ids);
    await sync(a);
    // Later by the clock, and on the old figures. Twice, since only the first change knows the account's version.
    await b.evaluate(async (d) => {
      for (const text of ['only', 'only a note']) {
        await journals.update(d.day, { missed: text, premarket: { draw: 'highs' } });
        await trades.update(d.trade, { notes: `n, ${text}` });
        await images.update(d.image, { kind: 'exit' });
        await backtestBook.trades.update(d.tested, { notes: text });
        await transactions.update(d.payment, { notes: text });
      }
    }, ids);
    await offline(b, false);
    await sync(b, a);
    const all = await same(a, b);
    const [day] = all.journals;
    assert.deepEqual([day.pnlCents, day.missed, day.tags, day.premarket.bias, day.premarket.draw, day.page ?? null],
      [-25000, 'only a note', ['MMXM'], 'down', 'highs', null]);
    const [trade] = all.trades;
    assert.deepEqual([trade.exit, trade.pnlCents, trade.notes, trade.tags], ['200', -25000, 'n, only a note', ['AMD']]);
    assert.deepEqual([all.images[0].caption, all.images[0].kind], ['corrected', 'exit']);
    const [tested] = all.backtestTrades;
    assert.deepEqual([tested.exit, tested.pnlCents, tested.notes], ['200', -25000, 'only a note']);
    const [payment] = all.transactions;
    assert.deepEqual([payment.amountCents, payment.type, payment.category, payment.notes], [9900, 'income', 'Refunds', 'only a note']);
    assert.deepEqual(await leftOver(a, b), [0, 0]);
  },

  async 'settings are put together by field too'() {
    const { a, b } = await pair();
    // There is only one setting so far; another is added as a later version would.
    const put = (page, change) => page.evaluate((what) => database.write(['settings'], async (store) => {
      const now = await database.ask(store('settings').get('trading')) ?? { id: 'trading', createdAt: 1, updatedAt: 1, startingBalanceCents: null, other: null };
      await database.ask(store('settings').put({ ...now, ...what, updatedAt: Math.max(Date.now(), now.updatedAt + 1) }));
    }), change);
    await put(a, { startingBalanceCents: 100 });
    await sync(a, b);
    await put(a, { startingBalanceCents: 200 });
    await put(b, { other: 'b' });
    await sync(a, b, a);
    const { settings: [one] } = await same(a, b);
    assert.deepEqual([one.startingBalanceCents, one.other], [200, 'b']);
  },

  async 'the same figure changed on two devices: the later counts and the other is written down'() {
    const { a, b } = await pair();
    const ids = await a.evaluate(async () => {
      const day = await journals.create({ date: '2026-12-10', pnlCents: 100 });
      const trade = await trades.create(day.id, { direction: 'long', exit: '1', pnlCents: 100, notes: 'first\nsecond\nthird' });
      const payment = await transactions.create({ type: 'expense', amountCents: 100, date: '2026-12-10', category: 'Resets' });
      return { day: day.id, trade: trade.id, payment: payment.id };
    });
    await sync(a, b);
    const change = (page, who, cents) => page.evaluate(async ([d, name, amount]) => {
      await journals.update(d.day, { pnlCents: amount });
      await trades.update(d.trade, {
        exit: String(amount), pnlCents: amount, direction: name === 'A' ? 'short' : '',
        notes: name === 'A' ? 'first by A\nsecond' : 'first by B\nsecond\nthird',
      });
      await transactions.update(d.payment, { amountCents: amount, notes: `by ${name}`, category: name === 'A' ? 'Other' : 'Equipment' });
    }, [ids, who, cents]);
    await change(a, 'A', 20000);
    await change(b, 'B', 2000);
    await sync(a, b, a);
    const all = await same(a, b);
    const [trade] = all.trades;
    assert.deepEqual([trade.exit, trade.pnlCents, trade.direction], ['2000', 2000, '']);
    assert.deepEqual(trade.notes.split('\n'), ['first by B', 'first by A', 'second', 'Exit also entered: 20000', 'P&L also entered: +$200.00']);
    assert.equal(all.journals[0].pnlCents, 2000);
    assert.deepEqual(all.journals[0].page, [{ text: 'P&L also entered: +$200.00' }]);
    const [payment] = all.transactions;
    assert.deepEqual([payment.amountCents, payment.category, payment.notes], [2000, 'Equipment', 'by B\nby A\nAmount also entered: $200.00']);
  },

  async 'what is taken off a page on one device stays off, and lines written on at both stay'() {
    const { a, b } = await pair();
    const day = await a.evaluate(async () => {
      const { id } = await journals.create({ date: '2026-12-10' });
      const made = [];
      for (const ink of ['red', 'blue', 'gold']) made.push((await images.add({ journalId: id, kind: 'page', file: await picture(ink) })).id);
      const [x, y, z] = made;
      await journals.update(id, { page: [{ text: 'one\ntwo\nthree\nfour' }, { image: x }, { text: 'five' }, { image: y }, { image: z }] });
      return { id, x, y, z };
    });
    await sync(a, b);
    await offline(b);
    await a.evaluate(async ({ id, x, y, z }) => { // a line and an image gone, a line changed, one added
      await journals.update(id, { page: [{ text: 'one\nthree by A\nfour' }, { text: 'five\nsix' }, { image: y }] });
      await images.remove(x);
      await images.remove(z);
    }, day);
    await sync(a);
    await b.evaluate(async ({ id, x, y, z }) => { // the last image, which is no more, is put elsewhere
      await journals.update(id, { page: [{ text: 'one by B\ntwo\nthree by B\nfour' }, { image: z }, { image: x }, { text: 'five' }, { image: y }, { text: 'end' }] });
    }, day);
    await offline(b, false);
    await sync(b, a);
    const all = await same(a, b);
    assert.deepEqual((await dayOf(a, '2026-12-10')).words.split('\n'),
      ['one by B', 'three by A', 'three by B', 'four', 'five', 'six', `[${day.y}]`, 'end']);
    assert.deepEqual(all.images.map(({ id }) => id), [day.y]);

    // Removed here while the other device writes a caption: it is wanted, and has its place again.
    await offline(b);
    await a.evaluate(async ({ id, y }) => {
      await journals.update(id, { page: [{ text: 'short' }] });
      await images.remove(y);
    }, day);
    await b.evaluate(({ y }) => images.update(y, { caption: 'wanted' }), day);
    await write(b, day.id, 'last');
    await sync(a);
    await offline(b, false);
    await sync(b, a);
    assert.equal((await same(a, b)).images.length, 1);
    assert.deepEqual((await dayOf(b, '2026-12-10')).words.split('\n'), ['short', `[${day.y}]`, 'last']);
  },

  async 'changes made while others are on their way, or whose answer is lost, know what they began from'() {
    const { a, b } = await pair();
    const id = await a.evaluate(async () => (await transactions.create({ type: 'expense', amountCents: 1, date: '2026-12-10', category: 'Other' })).id);
    await sync(a, b);
    const change = (page, patch) => page.evaluate(([which, what]) => transactions.update(which, what), [id, patch]);
    for (const isLost of [false, true]) {
      const [first, second] = isLost ? [30, 40] : [10, 20];
      await change(a, { amountCents: first });
      let release;
      let reached;
      const held = new Promise((resolve) => { release = resolve; });
      const there = new Promise((resolve) => { reached = resolve; });
      await a.context().route('**/rpc/push_records', async (route) => {
        const response = await route.fetch();
        reached();
        await held;
        await (isLost ? route.abort() : route.fulfill({ response }));
      }, { times: 1 });
      await a.evaluate(() => { window.pushing = syncing.sync(); });
      await there;
      await change(a, { notes: `during ${first}` });
      await change(a, { description: `during ${first}` });
      await sync(b);
      await change(b, isLost ? { category: 'Equipment' } : { amountCents: second }); // knowing of the first
      await sync(b);
      await offline(a, isLost);
      release();
      await a.evaluate(() => window.pushing);
      await change(a, { date: isLost ? '2026-12-12' : '2026-12-11' });
      await offline(a, false);
      await sync(a, b);
      const { transactions: [got] } = await same(a, b);
      assert.deepEqual([got.amountCents, got.category, got.notes, got.description, got.date],
        isLost ? [30, 'Equipment', 'during 30', 'during 30', '2026-12-12'] : [20, 'Other', 'during 10', 'during 10', '2026-12-11']);
    }
    assert.deepEqual(await leftOver(a, b), [0, 0]);
  },

  async 'what was waiting from before there were bases is put together as it was then'() {
    const { a, b } = await pair();
    const ids = await a.evaluate(async () => {
      const { id } = await journals.create({ date: '2026-12-10' });
      const trade = await trades.create(id, { exit: '1' });
      const payment = await transactions.create({ type: 'expense', amountCents: 1, date: '2026-12-10', category: 'Other' });
      return { trade: trade.id, payment: payment.id };
    });
    await sync(a, b);
    await a.evaluate(async (d) => { await trades.update(d.trade, { exit: '2', setup: 'A' }); await transactions.update(d.payment, { amountCents: 2 }); }, ids);
    await offline(b);
    await b.evaluate(async (d) => { await trades.update(d.trade, { trigger: 'B' }); await transactions.update(d.payment, { notes: 'B' }); }, ids);
    await b.evaluate(() => database.writeQuietly(['bases'], (store) => database.ask(store('bases').clear())));
    await sync(a);
    await offline(b, false);
    await sync(b, a);
    const all = await same(a, b);
    assert.deepEqual([all.trades[0].exit, all.trades[0].setup, all.trades[0].trigger], ['1', 'A', 'B']);
    assert.deepEqual([all.transactions[0].amountCents, all.transactions[0].notes], [1, 'B']);
    assert.deepEqual(await leftOver(a, b), [0, 0]);
  },

  async 'two devices that change anything in any order end the same, and nothing one of them did is lost'() {
    const { a, b } = await pair();
    let state = Number(process.env.SEED ?? 20261210);
    const random = (most) => { // mulberry32
      state = (state + 0x6D2B79F5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) % most;
    };
    const pick = (list) => list[random(list.length)];
    const ids = await a.evaluate(async () => {
      const day = await journals.create({ date: '2026-12-10' });
      await journals.update(day.id, { page: [{ text: Array.from({ length: 12 }, (_, i) => `line${i}`).join('\n') }] });
      const trade = await trades.create(day.id, {});
      const image = await images.add({ journalId: day.id, tradeId: trade.id, kind: 'entry', file: await picture() });
      const payment = await transactions.create({ type: 'expense', amountCents: 1, date: '2026-12-10', category: 'Other' });
      await settings.update({ startingBalanceCents: 1 });
      return { journals: day.id, trades: trade.id, images: image.id, transactions: payment.id, settings: 'trading' };
    });
    await sync(a, b);
    const FIELDS = {
      journals: ['pnlCents', 'missed', 'hypothetical', 'tags'], images: ['caption'], settings: ['startingBalanceCents'],
      trades: ['entry', 'exit', 'pnlCents', 'instrument', 'setup', 'notes', 'tags'], transactions: ['amountCents', 'description', 'notes'],
    };
    const texts = ['missed', 'hypothetical', 'setup', 'notes'];
    let steps = 0;
    let at = 0;
    const extra = new Map(); // id of a trade, or of an image on the page -> its store; made and deleted along the way
    let agreed = await same(a, b);
    for (let round = 0; round < 25; round += 1) {
      const did = [new Map(), new Map()]; // of each device: 'store field' -> value, and what became of lines
      const fate = new Map(); // id -> what each device did to it last
      const lines = [{ gone: new Set(), added: new Set() }, { gone: new Set(), added: new Set() }];
      await Promise.all([offline(a), offline(b)]);
      for (let i = 0, most = 4 + random(12); i < most; i += 1) {
        const who = random(2);
        const page = [a, b][who];
        steps += 1;
        at += 1;
        if (!random(4)) { // a whole trade or image made, changed or deleted
          const known = [...extra].filter(([id]) => (agreed.trades.some((each) => each.id === id) || agreed.images.some((each) => each.id === id)
            || fate.get(id)?.[who]) && fate.get(id)?.[who] !== 'removed');
          const [id, kind] = known.length && random(3) ? pick(known) : [null, pick(['trades', 'images'])];
          const what = id ? pick(['changed', 'removed']) : 'made';
          const which = await page.evaluate(async ([name, is, does, day, text]) => {
            if (does === 'changed') return (await window[name].update(is, name === 'trades' ? { setup: text } : { caption: text })).id;
            const { page: blocks } = await journals.get(day);
            if (does === 'removed') {
              if (name === 'images') await journals.update(day, { page: blocks.filter(({ image }) => image !== is) });
              await window[name].remove(is);
              return is;
            }
            const { id: made } = name === 'trades' ? await trades.create(day, {}) : await images.add({ journalId: day, kind: 'page', file: await picture() });
            if (name === 'images') await journals.update(day, { page: [...blocks, { image: made }] });
            return made;
          }, [kind, id, what, ids.journals, `v${at}x`]);
          extra.set(which, kind);
          fate.set(which, Object.assign(fate.get(which) ?? [], { [who]: what }));
          continue;
        }
        const store = pick(Object.keys(FIELDS));
        if (store === 'journals' && random(3)) {
          const [how, where, word] = [random(3), random(1000), `w${at}x`];
          const { gone, added } = await page.evaluate(async ([id, way, place, text]) => {
            const { page: blocks } = await journals.get(id);
            const all = wordsOf({ page: blocks }).split('\n');
            const i = place % all.length;
            const isImage = all[i].startsWith('[');
            const old = all.splice(i, way && !isImage ? 1 : 0, ...(way === 1 ? [] : [text]));
            await journals.update(id, { page: all.map((line) => (line.startsWith('[') ? { image: line.slice(1, -1) } : { text: line })) });
            return { gone: old, added: way === 1 ? [] : [text] };
          }, [ids.journals, how, where, word]);
          for (const line of gone) if (!lines[who].added.delete(line)) lines[who].gone.add(line);
          for (const line of added) lines[who].added.add(line);
          continue;
        }
        const field = pick(FIELDS[store]);
        const value = /Cents$/.test(field) ? at + 1000 : (field === 'tags' ? [`t${at}`] : (['entry', 'exit'].includes(field) ? String(at + 1000) : `v${at}x`));
        await page.evaluate(([name, id, patch]) => (name === 'settings' ? settings.update(patch) : window[name].update(id, patch)), [store, ids[store], { [field]: value }]);
        did[who].set(`${store} ${field}`, value);
      }
      await Promise.all([offline(a, false), offline(b, false)]);
      if (random(2)) await Promise.all([a, b].map((page) => page.evaluate(() => syncing.sync())));
      const order = random(2) ? [a, b] : [b, a];
      await sync(...order, ...order);
      const now = await same(a, b);
      const label = `round ${round}`;
      const of = (all, name) => all[name].find(({ id }) => id === ids[name]);
      for (const [name, fields] of Object.entries(FIELDS)) {
        for (const field of fields) {
          const [one, two] = did.map((each) => each.get(`${name} ${field}`));
          const got = of(now, name)[field];
          const where = `${label}: ${name} ${field}`;
          const bare = field === 'notes' ? got.split('\n').filter((line) => !/also entered/.test(line)).join('\n') : got;
          if (one === undefined && two === undefined) {
            if (field !== 'notes') assert.deepEqual(got, of(agreed, name)[field], where);
          } else if (one === undefined || two === undefined) assert.deepEqual(bare, one ?? two, where);
          else if (texts.includes(field)) assert.deepEqual(got.split('\n').filter((line) => [one, two].includes(line)).sort(), [one, two].sort(), where);
          else if (field === 'tags') assert.deepEqual([...got].sort(), [...one, ...two].sort(), where);
          else {
            assert.ok([one, two].includes(got), where);
            const other = got === one ? two : one;
            const beside = { trades: of(now, 'trades').notes, transactions: of(now, 'transactions').notes, journals: wordsOfPage(of(now, 'journals').page) }[name];
            const written = /Cents$/.test(field) ? `$${(other / 100).toFixed(2)}` : String(other);
            if (beside !== undefined && /Cents$|^entry$|^exit$/.test(field)) assert.ok(beside.includes(written), `${where}: ${written} is not in ${beside}`);
          }
        }
      }
      const page = new Set(wordsOfPage(of(now, 'journals').page).split('\n'));
      for (const [id, kind] of extra) {
        const does = Object.values(fate.get(id) ?? []);
        const was = agreed[kind].some((each) => each.id === id);
        const stays = does.includes('removed') ? does.includes('changed') : was || does.includes('made') || does.includes('changed');
        assert.equal(now[kind].some((each) => each.id === id), stays, `${label}: ${kind} ${id} ${does}`);
        // Changed here and deleted there, it has its place again only if the page was written on as well.
        const had = does.includes('made') || wordsOfPage(of(agreed, 'journals').page).includes(id);
        if (kind === 'images' && !(stays && (does.includes('removed') || !had))) assert.equal(page.has(`[${id}]`), stays, `${label}: the place of ${id} ${does}`);
      }
      for (const { gone, added } of lines) {
        for (const line of added) assert.ok(page.has(line), `${label}: ${line} is lost`);
        for (const line of gone) assert.ok(!page.has(line), `${label}: ${line} came back`);
      }
      for (const line of wordsOfPage(of(agreed, 'journals').page).split('\n')) {
        assert.ok(line.startsWith('[') || page.has(line) || lines.some(({ gone }) => gone.has(line)), `${label}: ${line} went by itself`);
      }
      assert.deepEqual(await leftOver(a, b), [0, 0], label);
      agreed = now;
    }
    assert.ok(steps > 150, `only ${steps} steps`);
  },

  async 'three devices that write on days, delete them and bring them back end the same, each place with its image'() {
    const { a, b, email } = await pair();
    const c = await device();
    await signIn(c, email);
    await sync(c);
    const all = [a, b, c];
    let state = Number(process.env.SEED ?? 20270101);
    const random = (most) => { // mulberry32
      state = (state + 0x6D2B79F5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) % most;
    };
    let noFiles = false; // no image comes in for a while, as on a device that has not got round to them
    for (const page of all) {
      await page.context().route('**/storage/v1/object/authenticated/**', (route) => (noFiles ? route.fulfill({ status: 503, body: '{}' }) : route.continue()));
    }
    const dates = ['2026-12-10', '2026-12-11'];
    const act = (page, how, date, mark, which) => page.evaluate(async ([does, day, text, place]) => {
      const here = await journals.byDate(day);
      if (!here) {
        if (does === 'write') await journals.create({ date: day, page: [{ text }] });
        return;
      }
      const blocks = here.page ?? [];
      const own = await images.list({ journalId: here.id, coming: true });
      const one = own[place % (own.length || 1)];
      if (does === 'write') await journals.update(here.id, { page: [...blocks, { text }] });
      if (does === 'add') {
        const made = await images.add({ journalId: here.id, kind: 'page', file: await picture() });
        await journals.update(here.id, { page: [...blocks, { image: made.id }] });
      }
      if (does === 'trade') {
        const trade = await trades.create(here.id, { notes: text });
        await images.add({ journalId: here.id, tradeId: trade.id, kind: 'entry', file: await picture() });
      }
      if (does === 'caption' && one) await images.update(one.id, { caption: text });
      if (does === 'take' && one) {
        await journals.update(here.id, { page: blocks.filter(({ image }) => image !== one.id) });
        await images.remove(one.id);
      }
      if (does === 'delete') await journals.remove(here.id);
    }, [how, date, mark, which]);
    const ways = ['write', 'write', 'add', 'add', 'trade', 'caption', 'take', 'delete'];
    for (let round = 0; round < 12; round += 1) {
      noFiles = random(3) === 0;
      for (let i = 0; i < 12; i += 1) {
        const page = all[random(3)];
        if (random(3)) await act(page, ways[random(ways.length)], dates[random(2)], `w${round}-${i}`, random(100));
        else await page.evaluate(() => syncing.sync());
      }
      noFiles = false;
      await sync(...all, ...all, ...all);
      const now = await Promise.all(all.map((page) => page.evaluate(() => everything())));
      const label = `seed ${process.env.SEED ?? ''} round ${round}`;
      for (const other of now.slice(1)) assert.deepEqual(other, now[0], label);
      const [{ journals: days, images: pictures }] = now;
      assert.ok(pictures.every(({ sum }) => sum), `${label}: an image without its bytes`);
      for (const { page: blocks } of days) {
        for (const { image } of blocks ?? []) assert.ok(!image || pictures.some(({ id }) => id === image), `${label}: an empty place for ${image}`);
      }
      assert.deepEqual(await leftOver(...all), [0, 0, 0], label);
    }
  },

  async 'a day that is kept has no place for an image that was deleted before it came'() {
    const { a, b } = await pair();
    const day = await makeDay(a, '2026-12-10', 'from a');
    await sync(a);
    await b.context().route('**/storage/v1/object/authenticated/**', (route) => route.fulfill({ status: 503, body: '{}' }));
    await standing(b);
    await write(b, day.id, 'from b');
    await a.evaluate((id) => journals.remove(id), day.id);
    await sync(a);
    await b.context().unroute('**/storage/v1/object/authenticated/**');
    await sync(b, a, b);
    const { journals: [kept], images: none } = await same(a, b);
    assert.deepEqual([kept.page, none], [[{ text: 'from a' }, { text: 'from b' }], []]);
  },

  async 'the images of an open day come first, and what is written goes out between the others'() {
    const email = newEmail();
    const [a, b] = [await device(), await device()];
    await signUp(a, email);
    const days = [];
    for (let i = 1; i <= 9; i += 1) days.push(await makeDay(a, `2026-12-0${i}`, `day ${i}`, `rgb(${i}, 0, 0)`));
    await sync(a);
    const asked = [];
    const held = [];
    await b.context().route('**/storage/v1/object/authenticated/**', async (route) => {
      asked.push(route.request().url().split('/').at(-1));
      await new Promise((resolve) => { held.push(resolve); });
      await route.continue().catch(() => {});
    });
    await signIn(b, email);
    await becomes(async () => asked.length, 3);
    // All is saved and there; only the images are still to come, and nobody is told that they are changes.
    assert.deepEqual(await b.evaluate(async () => {
      const { state, left, coming } = syncing.getStatus();
      return [state, left, coming, await syncing.countLeft(), (await journals.list()).length];
    }), ['saved', 0, 9, 0, 9]);
    const wanted = days.map(({ image }) => image).filter((image) => !asked.includes(image)).at(-1);
    const { id } = days.find(({ image }) => image === wanted);
    assert.deepEqual(await b.evaluate((day) => images.list({ journalId: day }), id), []);
    held.shift()();
    await becomes(async () => asked.length, 4);
    assert.equal(asked[3], wanted);
    // Written while the others are on their way, it does not wait for all of them.
    await write(b, id, 'written meanwhile');
    const ended = b.evaluate(() => syncing.sync());
    while (held.length) held.shift()();
    await becomes(async () => asked.length, 7);
    assert.ok(wordsOfPage((await direct(`/rest/v1/records?select=data&store=eq.journals&id=eq.${id}`, {
      token: await b.evaluate(() => JSON.parse(localStorage['aevum-session']).access_token) })).said[0].data.page).includes('written meanwhile'));
    for (let i = 0; i < 20 && asked.length < 9; i += 1) { while (held.length) held.shift()(); await wait(50); }
    const letGo = setInterval(() => { while (held.length) held.shift()(); }, 20);
    await ended;
    clearInterval(letGo);
    assert.equal(new Set(asked).size, asked.length, 'an image was fetched twice');
    await sync(a, b);
    await same(a, b);
    // What a page in another tab looks for is known to the one that fetches.
    const tab = await visit(await b.context().newPage());
    const wishesOf = (page) => page.evaluate(async () => (await import('/js/data/pictures.js')).wishes()[0]);
    await wishesOf(b);
    await tab.evaluate(async () => (await import('/js/data/pictures.js')).wish(['from the other tab']));
    await becomes(() => wishesOf(b), 'from the other tab');
  },

  async 'what this browser has sent is not fetched back, and nothing of another device is missed for it'() {
    const { a, b } = await pair();
    const day = await makeDay(a, '2026-12-10', 'start');
    await sync(a, b);
    let rows = [];
    a.on('response', async (response) => {
      if (/rest\/v1\/records\?/.test(response.url())) rows.push(...await response.json().catch(() => []));
    });
    for (let i = 0; i < 4; i += 1) {
      await write(a, day.id, `a${i}`);
      await sync(a);
    }
    await sync(a);
    assert.deepEqual(rows, []);
    // Written by the other between two of its own, which have a higher rev than that.
    await b.evaluate(() => transactions.create({ type: 'expense', amountCents: 5, date: '2026-12-10', category: 'Other' }));
    await sync(b);
    const release = await holdRows(a);
    const round = a.evaluate(() => syncing.sync());
    await release.there;
    await b.evaluate(() => transactions.create({ type: 'expense', amountCents: 7, date: '2026-12-10', category: 'Other' }));
    await sync(b);
    await write(a, day.id, 'between');
    release.release();
    await round;
    await sync(a, b);
    await same(a, b);
    assert.deepEqual([...new Set(rows.map(({ store }) => store))], ['transactions']);
    // After a reload, and with the browser emptied, all the same.
    await visitAgain(a);
    await write(a, day.id, 'after');
    await sync(a, b);
    await same(a, b);
  },

  async 'writing on and on is sent now and then, and at once when the page is left'() {
    const { a, b } = await pair();
    const day = await makeDay(a, '2026-12-10', 'start');
    await sync(a);
    let sent = 0;
    a.on('request', (request) => { if (/push_records/.test(request.url())) sent += 1; });
    for (let i = 0; i < 12; i += 1) {
      await write(a, day.id, `w${i}`);
      await wait(500);
    }
    assert.ok(sent <= 1, `sent ${sent} times in 6 s`);
    await a.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await becomes(() => a.evaluate(() => syncing.countLeft()), 0);
    await sync(a, b);
    assert.ok((await dayOf(b, '2026-12-10')).words.endsWith('w11'));
  },

  async 'the later change counts also when one of the clocks is wrong'() {
    const { a, b } = await pair();
    await b.context().addInitScript(() => {
      const RealDate = Date;
      window.Date = class extends RealDate {
        constructor(...given) { super(...(given.length ? given : [RealDate.now() - 3600000])); }
        static now() { return RealDate.now() - 3600000; }
      };
    });
    await visitAgain(b);
    const id = await a.evaluate(async () => (await journals.create({ date: '2026-12-10' })).id);
    await sync(a, b);
    await Promise.all([offline(a), offline(b)]);
    await a.evaluate((day) => journals.update(day, { pnlCents: 100 }), id);
    await wait(2500); // the account says its time in whole seconds
    await b.evaluate((day) => journals.update(day, { pnlCents: 200 }), id);
    await Promise.all([offline(a, false), offline(b, false)]);
    await sync(a, b, a);
    const { journals: [day] } = await same(a, b);
    assert.equal(day.pnlCents, 200);
    assert.ok(wordsOfPage(day.page).includes('$1.00'));
  },

  async 'two days that trade dates'() {
    const { a, b } = await pair();
    const [one, two] = [await makeDay(a, '2026-03-11', 'one'), await makeDay(a, '2026-03-12', 'two', 'blue')];
    const trade = (page, from, to) => page.evaluate(async ([x, y]) => {
      const [{ date: dx }, { date: dy }] = [await journals.get(x), await journals.get(y)];
      await journals.update(x, { date: '2026-12-30' });
      await journals.update(y, { date: dx });
      await journals.update(x, { date: dy });
    }, [from.id, to.id]);
    await sync(a, b);
    await trade(a, one, two);
    await sync(a, b);
    assert.equal((await same(a, b)).journals.length, 2);
    assert.match((await dayOf(b, '2026-03-12')).words, /^one/);

    // Once more, while the other has written about one of them, before or after.
    for (const first of [a, b]) {
      const writer = first === a ? b : a;
      await offline(writer);
      const late = async () => write(writer, one.id, `late ${first === a ? 1 : 2}`);
      if (first === a) { await trade(first, one, two); await late(); } else { await late(); await trade(first, one, two); }
      await sync(first);
      await offline(writer, false);
      await sync(writer, first, writer);
      const all = await same(a, b);
      assert.equal(all.journals.length, 2, 'two days became one');
      assert.match(all.journals.find(({ id }) => id === one.id).page.map(({ text }) => text).join(), new RegExp(`late ${first === a ? 1 : 2}`));
    }
  },

  async 'a day deleted on one device and untouched on the other goes'() {
    const { a, b } = await pair();
    const day = await makeDay(a, '2026-03-16', 'to go');
    await sync(a, b);
    await offline(b);
    await a.evaluate((id) => journals.remove(id), day.id);
    await sync(a);
    await offline(b, false);
    await sync(b, a);
    const all = await same(a, b);
    assert.deepEqual([all.journals, all.trades, all.images], [[], [], []]);
  },

  async 'a day deleted on one device and written on at the other stays whole'() {
    const edits = {
      page: (d) => journals.update(d.id, { page: [{ text: 'still wanted' }, { image: d.image }] }),
      trade: (d) => trades.create(d.id, { instrument: 'still wanted' }),
      image: async (d) => images.add({ journalId: d.id, kind: 'entry', tradeId: d.trade, file: await picture('gold') }),
    };
    for (const [what, edit] of Object.entries(edits)) {
      for (const deleterFirst of [true, false]) {
        const { a, b } = await pair();
        const day = await makeDay(a, '2026-03-17', 'before');
        await sync(a, b);
        await Promise.all([offline(a), offline(b)]);
        await a.evaluate((id) => journals.remove(id), day.id);
        await b.evaluate(`(${edit})(${JSON.stringify(day)})`);
        await Promise.all([offline(a, false), offline(b, false)]);
        await sync(...(deleterFirst ? [a, b, a, b] : [b, a, b, a]));
        const all = await same(a, b);
        const label = `${what}, ${deleterFirst ? 'deleted' : 'written'} first`;
        assert.equal(all.journals.length, 1, label);
        assert.equal(all.trades.length, what === 'trade' ? 2 : 1, label);
        assert.equal(all.images.length, what === 'image' ? 2 : 1, label);
        const fresh = await device(); // the files are really there, for a device that has nothing
        await signIn(fresh, await a.evaluate(() => whose.account.email));
        await sync(fresh);
        await same(a, fresh);
      }
    }
  },

  async 'what was written before there was an account comes along'() {
    const page = await device();
    await accounts(page, false);
    await visit(page);
    const day = await makeDay(page, '2026-04-01', 'from before');
    await makeDay(page, '2026-04-02', 'also before', 'blue');
    // As the form once kept it, with images and no page.
    const old = await page.evaluate(async () => {
      const { id } = await journals.create({ date: '2026-04-03', notes: 'old notes', premarket: { bias: 'up' } });
      await images.add({ journalId: id, kind: 'premarket', file: await picture('green') });
      await transactions.create({ type: 'expense', amountCents: 900, date: '2026-04-01', category: 'Resets' });
      await tags.add('Early');
      return id;
    });
    const before = await page.evaluate(() => everything('aevum'));
    await accounts(page, true);
    await visit(page);
    const email = newEmail();
    assert.deepEqual(await signUp(page, email), { brought: 4 });
    await sync(page);
    const b = await device();
    await signIn(b, email);
    await sync(b);
    const all = await same(page, b);
    assert.deepEqual(all, before);
    assert.deepEqual(await page.evaluate(() => everything('aevum')), before);

    await page.evaluate(() => adopt.bringIn());
    await sync(page, b);
    assert.deepEqual(await same(page, b), before);
    assert.equal(await page.evaluate(async () => (await adopt.deviceRecords()).isNew), false);

    // A day deleted from the account, and then asked for again.
    await page.evaluate(async ([x, y]) => { await journals.remove(x); await journals.remove(y); }, [day.id, old]);
    await sync(page, b);
    await page.evaluate(() => adopt.bringIn());
    await sync(page, b);
    assert.deepEqual((await same(page, b)).images, before.images);
    const fresh = await device();
    await signIn(fresh, email);
    await sync(fresh);
    await same(page, fresh);
  },

  async 'a day from before joins the one already in the account'() {
    const email = newEmail();
    const [a, b] = [await device(), await device()];
    await signUp(a, email);
    await makeDay(a, '2026-04-06', 'in the account');
    await sync(a);
    await accounts(b, false);
    await visit(b);
    await makeDay(b, '2026-04-06', 'in the browser', 'blue');
    const before = await b.evaluate(() => everything('aevum'));
    await accounts(b, true);
    await visit(b);
    assert.deepEqual(await signIn(b, email), { brought: 1 });
    await sync(b, a, b);
    for (let i = 0; i < 2; i += 1) {
      const all = await same(a, b);
      assert.deepEqual([all.journals.length, all.trades.length, all.images.length], [1, 2, 2]);
      const { words } = await dayOf(a, '2026-04-06');
      for (const text of ['in the account', 'in the browser']) assert.equal(words.split(text).length, 2, words);
      await b.evaluate(() => adopt.bringIn());
      await sync(b, a);
    }
    assert.deepEqual(await b.evaluate(() => everything('aevum')), before);
  },

  async 'signing out or in as someone else in the middle of a round mixes nothing'() {
    const { a, b, email } = await pair();
    await makeDay(a, '2026-04-07', 'of the first');
    await sync(a);
    // B is reading its rows when it signs out.
    let held = await holdRows(b);
    const second = newEmail();
    await b.evaluate(() => { window.reading = syncing.sync(); });
    await held.there;
    const got = await b.evaluate(() => { whose.setAccount(null); });
    held.release();
    await b.evaluate(() => window.reading);
    assert.equal((await b.evaluate(() => everything('aevum'))).journals.length, 0, 'an account’s day went into the open');
    assert.equal(got, undefined);

    await signIn(b, email);
    await sync(b);
    await b.evaluate(async () => { await transactions.create({ type: 'expense', amountCents: 1, date: '2026-04-07', category: 'Other' }); });
    held = await holdRows(b);
    await b.evaluate(() => { window.reading = syncing.sync(); });
    await held.there;
    await b.evaluate(async ([e, p]) => (await session.signUp(e, p)).settle('keep'), [second, PASSWORD]);
    held.release();
    await b.evaluate(() => window.reading);
    await sync(b);
    const mine = await b.evaluate(() => everything());
    assert.deepEqual([mine.journals, mine.transactions], [[], []]);
    const fresh = await device();
    await signIn(fresh, second);
    await sync(fresh);
    assert.deepEqual((await same(b, fresh)).transactions, []);
  },

  async 'odd letters that the account cannot hold do not stop the rest'() {
    const { a, b } = await pair();
    await a.evaluate(async () => {
      const { id } = await journals.create({ date: '2026-04-08' });
      await journals.update(id, { page: [{ text: 'before\u0000after \ud83d half' }] });
    });
    await sync(a, b);
    assert.match((await dayOf(b, '2026-04-08')).words, /before.?after/);
  },

  async 'typing on a day while the other device writes on it loses nothing'() {
    const { a, b } = await pair();
    const day = await makeDay(a, '2026-05-04', 'start');
    await sync(a, b);
    await a.evaluate(async (date) => {
      const [{ createDay }, { pageOf }, { JOURNAL }] = await Promise.all(['sections/journal/day', 'data/earlier', 'sections/journal/books'].map((name) => import(`/js/${name}.js`)));
      const journal = await journals.byDate(date);
      window.day = createDay({ book: JOURNAL, journal, blocks: pageOf(journal, []), back() {}, onMove() {}, onRemoved() {}, onLost() {} });
      document.body.append(window.day.node);
    }, '2026-05-04');
    const sheet = a.locator('.page-sheet[contenteditable=true]');
    await sheet.click();
    await a.keyboard.press('Control+End');
    const typed = [];
    for (let i = 0; i < 6; i += 1) {
      const text = `typed${i}`;
      typed.push(text);
      await a.keyboard.press('Enter');
      await a.keyboard.type(text.slice(0, 3), { delay: 20 });
      if (i === 3) await b.evaluate(async ([id]) => { const image = await images.add({ journalId: id, kind: 'page', file: await picture('gold') }); const { page } = await journals.get(id); await journals.update(id, { page: [...page, { image: image.id }] }); }, [day.id]);
      else await write(b, day.id, `sent${i}`);
      await sync(b);
      // It comes in between two letters, or just after a pause long enough to be stored.
      if (i % 2) await a.waitForTimeout(650);
      const coming = a.evaluate(() => syncing.sync());
      await a.keyboard.type(text.slice(3), { delay: 60 });
      await coming;
    }
    await a.waitForTimeout(900);
    const onSheet = await sheet.innerText();
    await a.evaluate(() => window.day.destroy());
    await sync(a, b, a);
    const all = await same(a, b);
    const { words } = await dayOf(b, '2026-05-04');
    for (const text of ['start', ...typed, 'sent0', 'sent1', 'sent2', 'sent4', 'sent5']) {
      assert.ok(words.includes(text), `${text} is lost:\n${words}`);
      assert.ok(onSheet.includes(text), `${text} is not on the open sheet:\n${onSheet}`);
    }
    assert.equal(all.images.length, 2);
    for (const { id } of all.images) assert.ok(words.includes(`[${id}]`), 'an image is off the page');
  },

  // ---------- The first time in a browser, and what may go wrong in a round ----------

  async 'a browser that is new to an account says so until all is here, keeps what has come, and is then the same'() {
    const email = newEmail();
    const a = await device();
    await signUp(a, email);
    await sync(a);
    const many = 230; // more than one answer holds
    const ids = await a.evaluate(async (count) => {
      const { addDays } = await import('/js/data/dates.js');
      const day = await journals.create({ date: '2024-01-01' });
      const trade = await trades.create(day.id, { pnlCents: 100 });
      await database.write(['journals', 'trades'], async (store) => {
        for (let i = 1; i < count; i += 1) {
          await database.ask(store('journals').put({ ...day, id: `day${i}`, date: addDays('2024-01-01', i), page: [{ text: `words ${i}` }] }));
          await database.ask(store('trades').put({ ...trade, id: `trade${i}`, journalId: `day${i}` }));
        }
      });
      // From before there was a page: what it shows are its own images.
      const old = await images.add({ journalId: day.id, kind: 'premarket', file: await picture('green') });
      await journals.update('day7', { page: null });
      const own = await images.add({ journalId: 'day7', kind: 'premarket', file: await picture('red') });
      await transactions.create({ type: 'expense', amountCents: 900, date: '2024-01-01', category: 'Resets' });
      return { old: old.id, own: own.id };
    }, many);
    await sync(a);
    // Written on later than its trades, a day comes after them in the order of the account.
    await a.evaluate(() => database.write(['journals'], async (store) => {
      for (const day of await database.ask(store('journals').getAll())) await database.ask(store('journals').put({ ...day, missed: 'later', updatedAt: day.updatedAt + 1 }));
    }));
    await sync(a);

    const { page, errors } = await site({ width: 1280, height: 800 }, '#journal');
    await page.waitForSelector('.journal-library:not([hidden])');
    assert.match(await page.textContent('.journal-library'), /0 entries.*Nothing is written yet/); // a visitor: nobody's, and truly empty
    let asked = 0;
    let most = 3; // the two first questions, and one portion of days
    await page.context().route('**/rest/v1/records*', (route) => { asked += 1; return asked > most ? route.abort() : route.continue(); });
    await page.evaluate(() => { window.looks = []; new MutationObserver(() => looks.push(document.querySelector('.journal-library')?.innerText ?? '')).observe(document.body, { childList: true, subtree: true, characterData: true }); });
    await page.evaluate(async ([e, p]) => { await (await import('/js/account/session.js')).signIn(e, p); }, [email, PASSWORD]);
    const late = page.getByText('Your journal could not be brought in yet.');
    await late.waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.journal-card[data-id]').length === 200);
    const wall = await page.innerText('.journal-library');
    assert.match(wall, /200 entries so far/);
    assert.doesNotMatch(wall, /trades|recorded/i); // the days are here, their trades are not
    const looks = await page.evaluate(() => window.looks);
    assert.ok(looks.some((text) => /Bringing your journal in…/.test(text)), 'nothing was said at first');
    assert.ok(!looks.some((text, i) => i > 0 && /Nothing is written yet/.test(text) && /Bringing|could not/.test(text)), 'said to be empty');
    await shot(page, 'first-journal');
    for (const [hash, some, none] of [['#calendar', /Your journal could not be brought in yet/, /No journals yet|Nothing recorded|no decided/],
      ['#expenses', /Your records could not be brought in yet/, /\$0\.00|Nothing is written here yet|No trading results yet/],
      ['#backtest', /Your backtests could not be brought in yet/, /Nothing is written yet|No results recorded|0 backtests/]]) {
      await page.evaluate((to) => { location.hash = to; }, hash);
      await page.getByText(/could not be brought in yet/).filter({ visible: true }).waitFor();
      await page.waitForTimeout(400);
      const text = await page.locator('.shell-main').innerText();
      assert.match(text, some);
      assert.doesNotMatch(text, none, hash);
      await shot(page, `first-${hash.slice(1)}`);
    }

    // Meanwhile: here, a day on a date that has one, a day of its own, and one that had come is deleted
    // before its trade was here; on the other device a day is written on, and one is made.
    await page.evaluate(async () => {
      const store = await import('/js/data/store.js');
      const own = await store.journals.create({ date: '2024-04-09' }); // day99 is still to come
      await store.journals.update(own.id, { page: [{ text: 'mine too' }] });
      await store.journals.create({ date: '2026-01-01' });
      await store.journals.remove('day3');
    });
    await a.evaluate(async () => {
      await journals.update('day5', { page: [{ text: 'written meanwhile' }] });
      await trades.create('day5', { instrument: 'NEW' });
      await journals.remove('day6');
      await makeMore();
      async function makeMore() { const { id } = await journals.create({ date: '2026-01-02' }); await trades.create(id, {}); }
    });
    await sync(a);
    const before = asked;
    most = Infinity;
    await visitAgain(page);
    await sync(page);
    assert.ok(asked - before < 20, `${asked - before} questions for the rest`);
    await sync(a, page, a);
    const all = await same(a, page);
    assert.equal(all.journals.length, many + 2 - 2);
    assert.equal(all.trades.length, many + 2 - 2);
    const text = (date) => dayOf(a, date).then((day) => day.words);
    assert.match(await text('2024-04-09'), /words 99/);
    assert.match(await text('2024-04-09'), /mine too/);
    assert.equal(await text('2024-01-06'), 'written meanwhile');
    assert.deepEqual(all.images.map(({ id }) => id).sort(), [ids.old, ids.own].sort());
    assert.equal(await page.evaluate(() => database.read(['meta'], async (store) => database.ask(store('meta').get('bringing')))), undefined);
    await page.goto(`${SITE}/index.html#journal`);
    await page.getByText(`${many} entries`, { exact: true }).waitFor();
    assert.equal(await page.getByText(/Bringing your|could not be brought/).filter({ visible: true }).count(), 0);
    assert.deepEqual(errors.filter((line) => !/Failed to load resource/.test(line)), []);
  },

  async 'a day from before there was a page that meets one begun here keeps its images'() {
    const email = newEmail();
    const a = await device();
    await signUp(a, email);
    const image = await a.evaluate(async () => {
      const day = await journals.create({ date: '2024-01-01', notes: 'old notes' });
      const { id } = await images.add({ journalId: day.id, kind: 'premarket', file: await picture('red') });
      await database.write(['transactions'], async (store) => {
        for (let i = 0; i < 210; i += 1) await database.ask(store('transactions').put({ id: `p${i}`, type: 'expense', amountCents: 1, date: '2024-01-01', category: 'Other', description: '', notes: '', createdAt: 1, updatedAt: 1 }));
      });
      return id;
    });
    await sync(a);
    const b = await device();
    await b.context().route('**/rest/v1/records*', (route) => route.abort());
    await signIn(b, email);
    await b.evaluate(async () => {
      await syncing.sync();
      const { id } = await journals.create({ date: '2024-01-01' });
      await journals.update(id, { page: [{ text: 'begun on B' }] });
    });
    await b.context().unroute('**/rest/v1/records*');
    await sync(b, a);
    await same(a, b);
    const { words } = await dayOf(a, '2024-01-01');
    for (const part of ['old notes', 'begun on B', `[${image}]`]) assert.ok(words.includes(part), words);
  },

  async 'a browser from before, and an account with nothing in it, are never taken for new ones'() {
    const { a } = await pair();
    const standing = () => a.evaluate(async () => (await import('/js/data/arrival.js')).arrival());
    assert.equal(await standing(), null); // empty, and known to be
    await makeDay(a, '2026-12-10', 'here');
    await sync(a);
    await a.evaluate(() => database.writeQuietly(['meta'], (store) => database.ask(store('meta').delete('cursor')))); // as an update of the site does
    assert.equal(await standing(), null);
    const fresh = await device();
    assert.equal(await fresh.evaluate(async () => (await import('/js/data/arrival.js')).arrival()), null); // a visitor
  },

  async 'an image put back while its deletion is under way keeps its file, or gets it again'() {
    const { a, b, email } = await pair();
    const day = await makeDay(a, '2026-12-10', 'chart');
    await sync(a, b);
    const file = async () => (await b.evaluate(async (id) => (await server.listImages()).has(id), day.image));
    const putBack = () => b.evaluate(async (d) => {
      const [image] = await images.list({ journalId: d.id });
      await images.keep(image);
    }, day);
    // Before the file is asked to go: it is looked at once more, and stays.
    const hold = async (pattern, method) => {
      let release;
      let reached;
      const there = new Promise((resolve, reject) => { reached = resolve; setTimeout(reject, 10000, new Error(`nothing asked for ${pattern}`)); });
      there.catch(() => {});
      const held = new Promise((resolve) => { release = resolve; });
      let isFirst = true;
      const wait = async (route) => {
        if (route.request().method() === method && isFirst) {
          isFirst = false;
          reached();
          await held;
        }
        return route.fallback();
      };
      await a.context().route(pattern, wait);
      return { there, release };
    };
    let held = await hold('**/rest/v1/records*store=eq.images*', 'GET');
    await a.evaluate((d) => images.remove(d.image), day);
    let sending = a.evaluate(() => syncing.sync());
    await held.there;
    await putBack();
    await sync(b);
    held.release();
    await sending;
    assert.equal(await file(), true, 'the file went');
    await sync(a, b);
    assert.equal((await same(a, b)).images.length, 1);

    // While it is on its way out: the one who still has it gives it back.
    held = await hold('**/storage/v1/object/images', 'DELETE');
    await a.evaluate((d) => images.remove(d.image), day);
    sending = a.evaluate(() => syncing.sync());
    await held.there;
    await putBack();
    await sync(b);
    const due = await b.evaluate(() => database.read(['meta'], async (store) => (await database.ask(store('meta').get('files'))).value - Date.now()));
    assert.ok(due > 0 && due <= 60000, `looked at again in ${due} ms`);
    held.release();
    await sending;
    assert.equal(await file(), false);
    await sync(a);
    const fresh = await device();
    await signIn(fresh, email);
    await sync(fresh); // without the image, and without trouble
    await b.evaluate(() => database.writeQuietly(['meta'], (store) => database.ask(store('meta').put({ key: 'files', value: 1 }))));
    await sync(b, a, fresh);
    assert.equal(await file(), true);
    assert.equal((await same(a, b, fresh)).images.length, 1);
  },

  async 'an image whose file is missing is no trouble, and is not asked for in every round'() {
    const { a, b } = await pair();
    await offline(b);
    const day = await makeDay(a, '2026-12-10', 'chart');
    await sync(a);
    await a.evaluate((id) => server.dropImage(id), day.image);
    await offline(b, false);
    let asked = 0;
    b.on('request', (request) => { if (/storage\/v1\/object\/authenticated/.test(request.url())) asked += 1; });
    await sync(b, b, b);
    assert.equal(asked, 1);
    await a.evaluate((id) => images.update(id, { caption: 'changed' }), day.image);
    await sync(a, b, b);
    assert.equal(asked, 2, 'not asked for again after a change');
    await b.evaluate((id) => database.writeQuietly(['waiting'], async (store) => database.ask(store('waiting').put({ ...await database.ask(store('waiting').get(id)), missing: Date.now() - 86400001 }))), day.image);
    await sync(b);
    assert.equal(asked, 3, 'not asked for again after a day');
  },

  async 'a session that only a slow clock takes for good is renewed, and one that is over is not'() {
    const { a, b, email } = await pair();
    const sign = (claims) => {
      const text = [{ alg: 'HS256', typ: 'JWT' }, claims].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
      return `${text}.${crypto.createHmac('sha256', 'super-secret-jwt-token-with-at-least-32-characters').update(text).digest('base64url')}`;
    };
    // Over for 200 s by the account's clock, and good for an hour by this one.
    const age = async (page) => {
      const now = Math.floor(Date.now() / 1000);
      const old = JSON.parse(await page.evaluate(() => localStorage['aevum-session']));
      const claims = JSON.parse(Buffer.from(old.access_token.split('.')[1], 'base64url'));
      await page.evaluate((value) => { localStorage['aevum-session'] = value; },
        JSON.stringify({ ...old, access_token: sign({ ...claims, iat: now - 3800, exp: now - 200 }), expires_at: now + 3600 }));
    };
    await age(a);
    const day = await makeDay(a, '2026-12-10', 'by a slow clock');
    await sync(a);
    await age(a);
    assert.ok(await a.evaluate(async (id) => (await server.fetchImage(id)).byteLength, day.image), 'images say it in another way');
    await age(a);
    await a.context().route('**/auth/v1/token*', (route) => route.abort());
    const state = (page) => page.evaluate(async () => { await syncing.sync(); return syncing.getStatus().state; });
    assert.equal(await state(a), 'offline');
    await age(b); // and now one that the account has ended
    const { said } = await direct('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password: PASSWORD } });
    await direct('/auth/v1/logout?scope=global', { method: 'POST', token: said.access_token });
    assert.equal(await state(b), 'signed-out');
  },

  async 'one image that cannot be sent or deleted holds up nothing else'() {
    const { a, b } = await pair();
    const first = await makeDay(a, '2026-12-09', 'to go', 'blue');
    await sync(a, b);
    const answer = (status) => (route) => (['POST', 'DELETE'].includes(route.request().method())
      ? route.fulfill({ status, contentType: 'application/json', body: '{"message":"no"}' }) : route.continue());
    const status = () => a.evaluate(async () => { await syncing.sync(); const { state, left } = syncing.getStatus(); return [state, left]; });
    const more = (n) => a.evaluate(async (i) => {
      await tags.add(`Tag ${i}`);
      await transactions.create({ type: 'expense', amountCents: i, date: '2026-12-10', category: 'Other' });
      await backtestBook.journals.create({});
      await settings.update({ startingBalanceCents: i });
    }, n);
    const second = await makeDay(a, '2026-12-10', 'chart');
    await more(1);
    await a.context().route(`**/storage/v1/object/images/**/${second.image}`, answer(503));
    assert.deepEqual(await status(), ['trouble', 1]);
    await a.evaluate((id) => images.remove(id), first.image);
    await more(2);
    const refuse = answer(400);
    await a.context().route('**/storage/v1/object/images', refuse);
    assert.deepEqual(await status(), ['trouble', 2]);
    await b.evaluate(() => syncing.sync());
    const there = await b.evaluate(() => everything());
    assert.deepEqual([there.transactions.length, there.backtests.length, there.settings[0].startingBalanceCents, there.tags.filter(({ name }) => /^Tag/.test(name)).length], [2, 2, 2, 2]);
    await a.context().unroute('**/storage/v1/object/images', refuse);
    await a.context().unroute(`**/storage/v1/object/images/**/${second.image}`);
    await sync(a, b);
    assert.equal((await same(a, b)).images.length, 1);
    assert.deepEqual(await a.evaluate(async () => [...await server.listImages()]), [second.image]);
  },

  async 'a line sent half typed, whose answer is lost, does not stay beside the whole one'() {
    for (const [isNew, isTaken] of [[false, true], [true, true], [false, false]]) {
      const { a, b } = await pair();
      const label = `${isNew ? 'new' : 'known'}, ${isTaken ? 'taken' : 'never there'}`;
      const ids = await a.evaluate(async () => {
        const day = await journals.create({ date: '2026-12-10' });
        await journals.update(day.id, { page: [{ text: 'open' }] });
        return { day: day.id, trade: (await trades.create(day.id, { notes: 'open' })).id };
      });
      if (!isNew) await sync(a, b);
      const type = (page, text) => page.evaluate(async ([d, words]) => {
        await journals.update(d.day, { page: [{ text: `open\n${words}` }] });
        await trades.update(d.trade, { notes: `open\n${words}` });
      }, [ids, text]);
      if (isTaken) await a.context().route('**/rpc/push_records', async (route) => { await route.fetch(); await route.abort(); });
      else await a.context().route('**/rpc/push_records', (route) => route.abort());
      await type(a, 'I bought at the');
      // Journals and trades go in pushes of their own, and each loses its answer.
      await a.evaluate(() => syncing.sync());
      if (isNew) await a.evaluate(() => syncing.sync());
      await offline(a);
      await a.context().unroute('**/rpc/push_records');
      await type(a, 'I bought at the low of the day');
      await sync(b);
      await b.evaluate(async (d) => {
        const { page: [{ text }] } = await journals.get(d.day);
        await journals.update(d.day, { page: [{ text: `${text}\nfrom B` }] });
      }, ids);
      await sync(b);
      await offline(a, false);
      await sync(a, b);
      await same(a, b);
      const { words } = await dayOf(b, '2026-12-10');
      assert.deepEqual(words.split('\n').sort(), ['from B', 'I bought at the low of the day', 'open'].sort(), label);
    }
  },

  async 'what cannot be read is left at the account, and everything after it comes in'() {
    const { a, b } = await pair();
    const day = await makeDay(a, '2026-12-01', 'a real day');
    await sync(a, b);
    const token = await a.evaluate(() => JSON.parse(localStorage['aevum-session']).access_token);
    const whole = { pnlCents: 100, page: [{ text: 'ok' }], sessions: [], instruments: [], notes: '', tags: [], premarket: {}, actual: {}, hypothetical: '', missed: '', violations: '', createdAt: 1, updatedAt: 1 };
    const bad = [
      ['journals', { ...whole, id: 'else', date: '2026-12-08' }], ['journals', 5], ['journals', 0], ['journals', ['x']], ['journals', { ...whole, date: null }], ['journals', { ...whole, date: '2026-13-45' }],
      ['journals', { ...whole, date: '2026-11-01', page: 'hello' }], ['journals', { ...whole, date: '2026-11-02', page: [null] }], ['journals', { ...whole, date: '2026-11-03', pnlCents: '12.5x' }],
      ['journals', { ...whole, date: '2026-11-04', tags: 'x' }], ['trades', { journalId: day.id, pnlCents: '5' }], ['trades', { order: 0 }], ['images', { kind: 'page' }],
      ['transactions', { type: 'zzz', amountCents: '7', date: null }], ['tags', { key: 'other' }], ['settings', { startingBalanceCents: 'abc' }], ['backtests', { ...whole, date: 'soon' }],
    ].map(([store, data], i) => ({ store, // z, so that no random id ever looks like one of these
      id: `zbad${i}`, base: null, data: data?.constructor === Object ? { id: `zbad${i}`, ...data } : data }));
    const good = [
      // As an older version might have left it, and as a newer one might: fields missing, unknown or longer than can be typed.
      { store: 'journals', id: 'bare', base: null, data: { id: 'bare', date: '2026-12-05' } },
      { store: 'journals', id: 'long', base: null, data: { ...whole, id: 'long', date: '2026-12-06', tags: null, missed: 'm'.repeat(30000), later: { x: 1 }, page: [{ text: 'p'.repeat(250000) }] } },
      { store: 'trades', id: 'few', base: null, data: { id: 'few', journalId: 'bare', pnlCents: 5 } },
    ];
    const { said, text } = await pushAs(token, [...bad, ...good]);
    assert.equal(said.length, bad.length + good.length, text);
    const warnings = [];
    b.on('console', (message) => { if (/cannot be read/.test(message.text())) warnings.push(message.text()); });
    await sync(b, b);
    assert.equal(warnings.length, 1);
    const all = await b.evaluate(() => everything());
    assert.deepEqual(all.journals.map(({ id }) => id).sort(), [day.id, 'bare', 'long'].sort());
    assert.deepEqual([all.trades.length, all.transactions.length, all.settings.length, all.backtests.length], [2, 0, 0, 0]);
    assert.equal(all.journals.find(({ id }) => id === 'long').later.x, 1);
    assert.equal((await b.evaluate(() => journals.list())).length, 3);
    await b.evaluate(() => transactions.create({ type: 'expense', amountCents: 700, date: '2026-12-02', category: 'Resets' }));
    await sync(b, a);
    await same(a, b);
    const { said: kept } = await direct('/rest/v1/records?select=id,data&id=like.zbad*', { token });
    assert.deepEqual(kept.map(({ id, data }) => JSON.stringify([id, data])).length, bad.length);
    for (const { id, data } of bad) assert.deepEqual(kept.find((row) => row.id === id).data, data);

    // Put right by whoever made it, it comes in with what belongs to it.
    const rev = said.find(({ id }) => id === 'zbad5').rev;
    await pushAs(token, [{ store: 'trades', id: 'child', base: null, data: { id: 'child', journalId: 'zbad5' } }]);
    await sync(a);
    await pushAs(token, [{ store: 'journals', id: 'zbad5', base: rev, data: { ...whole, id: 'zbad5', date: '2026-12-20' } }]);
    await sync(a, b);
    assert.ok((await same(a, b)).trades.some(({ id }) => id === 'child'));
  },

  // ---------- The site itself, as a visitor meets it ----------

  async 'or sign up leads through the animation to the four cards, and the visit goes on signed in'() {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const { page, errors } = await site({ width, height });
      const email = newEmail();
      await page.click('.signup');
      await page.waitForSelector('.account-dialog');
      await shot(page, `create-${width}`);
      await page.fill('input[type=email]', email);
      await page.fill('input[type=password]', 'short');
      await page.click('.account-form button[type=submit]');
      await page.getByText('Use at least 10 characters.').waitFor();
      await page.fill('input[type=password]', PASSWORD);
      await page.click('.account-form button[type=submit]');
      await page.waitForFunction(() => document.documentElement.dataset.screen === 'descending', null, { timeout: 8000 });
      await arrived(page);
      assert.equal(await page.locator('.card').count(), 4);
      assert.equal(await page.textContent('.dashboard-header .account-link'), 'Account');
      await shot(page, `dashboard-${width}`);
      await page.click('.dashboard-header .account-link');
      await page.getByText('Everything is saved to your account.').waitFor();
      await shot(page, `account-${width}`);
      await page.keyboard.press('Escape');
      await page.reload(); // still signed in, and not asked again
      await page.waitForSelector('.scene.is-painted');
      assert.equal(await page.locator('.signup').isVisible(), false);
      await page.goto(`${SITE}/index.html#journal`);
      await page.reload();
      await page.click('.journal-add');
      await page.locator('.journal-create button[type=submit]').click();
      await page.locator('.page-sheet[contenteditable=true]').click();
      await page.keyboard.type('Written signed in');
      // Asked again and again from here: waitForFunction takes a promise for a yes.
      const isSent = () => page.evaluate(async () => {
        const [{ countLeft }, { journals }] = await Promise.all([import('/js/account/sync.js'), import('/js/data/store.js')]);
        const [day] = await journals.list();
        return JSON.stringify(day?.page ?? '').includes('Written signed in') && await countLeft() === 0;
      });
      await becomes(isSent, true, 'what was written was not sent');
      // Another device: looks around, is asked, signs in where it stands, and sees it.
      const other = await site({ width, height }, '#journal');
      await other.page.waitForSelector('.journal-add');
      assert.equal(await other.page.textContent('.shell-header .account-link'), 'Sign in');
      await shot(other.page, `visitor-${width}`);
      await other.page.click('.journal-add');
      await other.page.getByText('Sign in to save your data').waitFor();
      await shot(other.page, `choose-${width}`);
      await other.page.getByRole('button', { name: 'Sign in with email' }).click();
      await other.page.fill('input[type=email]', email);
      await other.page.fill('input[type=password]', 'not the password');
      await other.page.keyboard.press('Enter');
      await other.page.getByText('do not match an account').waitFor();
      await shot(other.page, `signin-${width}`);
      await other.page.fill('input[type=password]', PASSWORD);
      await other.page.keyboard.press('Enter');
      await other.page.waitForSelector('.account-dialog', { state: 'detached' });
      await other.page.locator('.journal-create').waitFor(); // what was asked for goes on by itself
      await other.page.keyboard.press('Escape');
      await other.page.locator('.journal-card[data-id]').click();
      await other.page.getByText('Written signed in').waitFor();
      // And out again: nothing of theirs stays behind.
      await other.page.click('.shell-header .account-link');
      await other.page.getByRole('button', { name: 'Sign out' }).click();
      await other.page.waitForSelector('.signup', { timeout: 20000 });
      assert.equal(await other.page.evaluate(async () => (await indexedDB.databases()).filter(({ name }) => name !== 'aevum').length), 0);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth
        || document.querySelector('.shell-sheet').scrollWidth > document.querySelector('.shell-sheet').clientWidth + 1);
      assert.equal(wide, false, `too wide at ${width}`);
      assert.deepEqual([...errors, ...other.errors].filter((text) => !/status of 400/.test(text)), []);
    }
  },

  async 'the windows: a wrong password, what was asked for, somebody else, signing out offline, deleting'() {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const [first, second] = [newEmail(), newEmail()];
      const helper = await device();
      await signUp(helper, first);
      await (await device()).evaluate(([e, p]) => session.signUp(e, p), [second, PASSWORD]);
      const { page } = await site({ width, height }, '#expenses');
      const focused = () => page.evaluate(() => document.activeElement.name);
      await page.getByRole('button', { name: 'ADD EXPENSE' }).click();
      await page.getByRole('button', { name: 'Create an account' }).click();
      assert.equal(await page.getByRole('link', { name: 'What is kept, and where' }).getAttribute('href'), 'privacy.html');
      await page.getByRole('button', { name: 'Sign in', exact: true }).last().click();
      await page.fill('input[type=email]', first);
      await page.fill('input[type=password]', 'short'); // an older one may be
      await page.keyboard.press('Enter');
      await page.getByText('do not match an account').waitFor();
      assert.equal(await focused(), 'password');
      await page.keyboard.type(PASSWORD); // over the wrong one
      await page.keyboard.press('Enter');
      await page.getByRole('dialog', { name: 'Add expense' }).waitFor(); // what was asked for
      await page.keyboard.press('Escape');

      // The session dies, and somebody else signs in.
      await page.evaluate(() => localStorage.removeItem('aevum-session'));
      await page.reload();
      await page.locator('.shell-header .account-link', { hasText: 'Sign in again' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Sign in again' }).click();
      assert.deepEqual([await page.inputValue('input[type=email]'), await focused()], [first, 'password']);
      await page.fill('input[type=email]', second);
      await page.fill('input[type=password]', PASSWORD);
      await page.keyboard.press('Enter');
      await page.getByText(`This browser still holds the journal of ${first}`).waitFor();
      await shot(page, `other-${width}`);
      await page.getByRole('button', { name: 'Leave it here and go on' }).click();
      await page.locator('.shell-header .account-link', { hasText: /^Account$/ }).click();
      await page.getByText('Everything is saved').waitFor();
      await page.getByText(`journal of ${first}`).waitFor();
      await shot(page, `account-left-${width}`);
      await page.getByRole('button', { name: 'Remove it' }).click();
      await page.getByRole('button', { name: 'Remove', exact: true }).click();
      await page.getByText(`journal of ${first}`).waitFor({ state: 'hidden' });

      // A wire that answers nothing, as on a bad network: out at once all the same.
      const begun = Date.now();
      await page.context().route('**/auth/v1/**', () => {});
      await page.getByRole('button', { name: 'Sign out' }).click();
      await page.waitForSelector('.signup:not([hidden])');
      assert.ok(Date.now() - begun < 6000, 'signing out took too long');
      await page.context().unroute('**/auth/v1/**');

      await page.click('.signup');
      await page.getByRole('button', { name: 'Sign in', exact: true }).last().click();
      await page.fill('input[type=email]', second);
      await page.fill('input[type=password]', PASSWORD);
      await page.keyboard.press('Enter');
      await arrived(page);
      await page.click('.dashboard-header .account-link');
      await page.getByText('Everything is saved').waitFor();
      await shot(page, `account-plain-${width}`);
      await page.getByRole('button', { name: 'Delete my account' }).click();
      const sheet = page.getByRole('dialog', { name: 'Delete your account?' });
      await shot(page, `delete-${width}`);
      await sheet.getByLabel('Type your email address').fill('no@example.com');
      await sheet.getByRole('button', { name: 'Delete my account' }).click();
      await sheet.getByText(`Type ${second} to confirm.`).waitFor();
      await sheet.getByLabel('Type your email address').fill(` ${second.toUpperCase()} `);
      await page.context().route('**/rpc/delete_account', (route) => route.abort());
      await sheet.getByRole('button', { name: 'Delete my account' }).click();
      await sheet.getByText('The connection broke').waitFor();
      await sheet.getByRole('button', { name: 'Cancel' }).click();
      await page.getByText('Deleting your account was not finished').waitFor();
      await shot(page, `unfinished-${width}`);
      await page.context().unroute('**/rpc/delete_account');
      await page.getByRole('button', { name: 'Finish deleting' }).click();
      await sheet.getByLabel('Type your email address').fill(second);
      await sheet.getByRole('button', { name: 'Delete my account' }).click();
      await page.getByText('Your records, your images and your sign-in are gone').waitFor();
      await shot(page, `deleted-${width}`);
      await page.getByRole('button', { name: 'Close' }).last().click();
      await page.waitForSelector('.signup:not([hidden])');
      assert.deepEqual((await databases(page)).filter((name) => name !== 'aevum'), []);
      assert.equal(sql(`select count(*) from auth.users where email = '${second}'`), '0');
      assert.equal(sql(`select count(*) from auth.users where email = '${first}'`), '1');
    }
  },

  async 'images on the way are no changes to the window, and a copy waits for them or is made without them'() {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const email = newEmail();
      const a = await device();
      await signUp(a, email);
      for (let i = 1; i <= 5; i += 1) await makeDay(a, `2026-12-0${i}`, `day ${i}`);
      await sync(a);
      const { page } = await site({ width, height }, '#journal');
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      await page.context().route('**/storage/v1/object/authenticated/**', async (route) => {
        await held;
        await route.continue().catch(() => {});
      });
      await page.locator('.shell-header .account-link').click();
      await page.getByRole('button', { name: 'Sign in with email' }).click();
      await page.fill('input[type=email]', email);
      await page.fill('input[type=password]', PASSWORD);
      await page.keyboard.press('Enter');
      await page.locator('.journal-card').nth(4).waitFor();
      await page.locator('.shell-header .account-link').click();
      await page.getByText('Everything is saved to your account. 5 images still on the way to this device.').waitFor();
      await page.getByRole('button', { name: 'Save a copy' }).click();
      await page.getByText('The copy is made once they are here.').waitFor();
      await shot(page, `images-coming-${width}`);
      const save = async (press) => (await Promise.all([page.waitForEvent('download'), press()]))[0];
      await save(() => page.getByRole('button', { name: 'Save without them' }).click());
      await page.getByText('5 images had not reached this device yet').waitFor();
      await page.getByRole('button', { name: 'Save a copy' }).click();
      await page.getByText('The copy is made once they are here.').waitFor();
      await save(async () => release());
      await page.getByText('5 trades, 5 images and').waitFor();
      assert.equal(await page.getByText('had not reached this device').count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Save without them' }).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(page.errors, []);
      await page.context().close();
    }
  },

  async 'another device of a deleted account says so in the headers and in its window'() {
    const { page } = await site({ width: 390, height: 844 }, '#expenses');
    const email = newEmail();
    await page.click('.shell-header .account-link');
    await page.getByRole('button', { name: 'Create an account' }).click();
    await page.fill('input[type=email]', email);
    await page.fill('input[type=password]', PASSWORD);
    await page.keyboard.press('Enter');
    await page.locator('.shell-header .account-link', { hasText: /^Account$/ }).waitFor();
    sql(`delete from auth.users where email = '${email}'`);
    await page.reload();
    await page.locator('.shell-header .account-link', { hasText: 'Account deleted' }).click();
    await page.getByRole('dialog').getByText('This account no longer exists.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Delete my account' }).isVisible(), false);
    await shot(page, 'gone-390');
    await page.getByRole('button', { name: 'Remove from this browser' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.waitForSelector('.signup:not([hidden])');
  },

  async 'with a mail to confirm first, its link goes in the same way'() {
    const { page } = await site({ width: 1280, height: 800, ...BY_MAIL });
    const email = newEmail();
    await page.click('.signup');
    await page.fill('input[type=email]', email);
    await page.fill('input[type=password]', PASSWORD);
    await page.keyboard.press('Enter');
    await page.getByText('Check your email').waitFor();
    await page.goto(await letterTo(email));
    await arrived(page);
    assert.equal(await page.textContent('.dashboard-header .account-link'), 'Account');
    assert.equal(new URL(page.url()).search, '');
  },

};

async function isUp() {
  const answers = await Promise.all([[ports.atOnce, '/settings'], [ports.byMail, '/settings'], [ports.rest, '/'], [ports.storage, '/status']]
    .map(([port, url]) => fetch(`http://127.0.0.1:${port}${url}`).then(async (response) => response.ok && [port, await response.text()], () => null)));
  if (!answers.every(Boolean)) return false;
  // Which of the two sign-ins asks for a mail depends on how the stack was started.
  for (const [port, text] of answers.slice(0, 2)) ports[JSON.parse(text).mailer_autoconfirm ? 'atOnce' : 'byMail'] = port;
  return ports.atOnce !== ports.byMail;
}

(async () => {
  if (!(await isUp())) {
    console.log('skipped: no Supabase is running here. Start one with tests/supabase.sh');
    if (process.env.CI) process.exitCode = 1; // there, nothing may be left out without a word
    return;
  }
  await run(tests, {
    before: () => new Promise((resolve, reject) => { post.once('error', reject); post.listen(2525, '127.0.0.1', resolve); }),
    after: () => post.close(),
  });
})();
