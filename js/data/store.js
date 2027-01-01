// Everything the visitor records, kept in their own browser and, signed in, copied to their account. The contract is in docs/PLATFORM.md.
// Whatever depends on what is stored is checked inside the transaction that writes, so two quick
// saves or two open tabs can never undo each other.

import { mergeWritten } from '../account/merge.js';
import { ask, read, subscribe, write } from './database.js';
import { DataError } from './errors.js';
import { readPicture } from './pictures.js';
import { dayResult } from './results.js';
import {
  BACKTEST, BOOKS, IMAGE, JOURNAL, SETTINGS, TRADE, TRANSACTION, checkCategory, clean, cleanTag, complete, invalid, merge, tagKey,
} from './schema.js';

export { DataError, subscribe };
export { EVERYTHING, EXPENSE_CATEGORIES, IMAGE_KINDS, INCOME_CATEGORIES } from './schema.js';

const NOUNS = {
  journals: 'journal', trades: 'trade', images: 'image', transactions: 'transaction',
  backtests: 'backtest', backtestTrades: 'trade', backtestImages: 'image',
};

const isId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 200;
const missing = (name) => new DataError('missing', `That ${NOUNS[name]} no longer exists.`);

function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // Absent when the site is opened over plain http.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function stamped(record, id = newId()) {
  const now = Date.now();
  return { id, ...record, createdAt: now, updatedAt: now };
}

// Later than before even when the clock is not, since syncing goes by this.
const touched = (record) => ({ ...record, updatedAt: Math.max(Date.now(), record.updatedAt + 1) });

async function find(store, name, id) {
  const record = isId(id) ? await ask(store(name).get(id)) : null;
  if (!record) throw missing(name);
  return record;
}

const getOne = (name, id) => read([name], async (store) => (
  isId(id) ? (await ask(store(name).get(id))) ?? null : null));

async function nextPlace(store, name, journalId) {
  const range = IDBKeyRange.bound([journalId], [journalId, []]);
  const last = await ask(store(name).index('place').openKeyCursor(range, 'prev'));
  return last ? last.key[1] + 1 : 0;
}

async function removeBy(store, name, index, id) {
  const keys = await ask(store(name).index(index).getAllKeys(id));
  await Promise.all(keys.map((key) => ask(store(name).delete(key))));
  return keys.length;
}

const inOrder = (a, b) => a.order - b.order || a.createdAt - b.createdAt;

/** given, put together with what another tab or device has stored since `seen`. */
function together(fields, given, seen, current) {
  const check = (record, key) => clean(fields, { [key]: record[key] });
  const isLong = (key) => { try { check(current, key); return false; } catch { return true; } };
  // What was put together before may be longer than fits. It can be written on until it is shortened.
  for (const key of Object.keys(given)) if (!isLong(key)) check(given, key);
  const next = mergeWritten(seen, given, current);
  for (const key of Object.keys(next)) if (Array.isArray(next[key]) && key !== 'page') next[key] = check(next, key)[key];
  return next;
}

/**
 * seen: for a page, a text or a list in the patch, what it was written on. If another tab or device has
 * stored something else since, the changes of both are kept, line by line. That may come to more than
 * fits; it is stored whole all the same, so up to twice the usual length is let through here.
 */
async function amend(name, fields, id, patch, { seen, check, save = (store, next) => ask(store(name).put(next)) } = {}) {
  const given = clean(fields, patch, '', seen ? 2 : 1);
  return write([name], async (store, changed) => {
    const current = await find(store, name, id);
    if (!Object.keys(given).length) return current;
    const next = touched(merge(fields, current, seen ? together(fields, given, seen, current) : given));
    check?.(next, current);
    await save(store, next);
    changed({ store: name, id, ...(next.journalId && { journalId: next.journalId }) });
    return next;
  });
}

function grouped(trades) {
  const groups = new Map();
  for (const trade of trades) {
    if (groups.has(trade.journalId)) groups.get(trade.journalId).push(trade);
    else groups.set(trade.journalId, [trade]);
  }
  return groups;
}

// As the pages see it: a Blob in place of the stored bytes.
function shown({ bytes, ...image }) {
  return { ...image, blob: bytes ? new Blob([bytes], { type: image.type }) : null };
}
const isHere = ({ bytes }) => Boolean(bytes); // from another device, the bytes come after the record

// One book of days with their trades and images. The names it says changes under are always
// 'journals', 'trades' and 'images', so that a page need not know which book it is showing.
function createBook(names) {
  const FIELDS = names.oneADay ? JOURNAL : BACKTEST;

  // The unique index decides who has a date, however many presses or tabs are after it.
  async function saveDay(store, method, journal) {
    try {
      await ask(store(names.journals)[method](journal));
    } catch (error) {
      if (!names.oneADay || error?.name !== 'ConstraintError') throw error;
      const id = await ask(store(names.journals).index('date').getKey(journal.date));
      throw new DataError('duplicate', 'There is already a journal for that day.', { field: 'date', id });
    }
  }

  const journals = {
    // trades: true puts each day's trades with it, in order, as `trades`.
    list: ({ trades: whole = false } = {}) => read([names.journals, names.trades], async (store) => {
      const [days, deals] = await Promise.all([
        ask(store(names.journals).getAll()), ask(store(names.trades).getAll()),
      ]);
      const byJournal = Map.groupBy ? Map.groupBy(deals, (trade) => trade.journalId) : grouped(deals);
      return days
        .map((journal) => {
          const own = byJournal.get(journal.id) ?? [];
          return { ...journal, result: dayResult(journal, own), ...(whole && { trades: own.sort(inOrder) }) };
        })
        .sort((a, b) => (names.oneADay ? (a.date < b.date ? 1 : -1) : b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1)));
    }),

    get: (id) => getOne(names.journals, id),

    // Only where a day comes once.
    byDate: (date) => read([names.journals], async (store) => (
      typeof date === 'string' ? (await ask(store(names.journals).index('date').get(date))) ?? null : null)),

    async create(fields) {
      const journal = stamped(complete(FIELDS, fields, names.oneADay ? ['date'] : []));
      return write([names.journals], async (store, changed) => {
        await saveDay(store, 'add', journal);
        changed({ store: names.journals, id: journal.id });
        return journal;
      });
    },

    // seen: see amend().
    update: (id, patch, { seen } = {}) => amend(names.journals, FIELDS, id, patch,
      { seen, save: (store, next) => saveDay(store, 'put', next) }),

    remove: (id) => write([names.journals, names.trades, names.images], async (store, changed) => {
      if (!isId(id) || !(await ask(store(names.journals).getKey(id)))) return;
      await ask(store(names.journals).delete(id));
      changed({ store: names.journals, id });
      for (const name of [names.trades, names.images]) {
        if (await removeBy(store, name, 'journalId', id)) changed({ store: name, id: null, journalId: id });
      }
    }),
  };

  const trades = {
    list: (journalId) => read([names.trades], async (store) => (
      isId(journalId) ? (await ask(store(names.trades).index('journalId').getAll(journalId))).sort(inOrder) : [])),

    async create(journalId, fields = {}) {
      const trade = stamped({ journalId, ...complete(TRADE, fields) });
      return write([names.journals, names.trades], async (store, changed) => {
        await find(store, names.journals, journalId);
        if (fields.order === undefined) trade.order = await nextPlace(store, names.trades, journalId);
        await ask(store(names.trades).add(trade));
        changed({ store: names.trades, id: trade.id, journalId });
        return trade;
      });
    },

    update: (id, patch, { seen } = {}) => amend(names.trades, TRADE, id, patch, { seen }),

    remove: (id) => write([names.trades, names.images], async (store, changed) => {
      const trade = isId(id) ? await ask(store(names.trades).get(id)) : null;
      if (!trade) return;
      const { journalId } = trade;
      await ask(store(names.trades).delete(id));
      changed({ store: names.trades, id, journalId });
      if (await removeBy(store, names.images, 'tradeId', id)) changed({ store: names.images, id: null, journalId });
    }),
  };

  const images = {
    /** For an image that is shown before it has been stored: see add(). */
    newId,

    get: async (id) => {
      const image = await getOne(names.images, id);
      return image && isHere(image) ? shown(image) : null;
    },

    // coming: also those whose bytes are still on their way here, with null for a blob.
    list: ({ journalId, tradeId, coming = false } = {}) => read([names.images], async (store) => {
      if (!isId(journalId)) return [];
      const found = await ask(store(names.images).index('journalId').getAll(journalId));
      return found.filter((image) => (coming || isHere(image)) && (tradeId === undefined || image.tradeId === tradeId)).sort(inOrder).map(shown);
    }),

    async add({ id, journalId, tradeId = null, kind, caption, file }) {
      if (id !== undefined && !isId(id)) throw invalid('id', 'That is not a usable id.');
      const fields = complete(IMAGE, { kind, caption }, ['kind']);
      const picture = await readPicture(file); // before the transaction, which would not wait for it
      const image = stamped({ journalId, tradeId, ...fields, order: 0, ...picture }, id);
      return write([names.journals, names.trades, names.images], async (store, changed) => {
        await find(store, names.journals, journalId);
        if (tradeId !== null) {
          const trade = await find(store, names.trades, tradeId);
          if (trade.journalId !== journalId) throw invalid('tradeId', 'That trade belongs to another journal.');
        }
        image.order = await nextPlace(store, names.images, journalId);
        await ask(store(names.images).add(image));
        changed({ store: names.images, id: image.id, journalId });
        return shown(image);
      });
    },

    update: async (id, patch) => shown(await amend(names.images, IMAGE, id, patch)),

    // The images named share out the places they already hold, so any others stay where they are.
    async reorder(ids) {
      if (!Array.isArray(ids) || new Set(ids).size !== ids.length) {
        throw invalid('ids', 'Each image can be placed only once.');
      }
      if (!ids.length) return;
      await write([names.images], async (store, changed) => {
        const found = [];
        for (const id of ids) found.push(await find(store, names.images, id));
        const [{ journalId }] = found;
        if (found.some((image) => image.journalId !== journalId)) {
          throw invalid('ids', 'Those images belong to different journals.');
        }
        let last = -1;
        const places = found.map((image) => image.order).sort((a, b) => a - b)
          .map((order) => { last = Math.max(order, last + 1); return last; });
        let moved = false;
        for (const [i, image] of found.entries()) {
          if (image.order === places[i]) continue;
          moved = true;
          await ask(store(names.images).put(touched({ ...image, order: places[i] })));
        }
        if (moved) changed({ store: names.images, id: null, journalId });
      });
    },

    remove: (id) => write([names.images], async (store, changed) => {
      const image = isId(id) ? await ask(store(names.images).get(id)) : null;
      if (!image) return;
      await ask(store(names.images).delete(id));
      changed({ store: names.images, id, journalId: image.journalId });
    }),

    // An image, as list() gave it, that is on a page again. It counts as changed now, so that nothing and
    // no other device clears it away; if that has happened already, it is put back from what is given.
    async keep({ blob, ...image }) {
      const bytes = await blob.arrayBuffer();
      await write([names.journals, names.images], async (store, changed) => {
        await find(store, names.journals, image.journalId);
        const here = await ask(store(names.images).get(image.id));
        await ask(store(names.images).put(touched(here ?? { ...image, bytes })));
        changed({ store: names.images, id: image.id, journalId: image.journalId });
      });
    },

    // Of the images named, those that the page as it is stored now does not show and that nobody has
    // touched since `before`. Asked and deleted in one step, whatever other tabs are doing.
    removeUnused: (journalId, ids, before) => write([names.journals, names.images], async (store, changed) => {
      const { page } = await find(store, names.journals, journalId);
      if (!page) return; // from before there was a page: all of them are shown
      const used = new Set(page.map((part) => part.image));
      for (const id of ids) {
        const image = await ask(store(names.images).get(id));
        if (image?.journalId !== journalId || image.tradeId !== null || used.has(id) || image.updatedAt > before) continue;
        await ask(store(names.images).delete(id));
        changed({ store: names.images, id, journalId });
      }
    }),
  };

  const ROLE = new Map(['journals', 'trades', 'images'].map((role) => [names[role], role]));

  return {
    journals,
    trades,
    images,
    /** As subscribe, for this book only. */
    subscribe: (listener) => subscribe((change) => {
      if (ROLE.has(change.store)) listener({ ...change, store: ROLE.get(change.store) });
    }),
  };
}

const [journalBook, backtestBook] = BOOKS.map(createBook);
/** What the Journal, the Calendar and everything else that counts results read. */
export const { journals, trades, images } = journalBook;
export { journalBook, backtestBook };

export const tags = {
  list: () => read(['tags'], async (store) => (await ask(store('tags').getAll()))
    .map((tag) => tag.name)
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))),

  // Resolves to the name as it is listed: 'amd' gives 'AMD'.
  async add(given) {
    const name = cleanTag(given);
    const key = tagKey(name);
    return write(['tags'], async (store, changed) => {
      const existing = await ask(store('tags').get(key));
      if (existing) return existing.name;
      await ask(store('tags').add({ key, name }));
      changed({ store: 'tags', id: name });
      return name;
    });
  },

  // Only from the list: records that use it keep it.
  async remove(given) {
    const key = tagKey(cleanTag(given));
    await write(['tags'], async (store, changed) => {
      const existing = await ask(store('tags').get(key));
      if (!existing) return;
      await ask(store('tags').delete(key));
      changed({ store: 'tags', id: existing.name });
    });
  },
};

const NEEDED = ['type', 'amountCents', 'date'];

export const transactions = {
  list: () => read(['transactions'], async (store) => (await ask(store('transactions').getAll()))
    .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : (a.date < b.date ? 1 : -1)))),

  // A form that sends the id it made up can be submitted twice and still record one payment.
  async create({ id, ...fields } = {}) {
    if (id !== undefined && !isId(id)) throw invalid('id', 'That is not a usable id.');
    const transaction = stamped(complete(TRANSACTION, fields, NEEDED), id);
    checkCategory(transaction);
    return write(['transactions'], async (store, changed) => {
      const existing = await ask(store('transactions').get(transaction.id));
      if (existing) return existing;
      await ask(store('transactions').add(transaction));
      changed({ store: 'transactions', id: transaction.id });
      return transaction;
    });
  },

  update: (id, patch) => amend('transactions', TRANSACTION, id, patch, { check: checkCategory }),

  remove: (id) => write(['transactions'], async (store, changed) => {
    if (!isId(id) || !(await ask(store('transactions').getKey(id)))) return;
    await ask(store('transactions').delete(id));
    changed({ store: 'transactions', id });
  }),
};

// A single record, the same one on every device.
const SETTINGS_ID = 'trading';

export const settings = {
  get: async () => (await getOne('settings', SETTINGS_ID)) ?? complete(SETTINGS, {}),

  update(patch) {
    const given = clean(SETTINGS, patch);
    return write(['settings'], async (store, changed) => {
      const current = await ask(store('settings').get(SETTINGS_ID));
      const next = current ? touched(merge(SETTINGS, current, given)) : stamped(complete(SETTINGS, given), SETTINGS_ID);
      await ask(store('settings').put(next));
      changed({ store: 'settings', id: SETTINGS_ID });
      return next;
    });
  },
};
