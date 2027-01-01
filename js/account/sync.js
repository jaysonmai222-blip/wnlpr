// Keeps this browser and the account the same. The browser's own database stays what the pages read
// and write; this sends what has changed there and brings in what other devices have sent. Without a
// connection everything still works, and goes out later.
//
// A round: bring in, send, fetch images, those first that are looked at. The account refuses whatever
// this browser has not seen the latest of, so the next round brings that in, puts the two together, and
// sends the result.
// What the account last had of a record is kept beside it from its first change here until that change
// is accepted (BASES), and shows which of the two sides changed what. Beside it is what was sent of it
// last, which the account may have taken without our hearing of it.
//
// The first time, everything is brought in by portions, so that a broken connection costs little. See
// bringFirst().

import { BRINGING, hinder, isArriving } from '../data/arrival.js';
import { BASES, OUTBOX, ask, bare, read, subscribe, writeQuietly as quietly } from '../data/database.js';
import { BOOKS, EVERYTHING, bookOf, roleOf } from '../data/schema.js';
import { account } from '../data/whose.js';
import { absorb } from './absorb.js';
import { mergeChanges, mergeJournals, mergeTrades, now, ownImages } from '../data/merge.js';
import { wishes } from '../data/pictures.js';
import * as server from './server.js';

const PAUSE = 1200; // ms after a change
const SPACING = 10000; // ms between two sendings while somebody goes on writing
const EVERY = 45000; // ms between looks at what other devices have done, while the page is in view
const ROUNDS = 5;
const SETTLE = 1500; // ms for a deletion to arrive with all that goes with it
const MOST_ROWS = 100; // in one push
const MOST_TEXT = 1500000;
const DAY = 86400000;
const MINUTE = 60000;
const LOOK = 5 * MINUTE; // between looks at whether the account is still there, and at a full one for images
const LEAVING = 'aevum-leaving'; // the id of an account whose deletion has begun here and not ended
const ALL = [...EVERYTHING, OUTBOX, BASES, 'synced', 'waiting', 'meta'];

// A round belongs to whoever was signed in when it began. If that changes in the middle, nothing of
// theirs may go into another account or another database.
let whose = null;
const ours = (work) => async (...given) => {
  if (isLeaving()) throw new server.ServerError('leaving', 'Deleting your account was not finished. Open Account to finish it, or to keep your account.');
  if (!whose || account?.id !== whose) throw new server.ServerError('signed-out', 'Sign in again to carry on saving to your account.');
  return work(...given);
};
const writeQuietly = ours(quietly);
const [pull, pullSome, pullWhole, lastRev, isKept, push, sendImage, fetchImage, dropImage, listImages] = [
  'pull', 'pullSome', 'pullWhole', 'lastRev', 'isKept', 'push', 'sendImage', 'fetchImage', 'dropImage', 'listImages']
  .map((name) => ours(server[name]));

/** While an account is being deleted nothing may be sent or put back, in any tab and after any reload. */
export function isLeaving() {
  try {
    return Boolean(account) && localStorage.getItem(LEAVING) === account.id;
  } catch {
    return false; // blocked
  }
}
export function setLeaving(isIt) {
  if (isIt) localStorage.setItem(LEAVING, account.id);
  else localStorage.removeItem(LEAVING);
}
/** Whoever holds it is the only one to speak to the account. */
export const alone = (work) => (navigator.locks ? navigator.locks.request(`aevum-sync-${account.id}`, work) : work());

// What went wrong with one image only: the rest goes on, and it is tried again in the next round.
const isPassing = (error) => ['busy', 'refused', 'gone', 'full'].includes(error.code);

const random = () => crypto.getRandomValues(new Uint32Array(2)).join();

// ---------- How it stands ----------

/**
 * state: 'idle' | 'working' | 'saved' | 'offline' | 'trouble' | 'signed-out' | 'gone', when the account was
 * deleted; left: changes still to send; coming: images still to fetch, which may go on while all is 'saved';
 * code: of the error behind message, if the account gave one.
 */
let status = { state: 'idle', left: 0, coming: 0, message: '', code: '' };
const watchers = new Set();

export const getStatus = () => status;
export function watchStatus(watcher) {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
}
function tell(next) {
  status = { ...status, message: '', code: '', ...next };
  for (const watcher of [...watchers]) watcher(status);
}

export const countLeft = () => read([OUTBOX], (store) => ask(store(OUTBOX).count()));
/** An image whose file the account does not have is not on its way, so it does not count. */
export const countComing = () => read(['waiting'], async (store) => (
  (await ask(store('waiting').getAll())).filter(({ missing }) => !missing).length));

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
// back, and with everything that belongs to it, which this browser has let go of. The same for what could
// not be read until now, and for what was written on while the first portions came (isRest): the
// portions were without it, so what belongs to it found no place.
async function wanted(rows, device, isRest) {
  const ids = Object.fromEntries(BOOKS.flatMap(({ journals, trades }) => [[journals, new Set()], [trades, new Set()]]));
  for (const { store, id, data, device: from } of rows) {
    if (!data || from === device) continue;
    ids[store]?.add(id);
    if (data.journalId) ids[bookOf(store).journals].add(data.journalId);
    if (data.tradeId) ids[bookOf(store).trades].add(data.tradeId);
  }
  const passedOver = new Set(rows.filter(({ aside }) => aside).map(({ store, id }) => `${store} ${id}`));
  const missed = await read([...Object.keys(ids), OUTBOX, 'synced'], async (store) => {
    const found = [];
    for (const name of Object.keys(ids)) {
      for (const id of ids[name]) {
        if (passedOver.has(`${name} ${id}`) || await ask(store(name).getKey(id))) continue;
        if (isRest || await ask(store(OUTBOX).getKey([name, id])) || (await ask(store('synced').get([name, id])))?.aside) found.push([name, id]);
      }
    }
    return found;
  });
  const back = [];
  for (const [name, id] of missed) back.push(...await pullWhole(name, id));
  return back.map((row) => ({ ...row, back: true }));
}

// What another device has made of a record began from what was sent last, if all of that is in it: the
// account had taken it after all, and only the answer was lost. Otherwise it began from the base.
function beginning({ base, sent }, theirs, role, pictures) {
  if (!sent) return base;
  let both = null;
  if (base) both = mergeChanges(base, sent, theirs, pictures);
  else if (role === 'journals') both = mergeJournals(theirs, sent, { keptImages: pictures.pictures, otherImages: pictures.pictures });
  else if (role === 'trades') both = mergeTrades(theirs, sent);
  return both === theirs ? sent : base;
}

/**
 * rows: a later one about the same record counts instead of an earlier one. cursor: how far the account
 * has been read with these rows. bringing: instead of it, how far the first portions have come.
 */
function apply(all, device, { cursor, bringing }) {
  const latest = new Map(all.map((row) => [`${row.store} ${row.id}`, row]));
  const rows = [...latest.values()];
  return writeQuietly(ALL, async (store, changed) => {
    const isLast = !bringing && await isArriving(store); // with these, all is here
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
      await ask(store('synced').put({ key: [row.store, row.id], rev: row.rev, gone: !row.data, ...(row.aside && { aside: true }) }));
      if (row.aside) continue;
      // Deleted here since it came, or before it could: nobody has written on it meanwhile, or it would not be in a portion.
      if (bringing && row.data && coming[row.store] && await ask(store(OUTBOX).getKey([row.store, row.id]))
        && !(await ask(store(row.store).getKey(row.id)))) continue;
      // Our own, coming back: what is here is the same or newer. The answer to it may have been lost.
      if (row.device === device && await ask(store(OUTBOX).getKey([row.store, row.id]))) {
        if (row.data) await rebase(row.store, row.id, row.data);
        else await ask(store(BASES).delete([row.store, row.id]));
      }
      if (row.device !== device || row.back) coming[row.store]?.push(row);
    }
    const look = async (name, id) => {
      const { data: base, sent } = await ask(store(BASES).get([name, id])) ?? {};
      return { here: await ask(store(name).get(id)), unsent: Boolean(await ask(store(OUTBOX).get([name, id]))), base, sent };
    };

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

    // Of images that were deleted and never came here: nobody has them any more.
    async function dropPlaces(name, day) {
      const gone = new Set();
      for (const { image } of day.page.filter((part) => part.image)) {
        const row = latest.get(`${bookOf(name).images} ${image}`);
        if (row && !row.data && !(await ask(store(bookOf(name).images).get(image)))?.bytes) gone.add(image);
      }
      if (!gone.size) return;
      await ask(store(name).put({ ...day, page: day.page.filter(({ image }) => !gone.has(image)), updatedAt: Math.max(now(), day.updatedAt + 1) }));
      say(name);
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
      if (here.page) await dropPlaces(name, here);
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
        const { here, unsent, ...known } = await look(book.journals, id);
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
          const shown = { pictures, ...await imagesOn(book.images, here, data) };
          const base = beginning(known, data, 'journals', shown);
          if (base) {
            next = mergeChanges(base, here, data, shown);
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
    // While the first portions come: what belongs to a day or trade that was deleted here has to go with it.
    const isDeletedHere = async (name, id) => Boolean(bringing && id) && !(await ask(store(name).getKey(id)))
      && Boolean(await ask(store(OUTBOX).getKey([name, id])));
    for (const name of EVERYTHING.filter((each) => roleOf(each) !== 'journals')) {
      const role = roleOf(name);
      const book = bookOf(name);
      for (const { id, data } of coming[name]) {
        const { here, unsent, ...known } = await look(name, id);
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
          const base = beginning(known, data, role);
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
            if (await isDeletedHere(book.journals, next.journalId) || await isDeletedHere(book.trades, next.tradeId)) {
              await ask(store(OUTBOX).put({ key: [name, id], mark: random() }));
            }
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

    if (bringing) await ask(store('meta').put({ key: BRINGING, ...bringing }));
    else {
      if (isLast) changed({ store: 'meta', id: BRINGING });
      await ask(store('meta').put({ key: 'cursor', value: cursor }));
      await ask(store('meta').delete(BRINGING));
    }
    for (const each of heard) {
      const [name, journalId] = each.split(' ');
      changed({ store: name, id: null, ...(journalId && { journalId }) });
    }
  });
}

// ---------- The first time ----------

// Days before what belongs to them, whichever was written first.
const STEPS = [...['journals', 'trades', 'images'].map((role) => BOOKS.map((book) => book[role])),
  EVERYTHING.filter((name) => !roleOf(name))];

// Days coming in that are here already, written before or meanwhile. Two become one with their images at
// hand, which a day from before there was a page needs; so all that belongs to them comes now.
async function meeting(rows) {
  const met = await read(BOOKS.map(({ journals }) => journals), async (store) => {
    const found = [];
    for (const { store: name, id, data } of rows) {
      const book = BOOKS.find(({ journals }) => journals === name);
      if (!book || !data || !(data.date || !book.oneADay)) continue;
      if (await ask(store(name).getKey(id)) || (book.oneADay && await ask(store(name).index('date').getKey(data.date)))) found.push([name, id]);
    }
    return found;
  });
  const whole = [];
  for (const [name, id] of met) whole.push(...await pullWhole(name, id));
  return whole;
}

/**
 * Brings in what the account held when this began, by portions, each stored together with how far it has
 * come. Whatever is written on after that moment is left out of every portion, so that they fit together
 * as if read at once: no two days on one date, no day without the trades it had. It follows in the usual
 * way, from the rev this resolves to; null if there is nothing to bring in like this.
 */
async function bringFirst(device) {
  const known = await read(['meta', 'synced'], async (store) => (
    await isArriving(store) ? await ask(store('meta').get(BRINGING)) ?? {} : null));
  if (!known) return null;
  let { until, step = 0, rev = 0 } = known;
  if (until === undefined) {
    if ((await pullSome(0)).isAll) return null; // it comes in one piece
    until = await lastRev();
  }
  while (step < STEPS.length) {
    const { rows, isAll } = await pullSome(rev, `&rev=lte.${until}&store=in.(${STEPS[step]})`);
    const more = step ? [] : (await meeting(rows)).filter((row) => row.rev <= until);
    [step, rev] = isAll ? [step + 1, 0] : [step, rows.at(-1).rev];
    await apply([...rows, ...more], device, { bringing: { until, step, rev } });
    hinder(null);
  }
  return until;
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
    wasGone: Boolean(known?.gone),
  };
});

// The revs of this browser's own changes, as the account has answered, which need not be asked for:
// { device, revs }. A database that was emptied has another device, and is given everything again.
let told = { device: null, revs: [] };
const MOST_TOLD = 200; // they are named in an address
let sentAt = 0;

let noImages = null; // { who, until, error }: no image was let in, so none is sent in vain for a while

/** Resolves to true if something was refused because another device had been there first. */
async function send(device, problems) {
  const keys = await read([OUTBOX], (store) => ask(store(OUTBOX).getAllKeys()));
  let behind = false;
  let isFull = false; // nothing new is let in; changes and deletions still are
  const isNew = ({ base, data }) => base === null && Boolean(data);

  /** What the account has no room for stays here. What was deleted before it ever got there needs no telling. */
  async function leaveOut({ store: name, id, mark, base, data }, error) {
    if (error.code === 'full' && base === null && !data) {
      await writeQuietly([OUTBOX], async (store) => {
        if ((await ask(store(OUTBOX).get([name, id])))?.mark === mark) await ask(store(OUTBOX).delete([name, id]));
      });
      return;
    }
    problems.push(error);
    if (error.code === 'full' && base === null) isFull = true;
  }

  async function deliver(changes) {
    if (!changes.length) return;
    let accepted;
    await writeQuietly([BASES], async (store) => { // in case the answer never comes
      for (const { store: name, id, data } of changes.filter((change) => change.data)) {
        await ask(store(BASES).put({ ...await ask(store(BASES).get([name, id])), key: [name, id], sent: data }));
      }
    });
    try {
      accepted = await push(device, changes.map(({ store, id, base, data }) => ({ store, id, base, data })));
    } catch (error) {
      if (error.code === 'day-taken') {
        behind = true;
        return;
      }
      if (!['refused', 'full', 'large'].includes(error.code)) throw error;
      if (changes.length === 1) await leaveOut(changes[0], error);
      else { // one bad record must not hold up the others
        for (const change of [...changes].sort((a, b) => isNew(a) - isNew(b))) {
          if (!(isFull && isNew(change))) await deliver([change]);
        }
      }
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
    if (told.device !== device) told = { device, revs: [] };
    told.revs.push(...revs.values());
    sentAt = Date.now();
    const undone = new Set(); // deletions whose file is still there: they stay, and are sent again
    for (const { store, id, data } of done) {
      if (roleOf(store) !== 'images' || data) continue;
      try {
        if (!(await isKept(store, id))) await dropImage(id); // another device may have put it back meanwhile
        noImages = null; // there is room again
      } catch (error) {
        if (!isPassing(error)) throw error;
        if (error.code === 'gone') continue;
        problems.push(error);
        undone.add(id);
      }
    }
    await writeQuietly([OUTBOX, BASES], async (store) => {
      for (const { store: name, id, mark } of done) {
        if (undone.has(id)) continue;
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
      const { bytes, wasGone, ...change } = await readChange(name, id) ?? {};
      if (!change.id || (isFull && isNew(change))) continue;
      if (role === 'images' && change.data && !change.isThere) {
        if (!bytes) continue;
        if (noImages?.who === whose && Date.now() < noImages.until) {
          problems.push(noImages.error);
          continue;
        }
        try {
          // Put back while its file is still there: whoever deleted it may be about to take that away.
          if (!(await sendImage(id, bytes, change.data.type)) && wasGone) await lookAtFiles(MINUTE);
        } catch (error) {
          if (!isPassing(error)) throw error;
          if (error.code === 'full') noImages = { who: whose, until: Date.now() + LOOK, error };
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

let hasStumbled = false; // over an image, in the last round

// Those on a page that is open come first. It stops between two images when there is something else to
// do, and goes on with the rest in the next round.
async function fetchImages(problems) {
  const all = new Map((await read(['waiting'], (store) => ask(store('waiting').getAll())))
    .filter(({ missing }) => !(Math.abs(Date.now() - missing) < DAY))
    .map(({ id, store: name = 'images' }) => [id, name])); // none was noted before there were backtests
  const wrong = [];
  let coming = all.size;
  // All else is done, and nobody has to wait for the images to hear it. What is wrong with one is known only later.
  if (coming && !problems.length && !hasStumbled) tell({ state: 'saved', left: await countLeft(), coming });
  const worker = async () => {
    while (all.size && !again) {
      const id = wishes().find((each) => all.has(each)) ?? all.keys().next().value;
      const name = all.get(id);
      all.delete(id);
      let bytes;
      try {
        bytes = await fetchImage(id);
      } catch (error) {
        if (!isPassing(error)) throw error;
        if (error.code !== 'gone') wrong.push(error);
        // No device has sent it, or it was lost. Asked for again when it changes, or after a day.
        else await writeQuietly(['waiting'], async (store) => {
          coming -= 1;
          if (await ask(store('waiting').getKey(id))) await ask(store('waiting').put({ id, store: name, missing: Date.now() }));
        });
        continue;
      }
      await writeQuietly([name, 'waiting'], async (store, changed) => {
        const image = await ask(store(name).get(id));
        await ask(store('waiting').delete(id));
        if (!image) return; // removed meanwhile
        await ask(store(name).put({ ...image, bytes }));
        changed({ store: name, id, journalId: image.journalId });
      });
      coming -= 1;
      tell({ state: status.state, coming });
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  hasStumbled = wrong.length > 0;
  if (!again) problems.push(...wrong); // or they are tried again at once
}

/** When restoreFiles() is to look again, in ms from now. */
export const lookAtFiles = (wait) => writeQuietly(['meta'], async (store) => {
  const due = (await ask(store('meta').get('files')))?.value ?? Infinity;
  await ask(store('meta').put({ key: 'files', value: wait < DAY ? Math.min(due, Date.now() + wait) : Date.now() + wait }));
});

// Once a day: puts back the files the account has lost of images that are still here. Resolves to true
// if there were any; they are then sent like a change, so that the other devices ask for them again.
async function restoreFiles() {
  const names = BOOKS.map(({ images }) => images);
  const { due, here } = await read(['meta', 'synced', 'waiting', OUTBOX, ...names], async (store) => {
    const time = (await ask(store('meta').get('files')))?.value;
    if (time > Date.now() && time < Date.now() + 2 * DAY) return { due: false };
    const ids = [];
    for (const name of names) {
      for (const id of await ask(store(name).getAllKeys())) {
        const known = await ask(store('synced').get([name, id]));
        if (known && !known.gone && !(await ask(store('waiting').getKey(id))) && !(await ask(store(OUTBOX).getKey([name, id])))) ids.push([name, id]);
      }
    }
    return { due: true, here: ids };
  });
  if (!due || !here.length) return false;
  let isAny = false;
  try {
    const there = await listImages();
    for (const [name, id] of here.filter(([, each]) => !there.has(each))) {
      const image = await read([name], (store) => ask(store(name).get(id)));
      if (!image?.bytes || !(await isKept(name, id)) || !(await sendImage(id, image.bytes, image.type))) continue;
      isAny = true;
      await writeQuietly([name, OUTBOX, BASES], async (store) => {
        const now = await ask(store(name).get(id));
        if (!now || await ask(store(OUTBOX).getKey([name, id]))) return;
        await ask(store(BASES).put({ key: [name, id], data: bare(now) }));
        await ask(store(OUTBOX).put({ key: [name, id], mark: random() }));
      });
    }
  } catch (error) {
    if (!isPassing(error)) throw error;
    console.warn('AEVUM: the files of the images could not be looked through.', error, error.cause ?? '');
  }
  await lookAtFiles(DAY);
  return isAny;
}

// ---------- Rounds ----------

async function round() {
  const { device } = await whoAndWhere();
  const problems = [];
  const first = await bringFirst(device);
  for (let i = 0; ; i += 1) {
    const isRest = i === 0 && first !== null;
    const cursor = isRest ? first : (await whoAndWhere()).cursor;
    // What this browser has just sent is known here. Revs rise in the order the account takes things in, so
    // whatever was written before one of them comes with this answer, and the next can begin after it.
    const known = told.device === device && told.revs.length <= MOST_TOLD ? told.revs.filter((rev) => rev > cursor) : [];
    const besides = known.length ? `&rev=not.in.(${known})` : '';
    const rows = await pull(cursor, besides);
    if (rows.some((row) => !row.data && row.device !== device && ['journals', 'trades'].includes(roleOf(row.store)))) {
      await new Promise((resolve) => { setTimeout(resolve, SETTLE); });
      rows.push(...await pull(rows.at(-1).rev, besides));
    }
    const next = Math.max(cursor, rows.at(-1)?.rev ?? 0, ...known);
    if (rows.length || await read(['meta', 'synced'], isArriving)) {
      await apply([...rows, ...await wanted(rows, device, isRest)], device, { cursor: next });
    } else if (next > cursor) await writeQuietly(['meta'], (store) => ask(store('meta').put({ key: 'cursor', value: next })));
    told = { device, revs: [] };
    problems.length = 0;
    if (!(await send(device, problems))) break;
    if (i === ROUNDS) throw new Error('The account keeps changing.');
  }
  await fetchImages(problems);
  if (await restoreFiles()) again = true;
  // A limit is what its owner can do something about, so it is said before anything else.
  if (problems.length) throw problems.find(({ code }) => code === 'full') ?? problems.find(({ code }) => code === 'large') ?? problems[0];
}

// A deleted account answers like an empty one for as long as the sign-in lasts, and afterwards like one
// that is signed out. So it is asked outright: now and then, and at once when something points to it.
let looked = { who: null, at: 0 };
const gone = new Set(); // ids; there is no way back from it
async function isGone(who, code = '') {
  if (gone.has(who)) return true;
  const isDue = looked.who !== who || Math.abs(Date.now() - looked.at) > LOOK;
  if (code === 'offline' || code === 'leaving' || !(isDue || ['no-account', 'full'].includes(code))) return false;
  const answer = await server.lookForAccount(who).catch(() => null);
  if (answer) looked = { who, at: Date.now() };
  if (answer === 'gone') gone.add(who);
  return answer === 'gone';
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
        if (gone.has(who)) throw new server.ServerError('no-account', server.GONE);
        tell({ state: 'working' });
        await alone(round); // one tab at a time
        if (await isGone(who)) throw new server.ServerError('no-account', server.GONE);
        hinder(null);
        if (!again) tell({ state: 'saved', left: await countLeft(), coming: await countComing() });
      } catch (error) {
        const isLost = error.code === 'no-account' || (account?.id === who && await isGone(who, error.code));
        const state = isLost ? 'gone' : ['offline', 'signed-out'].includes(error.code) ? error.code : 'trouble';
        if (account?.id === who) hinder(isLost ? 'trouble' : state);
        if (!['offline', 'gone'].includes(state)) console.warn('AEVUM: the account could not be brought up to date.', error, error.cause ?? '');
        tell({ state, left: await countLeft().catch(() => status.left), coming: await countComing().catch(() => status.coming),
          message: isLost ? server.GONE : error.code ? error.message : 'Something could not be saved to your account.',
          code: isLost ? 'no-account' : error.code ?? '' });
        again &&= Boolean(account) && account.id !== who; // whoever came after still has theirs to do
      }
    } while (again);
    running = null;
  })();
  return running;
}

/** When its owner asks for it: also what was held back for a while. */
export function tryAgain() {
  noImages = null;
  return sync();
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
    // While a page is written on it goes out whole each time, so not at every pause. A tab out of sight leaves
    // it to the one that is written in.
    const due = document.visibilityState === 'visible' ? sentAt + SPACING - Date.now() : SPACING;
    timer ||= setTimeout(sync, Math.max(PAUSE, Math.min(SPACING, due)));
  });
  addEventListener('online', sync);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' || timer) sync(); });
  setInterval(() => { if (document.visibilityState === 'visible') sync(); }, EVERY);
}
