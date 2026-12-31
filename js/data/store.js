// Everything the visitor records, kept in their own browser and, signed in, copied to their account. The contract is in docs/PLATFORM.md.
// Whatever depends on what is stored is checked inside the transaction that writes, so two quick
// saves or two open tabs can never undo each other.

import { joinPages } from '../account/merge.js';
import { ask, read, subscribe, write } from './database.js';
import { DataError } from './errors.js';
import { readPicture } from './pictures.js';
import { dayResult } from './results.js';
import {
  IMAGE, JOURNAL, TRADE, TRANSACTION, checkCategory, clean, cleanTag, complete, invalid, merge, tagKey,
} from './schema.js';

export { DataError, subscribe };
export { EXPENSE_CATEGORIES, IMAGE_KINDS, INCOME_CATEGORIES } from './schema.js';

export const EVERYTHING = ['journals', 'trades', 'images', 'tags', 'transactions'];
const NOUNS = { journals: 'journal', trades: 'trade', images: 'image', transactions: 'transaction' };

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

// The unique index decides who has a date, however many presses or tabs are after it.
async function saveJournal(store, method, journal) {
  try {
    await ask(store('journals')[method](journal));
  } catch (error) {
    if (error?.name !== 'ConstraintError') throw error;
    const id = await ask(store('journals').index('date').getKey(journal.date));
    throw new DataError('duplicate', 'There is already a journal for that day.', { field: 'date', id });
  }
}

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

async function amend(name, fields, id, patch, check) {
  const given = clean(fields, patch);
  return write([name], async (store, changed) => {
    const current = await find(store, name, id);
    if (!Object.keys(given).length) return current;
    const next = touched(merge(fields, current, given));
    check?.(next, current);
    if (name === 'journals') await saveJournal(store, 'put', next);
    else await ask(store(name).put(next));
    changed({ store: name, id, ...(next.journalId && { journalId: next.journalId }) });
    return next;
  });
}

export const journals = {
  list: () => read(['journals', 'trades'], async (store) => {
    const [days, trades] = await Promise.all([
      ask(store('journals').getAll()), ask(store('trades').getAll()),
    ]);
    const byJournal = Map.groupBy ? Map.groupBy(trades, (trade) => trade.journalId) : grouped(trades);
    return days
      .map((journal) => ({ ...journal, result: dayResult(journal, byJournal.get(journal.id)) }))
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  }),

  get: (id) => getOne('journals', id),

  byDate: (date) => read(['journals'], async (store) => (
    typeof date === 'string' ? (await ask(store('journals').index('date').get(date))) ?? null : null)),

  async create(fields) {
    const journal = stamped(complete(JOURNAL, fields, ['date']));
    return write(['journals'], async (store, changed) => {
      await saveJournal(store, 'add', journal);
      changed({ store: 'journals', id: journal.id });
      return journal;
    });
  },

  // seen: the page that patch.page was written on. If another tab or device has stored a different one
  // since, what only that one says is added, instead of being written over.
  update: (id, patch, { seen } = {}) => amend('journals', JOURNAL, id, patch, (next, current) => {
    if (seen === undefined || !patch.page || !current.page) return;
    if (JSON.stringify(current.page) !== JSON.stringify(seen)) next.page = joinPages(next.page, current.page);
  }),

  remove: (id) => write(['journals', 'trades', 'images'], async (store, changed) => {
    if (!isId(id) || !(await ask(store('journals').getKey(id)))) return;
    await ask(store('journals').delete(id));
    changed({ store: 'journals', id });
    for (const name of ['trades', 'images']) {
      if (await removeBy(store, name, 'journalId', id)) changed({ store: name, id: null, journalId: id });
    }
  }),
};

function grouped(trades) {
  const groups = new Map();
  for (const trade of trades) {
    if (groups.has(trade.journalId)) groups.get(trade.journalId).push(trade);
    else groups.set(trade.journalId, [trade]);
  }
  return groups;
}

export const trades = {
  list: (journalId) => read(['trades'], async (store) => (
    isId(journalId) ? (await ask(store('trades').index('journalId').getAll(journalId))).sort(inOrder) : [])),

  async create(journalId, fields = {}) {
    const trade = stamped({ journalId, ...complete(TRADE, fields) });
    return write(['journals', 'trades'], async (store, changed) => {
      await find(store, 'journals', journalId);
      if (fields.order === undefined) trade.order = await nextPlace(store, 'trades', journalId);
      await ask(store('trades').add(trade));
      changed({ store: 'trades', id: trade.id, journalId });
      return trade;
    });
  },

  update: (id, patch) => amend('trades', TRADE, id, patch),

  remove: (id) => write(['trades', 'images'], async (store, changed) => {
    const trade = isId(id) ? await ask(store('trades').get(id)) : null;
    if (!trade) return;
    const { journalId } = trade;
    await ask(store('trades').delete(id));
    changed({ store: 'trades', id, journalId });
    if (await removeBy(store, 'images', 'tradeId', id)) changed({ store: 'images', id: null, journalId });
  }),
};

// As the pages see it: a Blob in place of the stored bytes.
function shown({ bytes, ...image }) {
  return { ...image, blob: bytes ? new Blob([bytes], { type: image.type }) : null };
}
const isHere = ({ bytes }) => Boolean(bytes); // from another device, the bytes come after the record

export const images = {
  // coming: also those whose bytes are still on their way here, with null for a blob.
  list: ({ journalId, tradeId, coming = false } = {}) => read(['images'], async (store) => {
    if (!isId(journalId)) return [];
    const found = await ask(store('images').index('journalId').getAll(journalId));
    return found.filter((image) => (coming || isHere(image)) && (tradeId === undefined || image.tradeId === tradeId)).sort(inOrder).map(shown);
  }),

  async add({ journalId, tradeId = null, kind, caption, file }) {
    const fields = complete(IMAGE, { kind, caption }, ['kind']);
    const picture = await readPicture(file); // before the transaction, which would not wait for it
    const image = stamped({ journalId, tradeId, ...fields, order: 0, ...picture });
    return write(['journals', 'trades', 'images'], async (store, changed) => {
      await find(store, 'journals', journalId);
      if (tradeId !== null) {
        const trade = await find(store, 'trades', tradeId);
        if (trade.journalId !== journalId) throw invalid('tradeId', 'That trade belongs to another journal.');
      }
      image.order = await nextPlace(store, 'images', journalId);
      await ask(store('images').add(image));
      changed({ store: 'images', id: image.id, journalId });
      return shown(image);
    });
  },

  update: async (id, patch) => shown(await amend('images', IMAGE, id, patch)),

  // The images named share out the places they already hold, so any others stay where they are.
  async reorder(ids) {
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length) {
      throw invalid('ids', 'Each image can be placed only once.');
    }
    if (!ids.length) return;
    await write(['images'], async (store, changed) => {
      const found = [];
      for (const id of ids) found.push(await find(store, 'images', id));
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
        await ask(store('images').put(touched({ ...image, order: places[i] })));
      }
      if (moved) changed({ store: 'images', id: null, journalId });
    });
  },

  remove: (id) => write(['images'], async (store, changed) => {
    const image = isId(id) ? await ask(store('images').get(id)) : null;
    if (!image) return;
    await ask(store('images').delete(id));
    changed({ store: 'images', id, journalId: image.journalId });
  }),
};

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

  update: (id, patch) => amend('transactions', TRANSACTION, id, patch, checkCategory),

  remove: (id) => write(['transactions'], async (store, changed) => {
    if (!isId(id) || !(await ask(store('transactions').getKey(id)))) return;
    await ask(store('transactions').delete(id));
    changed({ store: 'transactions', id });
  }),
};
