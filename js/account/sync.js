// Keeps this browser and the account the same. The browser's own database stays what the pages read
// and write; this sends what has changed there and brings in what other devices have sent. Without a
// connection everything still works, and goes out later.
//
// A round: bring in, send, fetch images. The account refuses whatever this browser has not seen the
// latest of, so the next round brings that in, puts the two together, and sends the result.
// What the account last had of a record is kept beside it from its first change here until that change
// is accepted (BASES), and shows which of the two sides changed what.

import { BASES, OUTBOX, ask, bare, read, subscribe, writeQuietly as quietly } from '../data/database.js';
import { BOOKS, EVERYTHING, bookOf, roleOf } from '../data/schema.js';
import { account } from '../data/whose.js';
import { absorb } from './absorb.js';
import { mergeChanges, mergeJournals, mergeTrades, ownImages } from './merge.js';
import * as server from './server.js';

const PAUSE = 1200; // ms after a change
const EVERY = 45000; // ms between looks at what other devices have done, while the page is in view
const ROUNDS = 5;
const SETTLE = 1500; // ms for a deletion to arrive with all that goes with it
const MOST_ROWS = 100; // in one push
const MOST_TEXT = 1500000;
const ALL = [...EVERYTHING, OUTBOX, BASES, 'synced', 'waiting', 'meta'];

// A round belongs to whoever was signed in when it began. If that changes in the middle, nothing of
// theirs may go into another account or another database.
let whose = null;
const ours = (work) => async (...given) => {
  if (!whose || account?.id !== whose) throw new server.ServerError('signed-out', 'Sign in again to carry on saving to your account.');
  return work(...given);
};
const writeQuietly = ours(quietly);
const [pull, pullWhole, push, sendImage, fetchImage, dropImage] = ['pull', 'pullWhole', 'push', 'sendImage', 'fetchImage', 'dropImage']
  .map((name) => ours(server[name]));

const random = () => crypto.getRandomValues(new Uint32Array(2)).join();

// ---------- How it stands ----------

/** state: 'idle' | 'working' | 'saved' | 'offline' | 'trouble' | 'signed-out'; left: still to send or fetch. */
let status = { state: 'idle', left: 0, message: '' };
const watchers = new Set();

export const getStatus = () => status;
export function watchStatus(watcher) {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
}
function tell(next) {
  status = { ...status, message: '', ...next };
  for (const watcher of [...watchers]) watcher(status);
}

export const countLeft = () => read([OUTBOX, 'waiting'], async (store) => (
  await ask(store(OUTBOX).count()) + await ask(store('waiting').count())));

// ---------- Bringing in ----------

async function whoAndWhere() {
  const known = await read(['meta'], async (store) => ({
    device: (await ask(store('meta').get('device')))?.value,
    cursor: (await ask(store('meta').get('cursor')))?.value ?? 0,
  }));
  if (known.device) return known;
  return writeQuietly(['meta'], async (store) => {
    const there = await ask(store('meta').get('device')); // another tab may have been quicker
    const device = there?.value ?? random();
    if (!there) await ask(store('meta').put({ key: 'device', value: device }));
    return { ...known, device };
  });
}

// What was deleted here while another device was writing on it, not knowing. It is wanted, so it comes
// back, and with everything that belongs to it, which this browser has let go of.
async function wanted(rows, device) {
  const ids = Object.fromEntries(BOOKS.flatMap(({ journals, trades }) => [[journals, new Set()], [trades, new Set()]]));
  for (const { store, id, data, device: from } of rows) {
    if (!data || from === device) continue;
    ids[store]?.add(id);
    if (data.journalId) ids[bookOf(store).journals].add(data.journalId);
    if (data.tradeId) ids[bookOf(store).trades].add(data.tradeId);
  }
  const deleted = await read([...Object.keys(ids), OUTBOX], async (store) => {
    const found = [];
    for (const name of Object.keys(ids)) {
      for (const id of ids[name]) {
        if (!(await ask(store(name).getKey(id))) && await ask(store(OUTBOX).getKey([name, id]))) found.push([name, id]);
      }
    }
    return found;
  });
  const back = [];
  for (const [name, id] of deleted) back.push(...await pullWhole(name, id));
  return back.map((row) => ({ ...row, back: true }));
}

/** rows: a later one about the same record counts instead of an earlier one. cursor: how far the account has been read with these rows. */
function apply(all, device, cursor) {
  const latest = new Map(all.map((row) => [`${row.store} ${row.id}`, row]));
  const rows = [...latest.values()];
  return writeQuietly(ALL, async (store, changed) => {
    const heard = new Set(); // what to tell the pages: 'store journalId'
    const say = (name, journalId = '') => heard.add(`${name} ${journalId}`);
    const rebase = (name, id, data) => ask(store(BASES).put({ key: [name, id], data: bare(data) }));
    // was: the record until now, which is what the account has unless it had been changed here before.
    async function note(name, id, was) {
      if (!(await ask(store(OUTBOX).getKey([name, id])))) await rebase(name, id, was);
      await ask(store(OUTBOX).put({ key: [name, id], mark: random() }));
    }
    async function settle(name, id) {
      await ask(store(OUTBOX).delete([name, id]));
      await ask(store(BASES).delete([name, id]));
    }

    const coming = Object.fromEntries(EVERYTHING.map((name) => [name, []]));
    for (const row of rows) {
      await ask(store('synced').put({ key: [row.store, row.id], rev: row.rev, gone: !row.data }));
      // Our own, coming back: what is here is the same or newer. The answer to it may have been lost.
      if (row.device === device && await ask(store(OUTBOX).getKey([row.store, row.id]))) {
        if (row.data) await rebase(row.store, row.id, row.data);
        else await ask(store(BASES).delete([row.store, row.id]));
      }
      if (row.device !== device || row.back) coming[row.store]?.push(row);
    }
    const look = async (name, id) => ({
      here: await ask(store(name).get(id)),
      unsent: Boolean(await ask(store(OUTBOX).get([name, id]))),
      base: (await ask(store(BASES).get([name, id])))?.data,
    });

    // Of the images on either page of a day: gone, those that were deleted, so that no page is given a
    // place without its image; edited, those deleted on one side only, and wanted by the other.
    async function imagesOn(name, mine, theirs) {
      const [gone, edited] = [new Set(), new Set()];
      const [here, there] = [mine, theirs].map(({ page }) => (page ?? []).flatMap(({ image }) => image ?? []));
      for (const id of new Set([...here, ...there])) {
        const last = latest.get(`${name} ${id}`);
        const row = last?.device === device && !last.back ? null : last;
        const { here: image, unsent } = await look(name, id);
        if (row?.data ? !image && unsent : row && image?.bytes && unsent) edited.add(id);
        else if (row?.data || (image && !row)) continue;
        else if (!image && unsent) gone.add(id);
        // One that the account's page shows may be on its way back, with a day that was wanted after all.
        else if (!there.includes(id) && (row || (await ask(store('synced').get([name, id])))?.gone)) gone.add(id);
      }
      return { gone, edited };
    }

    // Whatever belonged to a day or trade that is gone goes too.
    async function clear(name, index, id) {
      for (const child of await ask(store(name).index(index).getAll(id))) {
        await ask(store(name).delete(child.id));
        await ask(store('waiting').delete(child.id));
        await settle(name, child.id);
        say(name, child.journalId);
      }
    }

    // Unless whoever deleted it did not know of something in it: what has not been sent yet, or was
    // sent and not deleted along with it. Then it is kept whole, and sent again.
    async function keep(name, index, id, here) {
      const children = [];
      for (const each of roleOf(name) === 'journals' ? [bookOf(name).trades, bookOf(name).images] : [bookOf(name).images]) {
        for (const child of await ask(store(each).index(index).getAll(id))) {
          if (roleOf(each) !== 'images' || child.bytes) children.push([each, child.id, child]); // an image that never arrived is gone
        }
      }
      const unsent = await Promise.all([[name, id], ...children].map(([each, child]) => ask(store(OUTBOX).getKey([each, child]))));
      const overlooked = children.some(([each, child]) => {
        const row = latest.get(`${each} ${child}`);
        return !row || row.data?.[index] === id;
      });
      if (!overlooked && !unsent.some(Boolean)) return false;
      for (const each of [[name, id, here], ...children]) await note(...each);
      return true;
    }

    // ----- The days of each book -----
    for (const book of BOOKS) {
      const incomingImages = coming[book.images].filter((row) => row.data).map((row) => row.data);
      const imagesOf = async (id) => ownImages([
        ...await ask(store(book.images).index('journalId').getAll(id)), ...incomingImages,
      ].filter((image, i, all) => all.findIndex((other) => other.id === image.id) === i), id);
      const certain = []; // as the account has them
      const mixed = []; // with something of ours in them
      for (const { id, data } of coming[book.journals]) {
        const { here, unsent, base } = await look(book.journals, id);
        if (!data) {
          if (here && await keep(book.journals, 'journalId', id, here)) continue;
          if (unsent) await settle(book.journals, id);
          if (!here) continue;
          await ask(store(book.journals).delete(id));
          await clear(book.trades, 'journalId', id);
          await clear(book.images, 'journalId', id);
          say(book.journals);
          continue;
        }
        let next = data;
        if (here && unsent) {
          const pictures = await imagesOf(id);
          if (base) {
            next = mergeChanges(base, here, data, { pictures, ...await imagesOn(book.images, here, data) });
          } else {
            const [kept, other] = here.updatedAt > data.updatedAt ? [here, data] : [data, here];
            next = mergeJournals(kept, other, { keptImages: pictures, otherImages: pictures });
          }
        }
        if (next === data) {
          await settle(book.journals, id);
          certain.push(data);
        } else {
          await rebase(book.journals, id, data);
          mixed.push({ journal: next, dates: [next.date, here.date, data.date] });
        }
      }
      // All out before any goes in, or two that trade days would collide on the way.
      for (const { id } of [...certain, ...mixed.map(({ journal }) => journal)]) await ask(store(book.journals).delete(id));
      const onDay = async (date) => (book.oneADay ? ask(store(book.journals).index('date').get(date)) : undefined);
      const became = async (loser, winner) => ask(store('meta').put({ key: `became ${loser.id}`, value: winner.id }));
      for (let journal of certain) {
        const other = await onDay(journal.date); // begun here, not knowing of the other
        if (other) {
          journal = await absorb(store, journal, other, { note, more: incomingImages });
          await became(other, journal);
          say(book.trades, journal.id);
          say(book.images, journal.id);
        }
        await ask(store(book.journals).put(journal));
        say(book.journals);
      }
      for (const { journal, dates } of mixed) {
        // One of the two may have been given another day, and its old one to some other journal.
        for (const date of dates) {
          journal.date = date;
          if (!(await onDay(date))) break;
          journal.date = dates[0];
        }
        const other = await onDay(journal.date);
        if (other) {
          await ask(store(book.journals).put(await absorb(store, other, journal, { note, more: incomingImages })));
          await became(journal, other);
          say(book.trades, other.id);
          say(book.images, other.id);
        } else {
          await ask(store(book.journals).put(journal));
        }
        say(book.journals);
      }
    }

    // ----- The rest -----
    async function home(record, { journals }) {
      if (await ask(store(journals).getKey(record.journalId))) return record.journalId;
      const moved = (await ask(store('meta').get(`became ${record.journalId}`)))?.value;
      return moved && await ask(store(journals).getKey(moved)) ? moved : null;
    }
    for (const name of EVERYTHING.filter((each) => roleOf(each) !== 'journals')) {
      const role = roleOf(name);
      const book = bookOf(name);
      for (const { id, data } of coming[name]) {
        const { here, unsent, base } = await look(name, id);
        if (!data) {
          if (here && (role === 'trades' ? await keep(name, 'tradeId', id, here)
            : unsent && (role !== 'images' || here.bytes))) continue;
          if (unsent) await settle(name, id);
          if (!here) continue;
          await ask(store(name).delete(id));
          if (role === 'images') await ask(store('waiting').delete(id));
          if (role === 'trades') await clear(book.images, 'tradeId', id);
          say(name, here.journalId);
          continue;
        }
        let next = data;
        if (here && unsent) {
          const newer = here.updatedAt > data.updatedAt;
          if (base) next = mergeChanges(base, bare(here), data);
          else if (role === 'trades') next = newer ? mergeTrades(here, data) : mergeTrades(data, here);
          else if (newer) next = here;
        }
        if (next === data) await settle(name, id);
        else await rebase(name, id, data);
        if (role === 'trades' || role === 'images') {
          const journalId = await home(next, book);
          const lost = !journalId || (next.tradeId && !(await ask(store(book.trades).getKey(next.tradeId))));
          if (lost) { // its day or trade was deleted; whoever made it brings all of it back
            await ask(store(name).delete(id));
            await settle(name, id);
            continue;
          }
          if (journalId !== next.journalId) {
            next = { ...next, journalId };
            await note(name, id, data);
          }
        }
        if (role === 'images') {
          if (here?.bytes) next = { ...next, bytes: here.bytes };
          else await ask(store('waiting').put({ id, store: name }));
        }
        await ask(store(name).put(next));
        say(name, next.journalId);
      }
    }

    await ask(store('meta').put({ key: 'cursor', value: cursor }));
    for (const each of heard) {
      const [name, journalId] = each.split(' ');
      changed({ store: name, id: null, ...(journalId && { journalId }) });
    }
  });
}

// ---------- Sending ----------

const readChange = (name, id) => read([name, OUTBOX, 'synced'], async (store) => {
  const entry = await ask(store(OUTBOX).get([name, id]));
  if (!entry) return null;
  const record = await ask(store(name).get(id));
  const { bytes, ...data } = record ?? {};
  const known = await ask(store('synced').get([name, id]));
  return {
    store: name, id, mark: entry.mark, bytes, data: record ? data : null,
    base: known?.rev ?? null,
    isThere: Boolean(known) && !known.gone, // and so, for an image, is its file
  };
});

/** Resolves to true if something was refused because another device had been there first. */
async function send(device, problems) {
  const keys = await read([OUTBOX], (store) => ask(store(OUTBOX).getAllKeys()));
  let behind = false;

  async function deliver(changes) {
    if (!changes.length) return;
    let accepted;
    try {
      accepted = await push(device, changes.map(({ store, id, base, data }) => ({ store, id, base, data })));
    } catch (error) {
      if (error.code === 'day-taken') {
        behind = true;
        return;
      }
      if (error.code !== 'refused') throw error;
      if (changes.length === 1) problems.push(error);
      else for (const change of changes) await deliver([change]); // one bad record must not hold up the others
      return;
    }
    const revs = new Map(accepted.map((each) => [`${each.store} ${each.id}`, each.rev]));
    if (accepted.length < changes.length) behind = true;
    const done = changes.filter((change) => revs.has(`${change.store} ${change.id}`));
    await writeQuietly(['synced', BASES], async (store) => {
      for (const { store: name, id, data } of done) {
        await ask(store('synced').put({ key: [name, id], rev: revs.get(`${name} ${id}`), gone: !data }));
        // Whatever has been changed since is a change to this.
        await ask(data ? store(BASES).put({ key: [name, id], data }) : store(BASES).delete([name, id]));
      }
    });
    for (const { store, id, data } of done) if (roleOf(store) === 'images' && !data) await dropImage(id);
    await writeQuietly([OUTBOX, BASES], async (store) => {
      for (const { store: name, id, mark } of done) {
        const entry = await ask(store(OUTBOX).get([name, id]));
        if (entry?.mark !== mark) continue; // changed again meanwhile
        await ask(store(OUTBOX).delete([name, id]));
        await ask(store(BASES).delete([name, id]));
      }
    });
  }

  // What went with a day or a trade goes right after it, and in one piece, so that the other devices
  // see that it was all deleted.
  async function sendDeletions({ trades, images }) {
    const changes = [];
    for (const [name, id] of keys.filter(([store]) => store === trades || store === images)) {
      const change = await readChange(name, id);
      if (change && !change.data) changes.push(change);
    }
    while (changes.length) await deliver(changes.splice(0, MOST_ROWS));
  }

  for (const name of EVERYTHING) { // journals first, so that nothing arrives before its day
    const role = roleOf(name);
    let batch = [];
    let length = 0;
    for (const [, id] of keys.filter(([store]) => store === name)) {
      const { bytes, ...change } = await readChange(name, id) ?? {};
      if (!change.id) continue;
      if (role === 'images' && change.data && !change.isThere) {
        if (!bytes) continue;
        try {
          await sendImage(id, bytes, change.data.type);
        } catch (error) {
          if (error.code !== 'refused') throw error;
          problems.push(error);
          continue;
        }
      }
      batch.push(change);
      length += JSON.stringify(change.data).length;
      // Journals go together as far as they can: two may have traded days.
      if (length > MOST_TEXT || (role !== 'journals' && batch.length >= (role === 'images' ? 5 : MOST_ROWS))) {
        await deliver(batch);
        batch = [];
        length = 0;
      }
    }
    await deliver(batch);
    if (behind && role === 'journals') return true; // trades and images may be about to change days
    if (role === 'journals') await sendDeletions(bookOf(name));
    tell({ state: 'working', left: await countLeft() });
  }
  return behind;
}

// ---------- Images ----------

async function fetchImages(problems) {
  const all = await read(['waiting'], (store) => ask(store('waiting').getAll()));
  const worker = async () => {
    for (let next = all.shift(); next; next = all.shift()) {
      const { id, store: name = 'images' } = next; // none was noted before there were backtests
      let bytes;
      try {
        bytes = await fetchImage(id);
      } catch (error) {
        if (!['gone', 'refused'].includes(error.code)) throw error;
        problems.push(error);
        continue;
      }
      await writeQuietly([name, 'waiting'], async (store, changed) => {
        const image = await ask(store(name).get(id));
        await ask(store('waiting').delete(id));
        if (!image) return; // removed meanwhile
        await ask(store(name).put({ ...image, bytes }));
        changed({ store: name, id, journalId: image.journalId });
      });
      tell({ state: 'working', left: await countLeft() });
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

// ---------- Rounds ----------

async function round() {
  const { device } = await whoAndWhere();
  const problems = [];
  for (let i = 0; ; i += 1) {
    const { cursor } = await whoAndWhere();
    const rows = await pull(cursor);
    if (rows.some((row) => !row.data && row.device !== device && ['journals', 'trades'].includes(roleOf(row.store)))) {
      await new Promise((resolve) => { setTimeout(resolve, SETTLE); });
      rows.push(...await pull(rows.at(-1).rev));
    }
    if (rows.length) await apply([...rows, ...await wanted(rows, device)], device, rows.at(-1).rev);
    problems.length = 0;
    if (!(await send(device, problems))) break;
    if (i === ROUNDS) throw new Error('The account keeps changing.');
  }
  await fetchImages(problems);
  if (problems.length) throw problems[0];
}

let running = null;
let again = false;
let timer = 0;

/** Runs now, or once more if it is already running. Never rejects; see getStatus(). */
export function sync() {
  if (!account) return Promise.resolve();
  clearTimeout(timer);
  timer = 0;
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      const who = account?.id;
      whose = who;
      try {
        tell({ state: 'working' });
        // One tab at a time.
        await (navigator.locks ? navigator.locks.request(`aevum-sync-${account.id}`, round) : round());
        tell({ state: 'saved', left: await countLeft() });
      } catch (error) {
        const state = ['offline', 'signed-out'].includes(error.code) ? error.code : 'trouble';
        if (state !== 'offline') console.warn('AEVUM: the account could not be brought up to date.', error, error.cause ?? '');
        tell({ state, left: await countLeft().catch(() => status.left),
          message: error.code ? error.message : 'Something could not be saved to your account.' });
        again &&= Boolean(account) && account.id !== who; // whoever came after still has theirs to do
      }
    } while (again);
    running = null;
  })();
  return running;
}

let started = false;
export function startSync() {
  if (!account) return;
  sync();
  if (started) return; // before, for somebody else
  started = true;
  subscribe(async () => {
    const left = await countLeft().catch(() => 0);
    if (!left) return;
    tell({ ...status, left });
    timer ||= setTimeout(sync, PAUSE);
  });
  addEventListener('online', sync);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' || timer) sync(); });
  setInterval(() => { if (document.visibilityState === 'visible') sync(); }, EVERY);
}
