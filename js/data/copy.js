// Everything of an account in one file to keep, and back again. The file is a zip: aevum.json with every
// record, the images as files of their own, and journal.txt to read without AEVUM.
//
// Putting back only ever adds. What is missing here comes back under its own id; what is here stays as it
// is, also when the copy has it otherwise. It is written in the usual way, so it goes on to the account.
// A day goes in with all that belongs to it or not at all, and whatever is here already is passed over,
// so a restore that was broken off is finished by running it again.

import { checkRows, isObject } from './check.js';
import { mergeJournals, ownImages, same } from './merge.js';
import { ZipError, createZip, openZip } from '../files/zip.js';
import { pageOf } from './earlier.js';
import { arrival } from './arrival.js';
import { ask, bare, each, read, write, writeQuietly } from './database.js';
import { formatDate, today } from './dates.js';
import { DataError } from './errors.js';
import { formatMoney } from './money.js';
import { ENDINGS } from './pictures.js';
import { dayResult } from './results.js';
import { BACKTEST, BOOKS, EVERYTHING, MIGRATIONS, TRADE, grouped, inOrder, isId, named, roleOf } from './schema.js';

const FORMAT = 'aevum-copy';
const VERSION = 1; // of the file; raise it only when an older AEVUM would read it wrongly
const IMAGES = BOOKS.map(({ images }) => images);
const REST = EVERYTHING.filter((name) => !roleOf(name));

const idOf = (store, record) => record[store === 'tags' ? 'key' : 'id'];
const nameOf = (store, id) => `${store} ${id}`;

// ---------- Making one ----------

/** All records as they are at one moment, and a Blob for each image, by 'store id'. */
async function readAll() {
  const records = Object.fromEntries(EVERYTHING.map((name) => [name, []]));
  const blobs = new Map();
  await read(EVERYTHING, async (store) => {
    for (const name of EVERYTHING) {
      await each(store(name), (record) => {
        records[name].push(bare(record));
        // The browser keeps a Blob where there is room for it; the bytes themselves are let go of.
        if (record.bytes) blobs.set(nameOf(name, record.id), new Blob([record.bytes], { type: record.type }));
      });
    }
  });
  return { records, blobs };
}

/** A file's name for each image that is here, by 'store id': images/2026-12-10-1.png, images/backtest-3-1.png. */
function nameFiles(books, blobs) {
  const names = new Map();
  for (const { images, days } of books) {
    for (const { key, pictures } of days) {
      let n = 0;
      for (const image of pictures) {
        const blob = blobs.get(nameOf(images, image.id));
        if (blob) names.set(nameOf(images, image.id), `images/${key}-${n += 1}.${ENDINGS[blob.type] ?? 'bin'}`);
      }
    }
  }
  return names;
}

/** The days of each book, oldest first, with their trades and images. key: what its files are named after. */
function arrange(records) {
  return BOOKS.map(({ journals, trades, images, oneADay }) => {
    const [deals, pictures] = [grouped(records[trades]), grouped(records[images])];
    return {
      images, oneADay,
      days: [...records[journals]]
        .sort((a, b) => (oneADay ? (a.date < b.date ? -1 : 1) : a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)))
        .map((journal, i) => ({
          journal, key: oneADay ? journal.date : `backtest-${i + 1}`, number: i + 1,
          deals: (deals.get(journal.id) ?? []).sort(inOrder), pictures: (pictures.get(journal.id) ?? []).sort(inOrder),
        })),
    };
  });
}

const ASIDE = ['order', 'page', 'notes', 'pnlCents', 'date']; // said otherwise
const AWAY = '[An image that is not in this copy]';

/** What was filled in, a line for each: 'Entry: 21500'. */
const filledIn = (fields, record, aside = []) => Object.keys(fields).flatMap((name) => {
  const value = record[name];
  if (aside.includes(name) || fields[name].fields || !value?.length) return [];
  return [`${named(name)}: ${Array.isArray(value) ? value.join(', ') : value}`];
});

function tellDay({ images, oneADay }, { journal, number, deals, pictures }, names) {
  const day = formatDate(journal.date, 'long');
  const { pnlCents } = dayResult(journal, deals);
  const shown = ({ id, caption }) => `[Image: ${names.get(nameOf(images, id)) ?? 'not in this copy'}${caption ? `, ${caption}` : ''}]`;
  const byId = new Map(pictures.map((image) => [image.id, image]));
  const page = pageOf(journal, pictures.filter(({ tradeId }) => tradeId === null));
  const onPage = new Set(page.map(({ image }) => image));
  return [
    oneADay ? day : `Backtest ${number}${day && `, ${day}`}`,
    `P&L: ${pnlCents === null ? 'not recorded' : formatMoney(pnlCents, { sign: true })}`,
    ...filledIn(BACKTEST, journal, ASIDE), '',
    ...page.map(({ text, image }) => (image === undefined ? text : byId.has(image) ? shown(byId.get(image)) : AWAY)),
    ...pictures.filter(({ id, tradeId }) => tradeId === null && !onPage.has(id)).map((image) => `${shown(image)} (taken off the page)`),
    ...deals.flatMap((trade, i) => ['', `Trade ${i + 1}`,
      `P&L: ${trade.pnlCents === null ? 'not recorded' : formatMoney(trade.pnlCents, { sign: true })}`,
      ...filledIn(TRADE, trade, ['order', 'pnlCents']),
      ...pictures.filter(({ tradeId }) => tradeId === trade.id).map(shown)]),
  ].join('\n');
}

function tellAll([journal, backtest], { transactions }, names) {
  const rule = '\n\n----------------------------------------\n\n';
  const part = (title, entries) => (entries.length ? [`${title}\n\n${entries.join(rule)}`] : []);
  const payments = [...transactions].sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : (a.date < b.date ? -1 : 1)))
    .map(({ date, type, amountCents, category, description, notes }) => (
      [`${date}  ${formatMoney(type === 'expense' ? -amountCents : amountCents, { sign: true })}`, category, description, notes].filter(Boolean).join('  ')));
  return [
    ...part('JOURNAL', journal.days.map((day) => tellDay(journal, day, names))),
    ...part('BACKTESTS', backtest.days.map((day) => tellDay(backtest, day, names))),
    ...(payments.length ? [`EXPENSES AND INCOME\n\n${payments.join('\n')}`] : []),
  ].join('\n\n\n') || 'Nothing had been written yet.';
}

const countAll = (records) => Object.fromEntries(EVERYTHING.map((name) => [name, records[name].length]));

/**
 * Resolves to { blob, name, counts, missing, isWhole }. missing: images whose bytes have not reached this
 * browser. isWhole: false while the account's records are still on their way here.
 * onstep(n, all) before each image.
 */
export async function makeCopy({ onstep = () => {} } = {}) {
  const isWhole = (await arrival()) === null; // asked first: what has arrived does not leave again
  const { records, blobs } = await readAll();
  const books = arrange(records);
  const names = nameFiles(books, blobs);
  const counts = countAll(records);
  const missing = IMAGES.reduce((sum, name) => sum + counts[name], 0) - names.size;
  const about = {
    format: FORMAT, version: VERSION, schema: MIGRATIONS.length, savedAt: new Date().toISOString(), isWhole,
    counts, missingImages: missing, files: Object.fromEntries(names), records,
  };
  const head = [
    `AEVUM, a copy saved on ${formatDate(today(), 'long')}.`,
    'To put it back, choose the whole zip under Account, Restore from a copy.',
    !isWhole && 'It is not complete: some records had not reached this device yet.',
    missing && `Images that had not reached this device yet and are not in it: ${missing}.`,
  ].filter(Boolean).join('\n');
  async function* files() {
    yield { name: 'journal.txt', blob: new Blob([`${head}\n\n\n${tellAll(books, records, names)}\n`], { type: 'text/plain' }) };
    yield { name: 'aevum.json', blob: new Blob([JSON.stringify(about)], { type: 'application/json' }) };
    let n = 0;
    for (const [id, name] of names) {
      onstep(n += 1, names.size);
      yield { name, blob: blobs.get(id) };
    }
  }
  try {
    return { blob: await createZip(files()), name: `aevum-copy-${today()}${isWhole ? '' : '-unfinished'}.zip`, counts, missing, isWhole };
  } catch (error) {
    if (error instanceof ZipError) throw new DataError('full', 'There is more here than fits in one file of 4 GB, so no copy was saved.', { cause: error });
    throw error;
  }
}

// ---------- Reading one ----------

const SAID = {
  foreign: 'This is not a copy saved by AEVUM.',
  damaged: 'This copy is damaged or incomplete, so it cannot be used. Try the file again from where you keep it.',
  unsupported: 'This copy was packed again in a way this browser cannot open. Use the file as AEVUM saved it.',
  newer: 'This copy was saved by a newer version of AEVUM. Reload the page and try again.',
};
const refuse = (code, cause) => new DataError('invalid', `${SAID[code]} Nothing was changed.`, { cause });

const isPicture = ({ type, width, height }) => Object.hasOwn(ENDINGS, type) && width > 0 && height > 0;

/** The record with a blank for whatever is missing in it, or null if it cannot be read. */
function readable(store, record) {
  const id = isObject(record) ? idOf(store, record) : null;
  if (!isId(id)) return null;
  const [{ data, aside }] = checkRows([{ store, id, data: record }]);
  return aside || (roleOf(store) === 'images' && !isPicture(data)) ? null : data;
}

async function readAbout(zip) {
  // Unpacked and packed again by hand, it may all be in a folder.
  const name = [...zip.keys()].find((each) => /^([^/]+\/)?aevum\.json$/.test(each));
  if (!name) throw refuse('foreign');
  const bytes = await zip.get(name).read();
  let about;
  try {
    about = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    throw refuse('damaged', error);
  }
  if (about?.format !== FORMAT) throw refuse('foreign');
  if (!(about.version <= VERSION) || !(about.schema <= MIGRATIONS.length)) throw refuse('newer');
  const isSound = isObject(about.records) && isObject(about.files) && isObject(about.counts)
    && EVERYTHING.every((each) => (about.records[each] ?? []).length === (about.counts[each] ?? 0));
  if (!isSound) throw refuse('damaged');
  return { about, folder: name.slice(0, -'aevum.json'.length) };
}

/**
 * Looks through the whole file, every image included, and writes nothing. Rejects with a sentence to show
 * if it cannot be used. Resolves to { savedAt, isWhole, counts, missing, unreadable, days, rest } for
 * lookOver() and restore(). unreadable: records left out because they, or their day, cannot be read.
 */
export async function openCopy(file, { onstep = () => {} } = {}) {
  try {
    const zip = await openZip(file);
    const { about, folder } = await readAbout(zip);
    const files = new Map();
    const names = Object.entries(about.files);
    for (const [i, [id, name]] of names.entries()) {
      onstep(i + 1, names.length);
      const entry = zip.get(folder + name);
      if (!entry) throw refuse('damaged');
      await entry.read();
      files.set(id, entry);
    }

    let unreadable = 0;
    const records = Object.fromEntries(EVERYTHING.map((store) => [store, (about.records[store] ?? []).flatMap((record) => {
      const fine = readable(store, record);
      if (!fine) unreadable += 1;
      return fine ?? [];
    })]));
    const days = BOOKS.flatMap((book) => {
      const [deals, pictures] = [grouped(records[book.trades]), grouped(records[book.images])];
      const found = records[book.journals].map((journal) => {
        const trades = deals.get(journal.id) ?? [];
        const ids = new Set(trades.map(({ id }) => id));
        const images = (pictures.get(journal.id) ?? []).filter(({ tradeId }) => tradeId === null || ids.has(tradeId));
        return { book, journal, trades, images };
      });
      unreadable += records[book.trades].length + records[book.images].length
        - found.reduce((sum, { trades, images }) => sum + trades.length + images.length, 0);
      return found;
    });
    return {
      savedAt: new Date(about.savedAt), isWhole: about.isWhole !== false, counts: countAll(records),
      missing: IMAGES.reduce((sum, store) => sum + records[store].filter(({ id }) => !files.has(nameOf(store, id))).length, 0),
      unreadable, days, rest: Object.fromEntries(REST.map((store) => [store, records[store]])), files,
    };
  } catch (error) {
    if (error instanceof DataError) throw error;
    if (error instanceof ZipError) throw refuse(Object.hasOwn(SAID, error.code) ? error.code : 'damaged', error);
    if (error instanceof DOMException) throw new DataError('invalid', 'That file could not be read. Nothing was changed.', { cause: error });
    throw error;
  }
}

// ---------- Putting it back ----------

// When it was last touched is not something it says.
const isSame = (store, here, record) => same({ ...readable(store, bare(here)), updatedAt: 0 }, { ...record, updatedAt: 0 });

/**
 * back: how many records of each store were missing here and come back. joined: days that are another
 * journal here, and are added to it. filled: images that are here without their bytes, and get them.
 * same, differing: here already. without: images that are neither here nor in the copy.
 */
const tally = () => ({ back: Object.fromEntries(EVERYTHING.map((name) => [name, 0])), joined: 0, filled: 0, same: 0, differing: 0, without: 0 });
function add(sum, { back, ...rest }) {
  for (const name of EVERYTHING) sum.back[name] += back[name];
  for (const key of Object.keys(rest)) sum[key] += rest[key];
}
const isAnything = ({ back, joined, filled }) => joined + filled > 0 || Object.values(back).some(Boolean);

/**
 * One day with all that belongs to it. put(store name, record) is called for what has to be written, so
 * that the same steps say beforehand what would happen and afterwards do it.
 * Resolves to { ...tally, wanted, home }; wanted: the images whose bytes are needed, as [store, id].
 */
async function goThrough(store, { book, journal, trades, images }, files, put) {
  const all = { ...tally(), wanted: [], home: journal.id };
  const meet = (name, here, record) => { all[isSame(name, here, record) ? 'same' : 'differing'] += 1; };

  const here = await ask(store(book.journals).get(journal.id));
  const other = !here && book.oneADay && readable(book.journals, await ask(store(book.journals).index('date').get(journal.date)));
  if (here) meet(book.journals, here, journal);
  else if (other) {
    // The day was written anew here, or in another account. There can be only one, so it is given what
    // only the copy says, at its end, as when two devices have written on one day.
    all.home = other.id;
    const both = mergeJournals(other, journal, {
      keptImages: ownImages(await ask(store(book.images).index('journalId').getAll(other.id)), other.id),
      otherImages: ownImages(images, journal.id),
    });
    if (both === other) all.same += 1;
    else {
      all.joined += 1;
      await put(book.journals, both);
    }
  } else {
    all.back[book.journals] += 1;
    await put(book.journals, journal);
  }

  const homes = new Map(); // of the trades: an image goes where its trade is
  for (const trade of trades) {
    const next = { ...trade, journalId: all.home };
    const there = await ask(store(book.trades).get(trade.id));
    homes.set(trade.id, there?.journalId ?? all.home);
    if (there) meet(book.trades, there, next);
    else {
      all.back[book.trades] += 1;
      await put(book.trades, next);
    }
  }
  for (const image of images) {
    const next = { ...image, journalId: homes.get(image.tradeId) ?? all.home };
    const there = await ask(store(book.images).get(image.id));
    const isInFile = files.has(nameOf(book.images, image.id));
    if (there && !there.bytes && isInFile) {
      all.filled += 1;
      all.wanted.push([book.images, image.id]);
    } else if (there) meet(book.images, there, next);
    else if (isInFile) {
      all.back[book.images] += 1;
      all.wanted.push([book.images, image.id]);
      await put(book.images, next);
    } else all.without += 1;
  }
  return all;
}

async function goThroughRest(store, rest, put) {
  const all = tally();
  for (const name of REST) {
    for (const record of rest[name]) {
      const here = await ask(store(name).get(idOf(name, record)));
      if (!here) {
        all.back[name] += 1;
        await put(name, record);
      } else if (name === 'tags' || isSame(name, here, record)) all.same += 1; // a tag is the same however it is written
      else all.differing += 1; // the starting balance too: what is set here stands
    }
  }
  return all;
}

const nothing = async () => {};
const namesOf = ({ journals, trades, images }) => [journals, trades, images];
const look = (day, files) => read(namesOf(day.book), (store) => goThrough(store, day, files, nothing));

/** What restore() would do now: a tally, with isAnything. Writes nothing. */
export async function lookOver({ days, rest, files }) {
  const sum = tally();
  for (const day of days) {
    const { wanted, home, ...all } = await look(day, files);
    add(sum, all);
  }
  add(sum, await read(REST, (store) => goThroughRest(store, rest, nothing)));
  return { ...sum, isAnything: isAnything(sum) };
}

// The record of such an image is in the account already, and only its file may be lost there. Nothing
// is sent for it; the files are looked through sooner than usual instead, and put back if they are gone.
const fill = (name, bytes) => writeQuietly([name, 'waiting', 'meta'], async (store, changed) => {
  for (const [id, each] of bytes) {
    const image = await ask(store(name).get(id));
    if (!image || image.bytes) continue;
    await ask(store(name).put({ ...image, bytes: each }));
    await ask(store('waiting').delete(id));
    changed({ store: name, id, journalId: image.journalId });
  }
  await ask(store('meta').delete('files'));
});

/** Resolves to what was done, as lookOver() says it. onstep(n, all) before each day. */
export async function restore({ days, rest, files }, { onstep = () => {} } = {}) {
  // Until then a record of the account looks as if it were missing here.
  if (await arrival()) throw new DataError('unavailable', 'Your records are still being brought in. Restore the copy once they are here.');
  const sum = tally();
  for (const [i, day] of days.entries()) {
    onstep(i + 1, days.length);
    const first = await look(day, files);
    if (!isAnything(first)) {
      const { wanted, home, ...all } = first;
      add(sum, all);
      continue;
    }
    const bytes = new Map(); // before the transaction, which would not wait for the file
    for (const [name, id] of first.wanted) bytes.set(id, await files.get(nameOf(name, id)).read());
    const { wanted, home, ...done } = await write(namesOf(day.book), async (store, changed) => {
      const all = await goThrough(store, day, files, async (name, record) => {
        const isImage = roleOf(name) === 'images';
        if (isImage && !bytes.has(record.id)) throw new DataError('unavailable', 'Something was deleted here at the same moment.');
        await ask(store(name).put(isImage ? { ...record, bytes: bytes.get(record.id) } : record));
      });
      for (const name of namesOf(day.book)) changed({ store: name, id: null, journalId: all.home });
      return all;
    });
    if (done.filled) await fill(day.book.images, bytes);
    add(sum, done);
  }
  const here = await read(REST, (store) => goThroughRest(store, rest, nothing));
  add(sum, !isAnything(here) ? here : await write(REST, async (store, changed) => {
    const all = await goThroughRest(store, rest, (name, record) => ask(store(name).put(record)));
    for (const name of REST) if (all.back[name]) changed({ store: name, id: null });
    return all;
  }));
  return { ...sum, isAnything: isAnything(sum) };
}
