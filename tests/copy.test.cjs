// A copy of everything and the way back, in a real browser: node tests/copy.test.cjs [words of a name]
// Needs python3 too, which opens the zip as anyone else would.

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { NOWHERE, serve, at, newContext, script, shot, run } = require('./helpers/web.cjs');

// The account's side, as supabase/schema.sql has it, for the one test that needs it.
const ACCOUNT = `
  export class ServerError extends Error { constructor(code, message) { super(message); this.code = code; } }
  const rows = new Map(); const files = new Map(); let last = 0;
  window.there = { rows, files };
  const all = (after = 0) => [...rows.values()].filter((row) => row.rev > after).sort((a, b) => a.rev - b.rev).map((row) => structuredClone(row));
  export const lastRev = async () => last;
  export const pull = async (rev) => all(rev);
  export const pullSome = async (rev) => ({ rows: all(rev), isAll: true });
  export const pullWhole = async (store, id) => all().filter((row) => row.id === id || row.data?.journalId === id || row.data?.tradeId === id);
  export const isKept = async (store, id) => Boolean(rows.get(store + ' ' + id)?.data);
  export async function push(device, changes) {
    const done = [];
    for (const { store, id, base, data } of structuredClone(changes)) {
      if ((rows.get(store + ' ' + id)?.rev ?? null) !== base) continue;
      rows.set(store + ' ' + id, { store, id, data, device, rev: last += 1 });
      done.push({ store, id, rev: last });
    }
    return done;
  }
  export async function sendImage(id, bytes) { const isNew = !files.has(id); if (isNew) files.set(id, bytes.slice(0)); return isNew; }
  export async function fetchImage(id) { if (!files.has(id)) throw new ServerError('gone', ''); return files.get(id).slice(0); }
  export async function dropImage(id) { files.delete(id); }
  export const listImages = async () => new Set(files.keys());
  export const lookForAccount = async () => 'there';
`;

serve({ pages: {
  '/blank': '<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/styles.css"><body>',
} });
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'aevum-copy-'));

/** account: the id of someone signed in, whose records have all arrived; 'visitor' for nobody; or none at all. */
async function open({ account, size } = {}) {
  const context = await newContext({ size, acceptDownloads: true });
  await context.route('**/js/config.js', script(`export const SUPABASE = { url: '${account ? NOWHERE : ''}', key: 'x' };`));
  await context.route('**/js/account/server.js', script(ACCOUNT));
  const page = await context.newPage();
  await page.goto(at('blank'));
  if (account && account !== 'visitor') {
    await page.evaluate((id) => localStorage.setItem('aevum-account', JSON.stringify({ id, email: 'me@example.com' })), account);
  }
  await page.evaluate(async () => {
    const [store, copy, database, zip, schema, { arrival }] = await Promise.all(
      ['data/store', 'data/copy', 'data/database', 'files/zip', 'data/schema', 'data/arrival'].map((name) => import(`/js/${name}.js`)));
    Object.assign(window, store, copy, database, zip, schema, { arrival });
    window.arrived = () => writeQuietly(['meta'], (stores) => ask(stores('meta').put({ key: 'cursor', value: 0 })));
    // A picture that is different each time.
    window.picture = (n, type = 'image/png') => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 40 + n, height: 30 });
      canvas.getContext('2d').fillRect(n, 0, 9, 9 + n);
      return new Promise((resolve) => { canvas.toBlob(resolve, type); });
    };
    /** Every record with the bytes of its image as text, sorted, so that two browsers can be compared. */
    window.contents = () => read(EVERYTHING, async (stores) => {
      const all = {};
      for (const name of EVERYTHING) {
        all[name] = (await ask(stores(name).getAll())).map(({ bytes, ...record }) => (
          { ...record, ...(bytes && { bytes: [...new Uint8Array(bytes)].join() }) }));
      }
      return all;
    });
    window.refusal = async (call) => { try { await call(); return null; } catch (error) { return `${error.name}: ${error.message}`; } };
    window.seed = async () => {
      const day = await journals.create({ date: '2026-12-10', tags: ['FVG', 'Größe'], missed: 'The second entry' });
      const trade = await trades.create(day.id, { instrument: 'NQ', direction: 'long', entry: '21500.25', pnlCents: 12500, notes: 'Held “it”\n日本 🌊' });
      await trades.create(day.id, { instrument: 'ES' });
      const shot = await images.add({ journalId: day.id, kind: 'page', caption: 'a/b: "c" ñ', file: await picture(1) });
      await images.add({ journalId: day.id, tradeId: trade.id, kind: 'entry', file: await picture(2, 'image/jpeg') });
      await images.add({ id: '../odd/ß\u2028 id', journalId: day.id, kind: 'page', file: await picture(3, 'image/webp') });
      await journals.update(day.id, { page: [{ text: 'Waited for London\nThen' }, { image: shot.id }] });
      const second = await journals.create({ date: '2026-12-11', pnlCents: -4000, notes: 'From before there was a page' });
      const test = await backtestBook.journals.create({ page: [{ text: 'Tested this' }] });
      const deal = await backtestBook.trades.create(test.id, { pnlCents: 777 });
      await backtestBook.images.add({ journalId: test.id, tradeId: deal.id, kind: 'exit', file: await picture(4) });
      await tags.add('Patience');
      await transactions.create({ type: 'expense', description: 'Data feed', amountCents: 4500, date: '2026-12-01', category: 'Other' });
      await settings.update({ startingBalanceCents: 5000000 });
      return { day: day.id, second: second.id, trade: trade.id, shot: shot.id };
    };
  });
  if (account && account !== 'visitor') await page.evaluate(() => arrived());
  return page;
}

/** Saves a copy in the page and gives it as a Buffer. */
const copyOf = async (page) => Buffer.from(await page.evaluate(async () => {
  const { blob } = await makeCopy();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 30000) text += String.fromCharCode(...bytes.subarray(i, i + 30000));
  return btoa(text);
}), 'base64');

/** Puts the copy back in the page: { would, done }, or the sentence it was refused with. */
const putBack = (page, file) => page.evaluate(async (text) => {
  const bytes = Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  const given = new File([bytes], 'ä copy (1) 日本.zip');
  try {
    const copy = await openCopy(given);
    const would = await lookOver(copy);
    return { would, done: await restore(copy), unreadable: copy.unreadable };
  } catch (error) {
    if (error.name !== 'DataError') throw error;
    return error.message;
  }
}, file.toString('base64'));
const contents = (page) => page.evaluate(() => contents());

const PACK = `
import sys, zipfile
kind, source, target = sys.argv[1:4]
old = zipfile.ZipFile(source)
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED if kind == 'folder' else zipfile.ZIP_STORED) as new:
    for name in old.namelist():
        data = old.read(name)
        if kind == 'folder':
            new.writestr('__MACOSX/My copy/._' + name.split('/')[-1], b'x')
            name = 'My copy/' + name
        elif name == 'aevum.json':
            data = open(sys.argv[4], 'rb').read()
        elif kind == 'lost' and name.startswith('images/'):
            continue
        new.writestr(name, data)
`;
let packed = 0;
/** The copy packed anew by another program. change(about): what to make of aevum.json. */
function repack(copy, kind, change) {
  const [source, target, about] = ['source', 'target', 'about'].map((name) => path.join(folder, `${name}-${packed += 1}`));
  fs.writeFileSync(source, copy);
  if (kind !== 'folder') {
    const text = execFileSync('python3', ['-I', '-c', "import sys, zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read('aevum.json'))", source]);
    const parsed = JSON.parse(text);
    change?.(parsed);
    fs.writeFileSync(about, JSON.stringify(parsed));
  }
  execFileSync('python3', ['-I', '-c', PACK, kind, source, target, about]);
  return fs.readFileSync(target);
}

const tests = {
  async 'a copy put back into an empty browser is the same, to the last byte'() {
    const [from, to] = [await open(), await open()];
    await from.evaluate(() => seed());
    const before = await contents(from);
    assert.equal(before.images.length, 3);
    const { done, would } = await putBack(to, await copyOf(from));
    assert.deepEqual(await contents(to), before);
    assert.deepEqual(done, would);
    assert.deepEqual([done.back.journals, done.back.trades, done.back.images, done.back.backtestImages, done.back.settings], [2, 2, 3, 1, 1]);
    assert.deepEqual(await contents(from), before, 'saving changes nothing');
    // And for someone with an account of their own, everything is noted to be sent.
    const other = await open({ account: 'somebody' });
    await putBack(other, await copyOf(from));
    assert.deepEqual(await contents(other), before);
    const noted = await other.evaluate(() => read(['outbox'], (store) => ask(store('outbox').getAllKeys())));
    assert.equal(noted.filter(([store]) => store !== 'tags').length, 2 + 2 + 3 + 1 + 1 + 1 + 1 + 1);
  },

  async 'anyone can open the file'() {
    const page = await open();
    const { shot } = await page.evaluate(() => seed());
    const file = path.join(folder, 'opened.zip');
    fs.writeFileSync(file, await copyOf(page));
    execFileSync('python3', ['-I', '-m', 'zipfile', '-t', file]);
    const into = path.join(folder, 'opened');
    execFileSync('python3', ['-I', '-m', 'zipfile', '-e', file, into]);
    assert.deepEqual(fs.readdirSync(path.join(into, 'images')).sort(),
      ['2026-12-10-1.png', '2026-12-10-2.jpg', '2026-12-10-3.webp', 'backtest-1-1.png']);
    const about = JSON.parse(fs.readFileSync(path.join(into, 'aevum.json')));
    assert.deepEqual([about.format, about.version, about.counts.trades, about.missingImages], ['aevum-copy', 1, 2, 0]);
    const held = (await contents(page)).images.find(({ id }) => id === shot).bytes;
    assert.equal([...fs.readFileSync(path.join(into, about.files[`images ${shot}`]))].join(), held);
    const text = fs.readFileSync(path.join(into, 'journal.txt'), 'utf8');
    for (const said of ['Thursday, December 10, 2026', 'Waited for London\nThen\n[Image: images/2026-12-10-1.png, a/b: "c" ñ]', 'Held “it”\n日本 🌊',
      'P&L: not recorded', 'From before there was a page', 'Backtest 1', 'Data feed']) assert.ok(text.includes(said), said);
  },

  async 'a zip keeps names with odd characters'() {
    const page = await open();
    const names = ['Größe & 日本 🌊.txt', "it's (1)\\%.txt", 'plain.txt', 'empty.txt'];
    const got = await page.evaluate(async (given) => {
      const zip = await createZip(given.map((name) => ({ name, blob: new Blob([name === 'empty.txt' ? '' : name]) })));
      const files = await openZip(zip);
      const read = [];
      for (const [name, file] of files) read.push([name, new TextDecoder().decode(await file.read())]);
      return { read, bytes: [...new Uint8Array(await zip.arrayBuffer())] };
    }, names);
    assert.deepEqual(got.read, names.map((name) => [name, name === 'empty.txt' ? '' : name]));
    const file = path.join(folder, 'odd.zip');
    fs.writeFileSync(file, Buffer.from(got.bytes));
    const listed = execFileSync('python3', ['-I', '-c', 'import json, sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); print(json.dumps([z.testzip(), z.namelist()]))', file]);
    assert.deepEqual(JSON.parse(listed), [null, names]);
  },

  async 'putting back twice changes nothing'() {
    const page = await open({ account: 'me' });
    await page.evaluate(() => seed());
    const copy = await copyOf(page);
    const before = await contents(page);
    await page.evaluate(() => writeQuietly(['outbox'], (store) => ask(store('outbox').clear())));
    for (let i = 0; i < 2; i += 1) {
      const { would, done } = await putBack(page, copy);
      assert.deepEqual([would.isAnything, done.isAnything, done.differing], [false, false, 0]);
    }
    assert.deepEqual(await contents(page), before);
    assert.equal(await page.evaluate(() => read(['outbox'], (store) => ask(store('outbox').count()))), 0, 'nothing is sent again');
  },

  async 'what has been changed since is left as it is'() {
    const page = await open();
    const { day, trade } = await page.evaluate(() => seed());
    const copy = await copyOf(page);
    await page.evaluate(async ([id, deal]) => {
      await journals.update(id, { page: [{ text: 'Written anew' }] });
      await trades.update(deal, { pnlCents: 1 });
      await settings.update({ startingBalanceCents: 100 });
      await transactions.create({ type: 'income', amountCents: 5, date: '2026-12-02', category: 'Other' });
    }, [day, trade]);
    const before = await contents(page);
    const { done } = await putBack(page, copy);
    assert.deepEqual([done.isAnything, done.differing], [false, 3]);
    assert.deepEqual(await contents(page), before);
  },

  async 'what was deleted comes back whole, and the rest is not touched'() {
    const page = await open();
    const { day, second } = await page.evaluate(() => seed());
    const before = await contents(page);
    const copy = await copyOf(page);
    await page.evaluate((id) => journals.remove(id), day);
    await page.evaluate((id) => journals.update(id, { missed: 'x' }), second);
    const { done } = await putBack(page, copy);
    assert.deepEqual([done.back.journals, done.back.trades, done.back.images, done.differing], [1, 2, 3, 1]);
    const after = await contents(page);
    for (const name of ['trades', 'images', 'backtests']) assert.deepEqual(after[name], before[name], name);
    assert.deepEqual(after.journals.find(({ id }) => id === day), before.journals.find(({ id }) => id === day));
    assert.equal(after.journals.find(({ id }) => id === second).missed, 'x');
  },

  async 'broken off halfway, whole days are there, and the next time does the rest'() {
    const [from, to] = [await open(), await open()];
    await from.evaluate(() => seed());
    const file = await copyOf(from);
    const half = await to.evaluate(async (text) => {
      const copy = await openCopy(new Blob([Uint8Array.from(atob(text), (char) => char.charCodeAt(0))]));
      const said = await refusal(() => restore(copy, { onstep: (n) => { if (n === 2) throw new Error('away'); } }));
      const { journals: days, trades: deals, images: pictures } = await contents();
      return { said, held: [days.length, deals.length, pictures.length] };
    }, file.toString('base64'));
    assert.equal(half.said, 'Error: away');
    assert.ok([[1, 2, 3], [1, 0, 0]].some((held) => held.join() === half.held.join()), half.held.join());
    await putBack(to, file);
    assert.deepEqual(await contents(to), await contents(from));
  },

  async 'what the account remembers as deleted is put back there too'() {
    const page = await open({ account: 'me' });
    const { day, shot } = await page.evaluate(() => seed());
    const copy = await copyOf(page);
    const before = await contents(page);
    const settle = () => page.evaluate(async () => {
      const { getStatus, sync } = await import('/js/account/sync.js');
      await sync();
      return [getStatus().state, getStatus().left];
    });
    const atAccount = (store, id) => page.evaluate(([name, key]) => ({
      data: there.rows.get(`${name} ${key}`)?.data ?? null, isFile: there.files.has(key) }), [store, id]);
    assert.deepEqual(await settle(), ['saved', 0]);
    await page.evaluate((id) => journals.remove(id), day);
    assert.deepEqual(await settle(), ['saved', 0]);
    assert.deepEqual(await atAccount('images', shot), { data: null, isFile: false });
    await putBack(page, copy);
    assert.deepEqual(await settle(), ['saved', 0]);
    assert.deepEqual((await atAccount('journals', day)).data, before.journals.find(({ id }) => id === day));
    assert.equal((await atAccount('images', shot)).isFile, true);
    assert.deepEqual(await contents(page), before, 'and nothing takes it away here again');
    // Deleted and put back before the account heard of either.
    await page.evaluate((id) => journals.remove(id), day);
    await putBack(page, copy);
    assert.deepEqual(await settle(), ['saved', 0]);
    assert.equal((await atAccount('images', shot)).isFile, true);
    assert.deepEqual(await contents(page), before);
  },

  async 'a day written anew is given what only the copy says'() {
    const page = await open();
    const { day } = await page.evaluate(() => seed());
    const copy = await copyOf(page);
    const anew = await page.evaluate(async (id) => {
      await journals.remove(id);
      const { id: next } = await journals.create({ date: '2026-12-10', pnlCents: 300, page: [{ text: 'Waited for London\nMine' }] });
      return next;
    }, day);
    const { would, done } = await putBack(page, copy);
    assert.deepEqual([would.joined, done.joined, done.back.journals, done.back.trades, done.back.images], [1, 1, 0, 2, 3]);
    const after = await contents(page);
    const journal = after.journals.find(({ date }) => date === '2026-12-10');
    assert.deepEqual([journal.id, journal.pnlCents, journal.missed], [anew, 300, 'The second entry']);
    assert.deepEqual(journal.page.map(({ text }) => text), ['Waited for London\nMine', 'Then', undefined]);
    assert.ok([...after.trades, ...after.images].every(({ journalId }) => journalId === anew));
    const again = await putBack(page, copy);
    assert.deepEqual([again.done.isAnything, again.done.differing], [false, 0]);
    assert.deepEqual(await contents(page), after);
  },

  async 'a file that cannot be trusted writes nothing'() {
    const from = await open();
    await from.evaluate(() => seed());
    const copy = await copyOf(from);
    const page = await open();
    const before = await contents(page);
    const at = (text, after = 0) => copy.indexOf(text, after);
    const flipped = (place) => { const bad = Buffer.from(copy); bad[place] ^= 1; return bad; };
    const cases = [
      [Buffer.from(''), /not a copy/], [Buffer.from('hello there, this is no zip at all'), /not a copy/],
      [repack(copy, 'about', (about) => { about.format = 'other'; }), /not a copy/],
      [copy.subarray(0, copy.length - 100), /damaged/], [copy.subarray(0, 5000), /damaged/], [copy.subarray(300), /damaged/],
      [flipped(at('Waited for London', at('"records"'))), /damaged/],
      [flipped(at('images/2026-12-10-1.png', at('"records"')) + 40), /damaged/],
      [flipped(copy.lastIndexOf('images/2026-12-10-2.jpg') + 9), /damaged/],
      [repack(copy, 'lost'), /damaged/],
      [repack(copy, 'about', (about) => { about.records.trades.pop(); }), /damaged/],
      [repack(copy, 'about', (about) => { about.records.trades = 'x'; }), /damaged/],
      [repack(copy, 'about', (about) => { about.version = 2; }), /newer/],
      [repack(copy, 'about', (about) => { about.schema += 1; }), /newer/],
    ];
    for (const [i, [file, words]] of cases.entries()) {
      const said = await putBack(page, file);
      assert.match(String(said), words, `case ${i}`);
      assert.match(said, /Nothing was changed\.$/);
      assert.deepEqual(await contents(page), before, `case ${i}`);
    }
  },

  async 'one record that cannot be read does not hold up the others'() {
    const from = await open();
    const { day, second } = await from.evaluate(() => seed());
    const copy = repack(await copyOf(from), 'about', ({ records }) => {
      records.journals.find(({ id }) => id === day).date = '2026-02-31'; // and its 2 trades and 3 images have no day then
      records.transactions[0].amountCents = 'x';
    });
    const page = await open();
    const { unreadable, done } = await putBack(page, copy);
    assert.deepEqual([unreadable, done.back.journals, done.back.trades, done.back.images, done.back.transactions], [7, 1, 0, 0, 0]);
    assert.deepEqual((await contents(page)).journals.map(({ id }) => id), [second]);
  },

  async 'unpacked and packed again, it can still be used'() {
    const [from, to] = [await open(), await open()];
    await from.evaluate(() => seed());
    await putBack(to, repack(await copyOf(from), 'folder'));
    assert.deepEqual(await contents(to), await contents(from));
  },

  async 'images that have not arrived are counted, and get their file from a copy'() {
    const page = await open({ account: 'me' });
    const { shot } = await page.evaluate(() => seed());
    const whole = await copyOf(page);
    const before = await contents(page);
    await page.evaluate((id) => writeQuietly(['images', 'waiting'], async (store) => {
      const { bytes, ...image } = await ask(store('images').get(id));
      await ask(store('images').put(image));
      await ask(store('waiting').put({ id, store: 'images' }));
    }), shot);
    assert.equal(await page.evaluate(async () => (await makeCopy()).missing), 1);
    const other = await open();
    const { done } = await putBack(other, await copyOf(page));
    assert.deepEqual([done.without, done.back.images], [1, 2]);
    assert.equal((await contents(other)).images.some(({ id }) => id === shot), false);
    assert.equal((await putBack(page, whole)).done.filled, 1);
    assert.deepEqual(await contents(page), before);
    assert.equal(await page.evaluate(() => read(['waiting'], (store) => ask(store('waiting').count()))), 0);
  },

  async 'while an account is still arriving no copy is called complete, and none is put back'() {
    const page = await open({ account: 'me' });
    await page.evaluate(() => seed());
    const copy = await copyOf(page);
    const got = await page.evaluate(async () => {
      await writeQuietly(['meta'], (store) => ask(store('meta').put({ key: 'bringing' })));
      const { isWhole, name } = await makeCopy();
      return { isWhole, name };
    });
    assert.equal(got.isWhole, false);
    assert.match(got.name, /unfinished/);
    assert.match(await putBack(page, copy), /still being brought in/);
  },

  async 'a visitor is offered nothing'() {
    const page = await open({ account: 'visitor' });
    assert.equal(await page.evaluate(async () => (await import('/js/account/copy.js')).createCopyPanel()), null);
  },

  async 'the panel saves a copy and asks before it puts one back'() {
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      const page = await open({ size: [width, height] });
      const { day } = await page.evaluate(() => seed());
      await page.evaluate(async () => {
        const { openDialog, useStyles } = await import('/js/app/ui.js');
        const { createCopyPanel } = await import('/js/account/copy.js');
        await useStyles('account');
        const { dialog, body } = openDialog({ title: 'Your account' });
        dialog.classList.add('account-dialog');
        body.append(createCopyPanel());
      });
      const look = (name) => shot(page, `copy-${width}-${name}`);
      await look('1-closed');
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save a copy' }).click()]);
      assert.match(download.suggestedFilename(), /^aevum-copy-\d{4}-\d\d-\d\d\.zip$/);
      const file = path.join(folder, `panel-${width}.zip`);
      await download.saveAs(file);
      const state = page.locator('.copy-state');
      await state.getByText('Saved aevum-copy').waitFor();
      await look('2-saved');
      const before = await contents(page);
      await page.evaluate(async (id) => {
        await journals.remove(id);
        await journals.create({ date: '2026-12-10' });
        await settings.update({ startingBalanceCents: 1 });
      }, day);
      const less = await contents(page);
      const choose = page.locator('.copy input[type=file]');
      await choose.setInputFiles(file);
      await page.getByRole('button', { name: 'Put it back' }).waitFor();
      await look('3-asks');
      assert.match(await state.innerText(), /holds 2 days, 1 backtest, 3 trades, 4 images, 1 payment/);
      assert.match(await state.innerText(), /1 day has another journal here/);
      assert.match(await state.innerText(), /1 record differs from what is here and stays as it is here/);
      assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Put it back');
      assert.ok(await page.evaluate(() => document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth));
      await page.getByRole('button', { name: 'Cancel' }).click();
      assert.deepEqual(await contents(page), less, 'nothing without a yes');
      await choose.setInputFiles(file);
      await page.getByRole('button', { name: 'Put it back' }).click();
      await state.getByText('Put back: 2 trades and 3 images.').waitFor();
      await look('4-done');
      assert.deepEqual((await contents(page)).images.map(({ id, bytes }) => [id, bytes]), before.images.map(({ id, bytes }) => [id, bytes]));
      await choose.setInputFiles(file);
      await state.getByText('There is nothing in it to put back.').waitFor();
      await choose.setInputFiles({ name: 'notes.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
      await state.getByText('This is not a copy saved by AEVUM. Nothing was changed.').waitFor();
      await look('5-refused');
    }
  },

  async 'hundreds of images'() {
    const page = await open();
    const got = await page.evaluate(async () => {
      const { id } = await journals.create({ date: '2026-01-01' });
      const first = await images.add({ journalId: id, kind: 'page', file: await picture(1) });
      const image = await read(['images'], (store) => ask(store('images').get(first.id)));
      const day = await journals.get(id);
      for (let i = 1; i <= 300; i += 1) { // two a day, half a megabyte each
        const date = new Date(Date.UTC(2026, 0, 2 + (i >> 1))).toISOString().slice(0, 10);
        await write(['journals', 'images'], async (store) => {
          await ask(store('journals').put({ ...day, id: date, date }));
          await ask(store('images').put({ ...image, id: `i${i}`, journalId: date, bytes: new Uint8Array(500000).fill(i).buffer }));
        });
      }
      const from = performance.now();
      const { blob, counts } = await makeCopy();
      const saved = performance.now();
      const copy = await openCopy(blob);
      const { isAnything } = await lookOver(copy);
      return { counts: counts.images, size: blob.size, isAnything, save: saved - from, look: performance.now() - saved };
    });
    assert.deepEqual([got.counts, got.isAnything, got.size > 150e6], [301, false, true]);
    return `${Math.round(got.size / 1e6)} MB: ${Math.round(got.save)} ms to save, ${Math.round(got.look)} ms to look through`;
  },
};

run(tests, { after: () => fs.rmSync(folder, { recursive: true, force: true }) });
